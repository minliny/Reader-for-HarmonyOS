import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  READER_CHAPTER_STEP_CONTROL_SIZE,
  READER_SHELF_LIST_MORE_CONTROL_SIZE,
  READER_SHELF_SECTION_CONTROL_SIZE,
  readerExpandedVerticalTouchBounds,
  readerScaledControlHeight,
  resolveAdjacentIconSegmentHitConstraints,
  resolveReaderIconResponseRegion,
  resolveSourceControlHeight,
  shouldStackRulesBundleActions,
  SOURCE_FILTER_CHIP_HEIGHT,
  SOURCE_FORM_INPUT_HEIGHT,
  SOURCE_SEARCH_FIELD_HEIGHT,
  SOURCE_SEGMENT_CHIP_HEIGHT,
  SOURCE_SELECTED_TAG_HEIGHT,
} from '../../entry/src/main/ets/ui/foundation/ReaderSurfaceResolvers.ts';
import {
  BOOKSHELF_LIST_CARD_PADDING,
  BOOKSHELF_LIST_TITLE_MORE_GAP,
  resolveBookshelfListMoreHitLimits,
} from '../../entry/src/main/ets/features/bookshelf/presentation/BookshelfProjectionGeometry.ts';
import { readerControlBookmarkPillHitBounds } from '../../entry/src/main/ets/features/reading/ui/ReaderControlLayout.ts';
import { readerColorWithAlpha } from '../../entry/src/main/ets/ui/foundation/ReaderColorArgb.ts';
import {
  evaluateLayoutInvariants,
  projectLayoutInvariantHitTarget,
  type LayoutInvariantNode,
  type LayoutInvariantSample,
} from '../../entry/src/main/ets/ui/layout/LayoutInvariantEvaluator.ts';

test('compact visual height and expanded vertical touch bounds decouple without inflating resting geometry', () => {
  assert.equal(readerScaledControlHeight(22, 16, 1), 22);
  assert.equal(readerScaledControlHeight(24, 16, 1), 24);
  assert.equal(readerScaledControlHeight(28, 16.5, 1), 28);
  assert.equal(readerScaledControlHeight(30, 18, 1), 30);
  assert.equal(readerScaledControlHeight(32, 18, 1), 32);
  assert.equal(readerScaledControlHeight(38, 20, 1), 38);

  const bounds24 = readerExpandedVerticalTouchBounds(24);
  assert.equal(bounds24.y, -10);
  assert.equal(bounds24.height, 44);

  const bounds32 = readerExpandedVerticalTouchBounds(32);
  assert.equal(bounds32.y, -6);
  assert.equal(bounds32.height, 44);
});

test('LayoutInvariantEvaluator R5 admits a 32x32vp source-switch-close disc with projected 44vp hitTargetVp', () => {
  const painted = { x: 318, y: 156, width: 32, height: 32 };
  const projected = projectLayoutInvariantHitTarget(painted, 44);
  assert.deepEqual(projected, { x: 312, y: 150, width: 44, height: 44 });

  const closeNode: LayoutInvariantNode = {
    tag: { role: 'key-control', id: 'source-switch-close', modalControl: true, hitTargetVp: 44 },
    bounds: painted,
    hitTarget: projected,
    opacity: 1,
    enabled: true,
  };
  const drawerNode: LayoutInvariantNode = {
    tag: { role: 'modal-overlay', id: 'source-switch', active: true, expectsModalControl: true },
    opacity: 1,
  };
  const sample: LayoutInvariantSample = {
    safeTopVp: 24,
    fontScale: 1,
    nodes: [drawerNode, closeNode],
    scanComplete: true,
    requiresHeader: false,
    requiresControl: false,
    requiresFirstContent: false,
    modalOpen: true,
    recoveryPending: false,
    checkRecovery: false,
  };
  const ok = evaluateLayoutInvariants(sample);
  assert.deepEqual(ok.violations, []);
  assert.deepEqual(ok.missing, []);
  assert.ok(ok.observedRules.includes('R5'));

  const missingHit = evaluateLayoutInvariants({
    ...sample,
    nodes: [drawerNode, { ...closeNode, hitTarget: undefined }],
  });
  assert.deepEqual(missingHit.violations.map(v => [v.rule, v.nodeId]), [['R5', 'source-switch-close']]);
});

test('readerColorWithAlpha derives 12% status disc tint and unified source control heights scale predictably', () => {
  assert.equal(readerColorWithAlpha('#FF247551', 0.12), '#1F247551');
  assert.equal(readerColorWithAlpha('#FF7BB094', 0.12), '#1F7BB094');
  assert.equal(readerColorWithAlpha('#FFC24136', 0), '#00C24136');
  assert.equal(readerColorWithAlpha('#FFC24136', 1), '#FFC24136');

  assert.equal(SOURCE_FILTER_CHIP_HEIGHT, 30);
  assert.equal(SOURCE_SELECTED_TAG_HEIGHT, 28);
  assert.equal(SOURCE_SEARCH_FIELD_HEIGHT, 40);
  assert.equal(SOURCE_FORM_INPUT_HEIGHT, 44);
  assert.equal(SOURCE_SEGMENT_CHIP_HEIGHT, 28);

  assert.equal(resolveSourceControlHeight('filterChip', 1), 30);
  assert.equal(resolveSourceControlHeight('selectedTag', 1), 28);
  assert.equal(resolveSourceControlHeight('searchField', 1), 40);
  assert.equal(resolveSourceControlHeight('formInput', 1), 44);
  assert.equal(resolveSourceControlHeight('segmentChip', 1), 28);

  assert.equal(resolveSourceControlHeight('filterChip', 1.5), 38);
  assert.equal(resolveSourceControlHeight('searchField', 1.5), 49);
  assert.equal(resolveSourceControlHeight('formInput', 1.5), 54);

  const checkBounds = readerExpandedVerticalTouchBounds(28);
  assert.equal(checkBounds.y, -8);
  assert.equal(checkBounds.height, 44);
});

test('shouldStackRulesBundleActions keeps equal-width row on standard phone and stacks on large font or narrow width', () => {
  assert.equal(shouldStackRulesBundleActions(365.7, 1.0), false);
  assert.equal(shouldStackRulesBundleActions(365.7, 1.4), false);
  assert.equal(shouldStackRulesBundleActions(365.7, 1.6), true);
  assert.equal(shouldStackRulesBundleActions(280, 1.3), true);
  assert.equal(shouldStackRulesBundleActions(0, 1.0), false);
  assert.equal(shouldStackRulesBundleActions(0, 1.6), true);
});

function horizontalOverlap(aStart: number, aWidth: number, bStart: number, bWidth: number): number {
  return Math.max(0, Math.min(aStart + aWidth, bStart + bWidth) - Math.max(aStart, bStart));
}

function verticalOverlap(aStart: number, aHeight: number, bStart: number, bHeight: number): number {
  return Math.max(0, Math.min(aStart + aHeight, bStart + bHeight) - Math.max(aStart, bStart));
}

test('bookshelf cover/list segment buttons allocate non-overlapping response regions with filter clearance', () => {
  const segmentPadding = 3;
  const sectionGap = 6;
  const boxSize = READER_SHELF_SECTION_CONTROL_SIZE; // 34vp
  assert.equal(boxSize, 34);

  const filterRegion = resolveReaderIconResponseRegion(READER_SHELF_SECTION_CONTROL_SIZE);
  assert.equal(filterRegion.width, 44);
  assert.equal(filterRegion.height, 44);
  const filterLeftOverhang = Math.max(0, -filterRegion.x);

  const coverLimits = resolveAdjacentIconSegmentHitConstraints(2, 0, segmentPadding, 0, filterLeftOverhang, sectionGap);
  const listLimits = resolveAdjacentIconSegmentHitConstraints(2, 1, segmentPadding, 0, filterLeftOverhang, sectionGap);

  const coverRegion = resolveReaderIconResponseRegion(boxSize, {
    leadingOverhang: coverLimits.leadingOverhang,
    trailingOverhang: coverLimits.trailingOverhang,
  });
  const listRegion = resolveReaderIconResponseRegion(boxSize, {
    leadingOverhang: listLimits.leadingOverhang,
    trailingOverhang: listLimits.trailingOverhang,
  });

  // Pill-local coordinates: [3..37] for cover, [37..71] for list, [80..114] for filter.
  const coverStart = segmentPadding + coverRegion.x;
  const listStart = segmentPadding + boxSize + listRegion.x;
  const pillWidth = 2 * (boxSize + segmentPadding);
  const filterStart = pillWidth + sectionGap + filterRegion.x;

  const overlapCoverList = horizontalOverlap(coverStart, coverRegion.width, listStart, listRegion.width);
  const overlapListFilter = horizontalOverlap(listStart, listRegion.width, filterStart, filterRegion.width);

  assert.equal(overlapCoverList, 0);
  assert.equal(overlapListFilter, 0);
  assert.equal(coverRegion.width, 37);
  assert.equal(coverRegion.height, 44);
  assert.equal(listRegion.width, 37);
  assert.equal(listRegion.height, 44);
  assert.ok(coverStart >= 0 && coverStart + coverRegion.width <= pillWidth / 2);
  assert.ok(listStart >= pillWidth / 2 && listStart + listRegion.width <= pillWidth);
});

test('bookshelf list-more button stays clear of book title and card outer edges while chapter-step buttons keep zero competition', () => {
  const moreBoxSize = READER_SHELF_LIST_MORE_CONTROL_SIZE;
  assert.equal(moreBoxSize, 18);
  const moreLimits = resolveBookshelfListMoreHitLimits(BOOKSHELF_LIST_TITLE_MORE_GAP, BOOKSHELF_LIST_CARD_PADDING);
  const moreRegion = resolveReaderIconResponseRegion(moreBoxSize, moreLimits);

  // Title text ends at x = -BOOKSHELF_LIST_TITLE_MORE_GAP (-4) relative to the more button.
  assert.ok(moreRegion.x > -BOOKSHELF_LIST_TITLE_MORE_GAP,
    `shelf-list-more responseRegion.x=${moreRegion.x} must not reach title gap -${BOOKSHELF_LIST_TITLE_MORE_GAP}`);
  assert.ok(moreRegion.x + moreRegion.width <= moreBoxSize + BOOKSHELF_LIST_CARD_PADDING,
    'shelf-list-more trailing edge must stay within list card right padding');
  assert.ok(moreRegion.y >= -BOOKSHELF_LIST_CARD_PADDING,
    'shelf-list-more top edge must stay within list card top padding');
  assert.ok(moreRegion.width >= 30 && moreRegion.height >= 32,
    `expected comfortable hit box, got ${moreRegion.width}x${moreRegion.height}`);

  // Reader previous/next chapter buttons (34vp) in ReaderControlChapterProgressCard.
  const stepBoxSize = READER_CHAPTER_STEP_CONTROL_SIZE;
  assert.equal(stepBoxSize, 34);
  const titleLaneHeight = 36;
  const cardPadding = 11;
  const titleGap = 8;
  const stepRegion = resolveReaderIconResponseRegion(stepBoxSize, {
    verticalTargetLimit: titleLaneHeight,
  });
  assert.deepEqual(stepRegion, { x: -5, y: -1, width: 44, height: 36 });
  assert.ok(-stepRegion.x <= cardPadding, 'chapter-step leading overhang fits inside 11vp card padding');
  assert.ok(stepRegion.x + stepRegion.width - stepBoxSize < titleGap,
    'chapter-step trailing overhang stays clear of chapter title');

  // Vertical isolation against the bookmark pill lane directly below titleLaneHeight.
  const bookmarkLaneHeight = 34;
  const bookmarkHeight = 28;
  const pillBounds = readerControlBookmarkPillHitBounds(bookmarkHeight, bookmarkLaneHeight);
  const stepTopInCard = (titleLaneHeight - stepBoxSize) / 2 + stepRegion.y;
  const pillTopInCard = titleLaneHeight + (bookmarkLaneHeight - bookmarkHeight) / 2 + pillBounds.y;
  assert.equal(verticalOverlap(stepTopInCard, stepRegion.height, pillTopInCard, pillBounds.height), 0);
});
