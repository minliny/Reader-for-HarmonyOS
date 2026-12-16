import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MeasuredReadingLine, ParagraphRange, reverseReadingBatchStart } from
  '../../entry/src/main/ets/features/reading/application/ReadingMeasurementFacts.ts';
import { ReadingChapterWindow } from '../../entry/src/main/ets/features/reading/application/ReadingChapterWindow.ts';
import { ReadingPaginationPrefix, type ReadingPaginationKey, type ReadingPaginationPrefixObservation } from
  '../../entry/src/main/ets/features/reading/application/ReadingPaginationIndex.ts';
import { admittedMeasuredPageCapacity, ReaderPageTurnTarget, ReaderPhysicalPaginationOwner,
  type ReaderAdjacentPageEvidence, type ReaderMeasuredPageEndInput, type ReaderPhysicalPageReceipt } from
  '../../entry/src/main/ets/features/reading/ui/ReaderPhysicalPaginationOwner.ts';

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

test('prefix admits bidirectional pages, keeps half-open anchor bounds, re-observations, and conflicts explicit', () => {
  const key = paginationKey();
  const prefix = new ReadingPaginationPrefix(key, { requestScalar: 100, startScalar: 102, endScalarExclusive: 150 });
  assert.equal(prefix.isCanonicalPrefixForChapterStart(0), false);
  assert.equal(prefix.admit({ requestScalar: 0, startScalar: 0, endScalarExclusive: 95 }), false);
  assert.equal(prefix.admit({ requestScalar: 0, startScalar: 0, endScalarExclusive: 100 }), true);
  assert.equal(prefix.admit({ requestScalar: 150, startScalar: 152, endScalarExclusive: 200 }), true);

  assert.equal(prefix.isCanonicalPrefixForChapterStart(0), false);
  assert.equal(prefix.containsAnchor(0), true);
  assert.equal(prefix.containsAnchor(99), true);
  assert.equal(prefix.containsAnchor(100), false);
  assert.equal(prefix.containsAnchor(101), false);
  assert.equal(prefix.containsAnchor(102), true);
  assert.equal(prefix.containsAnchor(149), true);
  assert.equal(prefix.containsAnchor(150), false);
  assert.equal(prefix.containsAnchor(151), false);
  assert.equal(prefix.containsAnchor(152), true);
  assert.equal(prefix.containsAnchor(199), true);
  assert.equal(prefix.containsAnchor(200), false);

  assert.equal(prefix.previousRequestForAnchor(0), undefined);
  assert.equal(prefix.previousRequestForAnchor(99), undefined);
  assert.equal(prefix.previousRequestForAnchor(100), undefined);
  assert.equal(prefix.previousRequestForAnchor(101), undefined);
  assert.equal(prefix.previousRequestForAnchor(102), 0);
  assert.equal(prefix.previousRequestForAnchor(149), 0);
  assert.equal(prefix.previousRequestForAnchor(150), undefined);
  assert.equal(prefix.previousRequestForAnchor(151), undefined);
  assert.equal(prefix.previousRequestForAnchor(152), 100);
  assert.equal(prefix.previousRequestForAnchor(199), 100);

  assert.equal(prefix.admit({ requestScalar: 100, startScalar: 102, endScalarExclusive: 150 }), true);
  assert.equal(prefix.admit({ requestScalar: 101, startScalar: 102, endScalarExclusive: 150 }), true);
  assert.equal(prefix.admit({ requestScalar: 100, startScalar: 102, endScalarExclusive: 151 }), false);
  assert.equal(prefix.admit({ requestScalar: 205, startScalar: 205, endScalarExclusive: 240 }), false);
  assert.equal(prefix.admit({ requestScalar: 200, startScalar: 199, endScalarExclusive: 240 }), false);

  const starts = prefix.pageStartScalars();
  starts[0] = 9999;
  assert.deepEqual(prefix.pageStartScalars(), [0, 102, 152]);
});

test('large bidirectional prefix matches linear oracle and owner.observe drives canonical lifecycle to completion', () => {
  const key = paginationKey();
  const makeObs = (index: number): ReadingPaginationPrefixObservation => ({
    requestScalar: index * 100,
    startScalar: index * 100 + 2,
    endScalarExclusive: (index + 1) * 100,
  });
  const prefix = new ReadingPaginationPrefix(key, makeObs(200));
  for (let i = 199; i >= 0; i -= 1) {
    assert.equal(prefix.admit(makeObs(i)), true);
  }
  for (let i = 201; i <= 1200; i += 1) {
    assert.equal(prefix.admit(makeObs(i)), true);
  }
  const expected: ReadingPaginationPrefixObservation[] = [];
  for (let i = 0; i <= 1200; i += 1) {
    expected.push(makeObs(i));
  }
  assert.deepEqual(prefix.pageStartScalars(), expected.map((obs): number => obs.startScalar));
  for (const idx of [0, 1, 198, 199, 200, 201, 600, 1199, 1200]) {
    const obs = expected[idx];
    assert.deepEqual(prefix.observationForRequest(obs.requestScalar), obs);
    assert.deepEqual(prefix.observationForPageStart(obs.startScalar), obs);
    assert.equal(prefix.pageStartScalarAt(idx), obs.startScalar);
    assert.equal(prefix.pageIndexAtOrBefore(obs.startScalar), idx);
    assert.equal(prefix.previousRequestForPageStart(obs.startScalar), idx > 0 ? expected[idx - 1].requestScalar : undefined);
    assert.equal(prefix.nextRequestForPageStart(obs.startScalar),
      idx + 1 < expected.length ? expected[idx + 1].requestScalar : undefined);
    assert.equal(prefix.containsAnchor(obs.startScalar), true);
    assert.equal(prefix.containsAnchor(obs.endScalarExclusive - 1), true);
    assert.equal(prefix.containsAnchor(obs.requestScalar), false);
    assert.equal(prefix.previousRequestForAnchor(obs.startScalar),
      idx > 0 ? expected[idx - 1].requestScalar : undefined);
    assert.equal(prefix.previousRequestForAnchor(obs.requestScalar), undefined);
  }

  const partialOwner = new ReaderPhysicalPaginationOwner<number>();
  const partialReceipt: ReaderPhysicalPageReceipt = {
    startScalar: 3,
    endScalar: 100,
    paginationKey: undefined,
    paginationObservation: undefined,
  };
  const partialResult = partialOwner.observe(partialReceipt, {
    key,
    requestedAnchor: 0,
    chapterStartRequest: 0,
    draft: partialOwner.draft,
    previousChapterMeasurement: false,
    lastVisibleScalar: 99,
    contentScalarLength: 80000,
    partialDocument: true,
  });
  assert.equal(partialResult.completed, false);
  assert.notEqual(partialResult.draft, undefined);

  const owner = new ReaderPhysicalPaginationOwner<number>();
  const window = new ReadingChapterWindow();
  window.configure('local', 'book', [4, 5, 6]);
  const prevKey: ReadingPaginationKey = { ...key, chapterIndex: 4 };
  const totalPages = 800;
  const lastVisibleScalar = 79999;
  const contentScalarLength = 80000;
  const receipts: ReaderPhysicalPageReceipt[] = [];
  for (let i = 0; i < totalPages - 1; i += 1) {
    const receipt: ReaderPhysicalPageReceipt = {
      startScalar: i * 100 + 3,
      endScalar: (i + 1) * 100,
      paginationKey: undefined,
      paginationObservation: undefined,
    };
    const result = owner.observe(receipt, {
      key,
      requestedAnchor: i === 0 ? 0 : i * 100,
      chapterStartRequest: 0,
      draft: owner.draft,
      previousChapterMeasurement: false,
      lastVisibleScalar,
      contentScalarLength,
      partialDocument: false,
    });
    assert.equal(result.completed, false);
    assert.notEqual(result.draft, undefined);
    owner.draft = result.draft;
    receipts.push(receipt);
  }

  assert.deepEqual(receipts[0].paginationObservation, { requestScalar: 0, startScalar: 3, endScalarExclusive: 100 });
  assert.throws(() => owner.observe({
    ...receipts[0],
    startScalar: 4,
  }, {
    key,
    requestedAnchor: 0,
    chapterStartRequest: 0,
    draft: owner.draft,
    previousChapterMeasurement: false,
    lastVisibleScalar,
    contentScalarLength,
    partialDocument: false,
  }), /PAGINATION_PAGE_OBSERVATION_CHANGED/);

  assert.throws(() => owner.observe({
    startScalar: 50000,
    endScalar: 50100,
    paginationKey: undefined,
    paginationObservation: undefined,
  }, {
    key,
    requestedAnchor: 50000,
    chapterStartRequest: 0,
    draft: owner.draft,
    previousChapterMeasurement: true,
    lastVisibleScalar,
    contentScalarLength,
    partialDocument: false,
  }), /PAGINATION_PREVIOUS_PAGE_NOT_ADJACENT/);

  const draft = owner.draft;
  assert.notEqual(draft, undefined);
  assert.deepEqual(draft?.observationForPageStart(40003),
    { requestScalar: 40000, startScalar: 40003, endScalarExclusive: 40100 });
  assert.equal(draft?.containsAnchor(40001), false);

  const chapterStart = (): number => 0;
  const page400Evidence: ReaderAdjacentPageEvidence = {
    chapterIndex: 5,
    startScalar: 40003,
    endScalar: 40100,
    window,
    currentKey: (): ReadingPaginationKey => key,
    chapterKey: (chapterIndex: number): ReadingPaginationKey | undefined =>
      chapterIndex === 4 ? prevKey : chapterIndex === 5 ? key : undefined,
    lastVisibleScalar: (): number => lastVisibleScalar,
    chapterStartsAtPage: (): boolean => false,
    gapText: (startScalar: number, endScalar: number): string => ' '.repeat(Math.max(0, endScalar - startScalar)),
  };
  assert.deepEqual(owner.adjacentTarget('prev', page400Evidence), new ReaderPageTurnTarget(5, 39900));
  assert.deepEqual(owner.adjacentTarget('next', page400Evidence), new ReaderPageTurnTarget(5, 40100));

  assert.deepEqual(owner.canonicalMeasuredPageRequest(key, chapterStart, 40050), { offset: 40003, unresolvedAnchor: -1 });
  assert.deepEqual(owner.canonicalMeasuredPageRequest(key, chapterStart, 40001), { offset: 39903, unresolvedAnchor: -1 });
  assert.deepEqual(owner.canonicalMeasuredPageRequest(key, chapterStart, 1), { offset: 3, unresolvedAnchor: -1 });
  assert.deepEqual(owner.canonicalMeasuredPageRequest(key, chapterStart, 79901),
    { offset: 79900, unresolvedAnchor: 79901 });
  assert.deepEqual(owner.canonicalMeasuredPageRequest(key, chapterStart, 79901, (endScalar: number): number => endScalar + 3),
    { offset: 79803, unresolvedAnchor: -1 });
  assert.deepEqual(owner.canonicalMeasuredPageRequest({ ...key, layoutSignature: 'layout-v2' }, chapterStart, 40050),
    { offset: 0, unresolvedAnchor: 40050 });
  assert.deepEqual(owner.canonicalMeasuredPageRequest({ ...key, contentVersion: 'version-v2' }, chapterStart, 40050),
    { offset: 0, unresolvedAnchor: 40050 });

  const finalReceipt: ReaderPhysicalPageReceipt = {
    startScalar: 79903,
    endScalar: 80000,
    paginationKey: undefined,
    paginationObservation: undefined,
  };
  const completedResult = owner.observe(finalReceipt, {
    key,
    requestedAnchor: 79900,
    chapterStartRequest: 0,
    draft: owner.draft,
    previousChapterMeasurement: false,
    lastVisibleScalar,
    contentScalarLength,
    partialDocument: false,
  });
  assert.equal(completedResult.completed, true);
  assert.equal(completedResult.draft, undefined);
  owner.draft = completedResult.draft;
  assert.equal(owner.index.has(key), true);

  assert.deepEqual(owner.canonicalMeasuredPageRequest(key, chapterStart, 40050), { offset: 40003, unresolvedAnchor: -1 });
  assert.deepEqual(owner.canonicalMeasuredPageRequest(key, chapterStart, 40001), { offset: 39903, unresolvedAnchor: -1 });
  assert.deepEqual(owner.canonicalMeasuredPageRequest(key, chapterStart, 1), { offset: 3, unresolvedAnchor: -1 });
  assert.deepEqual(owner.canonicalMeasuredPageRequest(key, chapterStart, 79901), { offset: 79803, unresolvedAnchor: -1 });
  assert.deepEqual(owner.canonicalMeasuredPageRequest(key, chapterStart, 79950), { offset: 79903, unresolvedAnchor: -1 });
  assert.equal(owner.index.findContainingPage(key, 40001)?.startScalar, 39903);
  assert.deepEqual(owner.adjacentTarget('prev', page400Evidence), new ReaderPageTurnTarget(5, 39903));

  owner.index.recordChapter({ key: prevKey, contentScalarLength: 500, pageStartScalars: [0, 250] });
  assert.deepEqual(owner.adjacentTarget('prev', {
    ...page400Evidence,
    startScalar: 3,
    endScalar: 100,
    chapterStartsAtPage: (): boolean => true,
  }), new ReaderPageTurnTarget(4, 250));

  assert.equal(owner.index.invalidate(key), true);
  assert.equal(owner.index.has(key), false);
  assert.equal(owner.index.has(prevKey), true);
  assert.deepEqual(owner.canonicalMeasuredPageRequest(key, chapterStart, 40050),
    { offset: 0, unresolvedAnchor: 40050 });
});
