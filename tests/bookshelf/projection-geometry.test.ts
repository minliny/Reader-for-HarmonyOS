import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';
import {
  buildShelfBuckets,
  shelfBucketChanged,
  shelfBucketId,
  type ShelfRowBucket,
} from '../../entry/src/main/ets/features/bookshelf/application/BookshelfRows.ts';
import {
  BOOKSHELF_GRID_COVER_RADIUS,
  BOOKSHELF_GRID_ROW_GAP,
  BOOKSHELF_LIST_CARD_PADDING,
  BOOKSHELF_LIST_COLUMN_GAP,
  BOOKSHELF_LIST_COVER_HEIGHT,
  BOOKSHELF_LIST_COVER_RADIUS,
  BOOKSHELF_LIST_COVER_WIDTH,
  projectionBookHeightForProgress,
  projectionBookTranslateXForProgress,
  projectionBookTranslateYForProgress,
  projectionBookWidthForProgress,
  projectionBucketHeightForProgress,
  projectionBucketTopMarginForProgress,
  projectionCoverCompXForProgress,
  projectionCoverCompYForProgress,
  projectionCoverRadiusForProgress,
  projectionCoverScaleXForProgress,
  projectionCoverScaleYForProgress,
  projectionListSlotX,
  projectionListSlotY,
  resolveBookshelfProjectionMetrics,
  resolveBookshelfViewSwitchPlan,
  type BookshelfProjectionMetrics,
} from '../../entry/src/main/ets/features/bookshelf/presentation/BookshelfProjectionGeometry.ts';
import { KeyedListRows, type KeyedListDiffOp } from '../../entry/src/main/ets/ui/foundation/ReaderKeyedListDiff.ts';

function sampleBook(id: string): ShelfBook {
  return { sourceId: 'local', bookId: id, title: `Book ${id}`, author: 'Author', coverUrl: `cover-${id}`, addedAt: 1 };
}

interface LayoutRect {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface ShelfLayout {
  rects: LayoutRect[];
  height: number;
  buckets: ShelfRowBucket[];
}

function layoutShelf(
  metrics: BookshelfProjectionMetrics,
  books: ShelfBook[],
  bucketColumns: number,
  progress: number,
): ShelfLayout {
  const buckets = buildShelfBuckets(books, bucketColumns, 1, metrics.gridCardWidth, []);
  const rects: LayoutRect[] = [];
  let top = 0;
  buckets.forEach((bucket: ShelfRowBucket, bucketIndex: number): void => {
    if (bucketIndex > 0) top += projectionBucketTopMarginForProgress(metrics, true, progress);
    bucket.books.forEach((book: ShelfBook, col: number): void => {
      rects.push({
        id: book.bookId,
        x: projectionBookTranslateXForProgress(metrics, col, progress),
        y: top + projectionBookTranslateYForProgress(metrics, col, progress),
        width: projectionBookWidthForProgress(metrics, progress),
        height: projectionBookHeightForProgress(metrics, progress),
      });
    });
    top += projectionBucketHeightForProgress(metrics, bucket.books.length, progress);
  });
  return { rects, height: top, buckets };
}

function assertNoOverlap(rects: LayoutRect[]): void {
  for (let i = 0; i < rects.length; i += 1) {
    for (let j = i + 1; j < rects.length; j += 1) {
      const a = rects[i];
      const b = rects[j];
      const overlap = a.x < b.x + b.width - 1e-6 && b.x < a.x + a.width - 1e-6 &&
        a.y < b.y + b.height - 1e-6 && b.y < a.y + a.height - 1e-6;
      assert.equal(overlap, false, `${a.id} overlaps ${b.id}`);
    }
  }
}

function assertInside(rects: LayoutRect[], width: number, height: number): void {
  for (const rect of rects) {
    assert.ok(Number.isFinite(rect.x) && Number.isFinite(rect.y));
    assert.ok(Number.isFinite(rect.width) && Number.isFinite(rect.height));
    assert.ok(rect.x >= -1e-6, `${rect.id} x < 0`);
    assert.ok(rect.x + rect.width <= width + 1e-6, `${rect.id} overflows width`);
    assert.ok(rect.y >= -1e-6, `${rect.id} y < 0`);
    assert.ok(rect.y + rect.height <= height + 1e-6, `${rect.id} overflows height`);
  }
}

test('cover-to-list transforms hit exact visual cover size, radius, and slot coordinates at p=0, 0.5, 1', () => {
  const phone = resolveBookshelfProjectionMetrics(328, false, 1);
  assert.equal(phone.gridColumns, 3);
  assert.equal(phone.listColumns, 1);
  assert.equal(phone.gridCardWidth, Math.floor((328 - 20) / 3));
  assert.equal(phone.gridCoverHeight, Math.round(phone.gridCardWidth * 4.1 / 3));
  assert.equal(phone.listCardWidth, 328);

  // At p = 0 (cover mode)
  assert.equal(projectionCoverScaleXForProgress(phone, 0), 1);
  assert.equal(projectionCoverScaleYForProgress(phone, 0), 1);
  assert.equal(projectionCoverRadiusForProgress(phone, 0), BOOKSHELF_GRID_COVER_RADIUS);
  assert.equal(projectionCoverCompXForProgress(phone, 0), 0);
  assert.equal(projectionCoverCompYForProgress(phone, 0), 0);
  assert.equal(projectionBookWidthForProgress(phone, 0), phone.gridCardWidth);
  assert.equal(projectionBookHeightForProgress(phone, 0), phone.gridCardHeight);
  assert.equal(projectionBookTranslateXForProgress(phone, 2, 0), 2 * (phone.gridCardWidth + phone.gridColumnGap));
  assert.equal(projectionBookTranslateYForProgress(phone, 2, 0), 0);

  // At p = 0.5 (midpoint interpolation)
  assert.equal(
    projectionBookWidthForProgress(phone, 0.5),
    (phone.gridCardWidth + phone.listCardWidth) / 2,
  );
  assert.equal(
    projectionBookTranslateYForProgress(phone, 1, 0.5),
    phone.listRowHeight / 2,
  );

  // At p = 1 (list mode): scaled cover equals 54x76, visual radius equals 6
  const scaledW = phone.gridCardWidth * projectionCoverScaleXForProgress(phone, 1);
  const scaledH = phone.gridCoverHeight * projectionCoverScaleYForProgress(phone, 1);
  assert.ok(Math.abs(scaledW - BOOKSHELF_LIST_COVER_WIDTH) < 1e-6);
  assert.ok(Math.abs(scaledH - BOOKSHELF_LIST_COVER_HEIGHT) < 1e-6);
  const avgScale = (projectionCoverScaleXForProgress(phone, 1) + projectionCoverScaleYForProgress(phone, 1)) / 2;
  const visualRadiusAtList = projectionCoverRadiusForProgress(phone, 1) * avgScale;
  assert.ok(Math.abs(visualRadiusAtList - BOOKSHELF_LIST_COVER_RADIUS) < 1e-6);

  // List cover center lands at (12 + 27, listRowHeight / 2)
  const coverCenterXAtList = phone.gridCardWidth / 2 + projectionCoverCompXForProgress(phone, 1);
  const coverCenterYAtList = phone.gridCoverHeight / 2 + projectionCoverCompYForProgress(phone, 1);
  assert.ok(Math.abs(coverCenterXAtList - (BOOKSHELF_LIST_CARD_PADDING + BOOKSHELF_LIST_COVER_WIDTH / 2)) < 1e-6);
  assert.ok(Math.abs(coverCenterYAtList - phone.listRowHeight / 2) < 1e-6);

  // Stacked list sub-rows on phone
  assert.equal(projectionBookTranslateXForProgress(phone, 0, 1), 0);
  assert.equal(projectionBookTranslateXForProgress(phone, 1, 1), 0);
  assert.equal(projectionBookTranslateYForProgress(phone, 2, 1), 2 * phone.listRowHeight);
});

test('expanded layout positions 4 grid columns into 2x2 list slots with gaps', () => {
  const expanded = resolveBookshelfProjectionMetrics(800, true, 1);
  assert.equal(expanded.gridColumns, 4);
  assert.equal(expanded.listColumns, 2);
  assert.equal(expanded.listCardWidth, (800 - BOOKSHELF_LIST_COLUMN_GAP) / 2);

  assert.equal(projectionListSlotX(expanded, 0), 0);
  assert.equal(projectionListSlotY(expanded, 0), 0);
  assert.equal(projectionListSlotX(expanded, 1), expanded.listCardWidth + BOOKSHELF_LIST_COLUMN_GAP);
  assert.equal(projectionListSlotY(expanded, 1), 0);
  assert.equal(projectionListSlotX(expanded, 2), 0);
  assert.equal(projectionListSlotY(expanded, 2), expanded.listRowHeight + expanded.listRowGap);
  assert.equal(projectionListSlotX(expanded, 3), expanded.listCardWidth + BOOKSHELF_LIST_COLUMN_GAP);
  assert.equal(projectionListSlotY(expanded, 3), expanded.listRowHeight + expanded.listRowGap);
});

test('bucket height, top margin, and large font scale budgets stay consistent', () => {
  const normal = resolveBookshelfProjectionMetrics(328, false, 1);
  assert.equal(projectionBucketHeightForProgress(normal, 0, 0.5), 0);
  assert.equal(projectionBucketHeightForProgress(normal, 3, 0), normal.gridCardHeight);
  assert.equal(projectionBucketHeightForProgress(normal, 3, 1), 3 * normal.listRowHeight);
  assert.equal(projectionBucketTopMarginForProgress(normal, false, 0), 0);
  assert.equal(projectionBucketTopMarginForProgress(normal, true, 0), BOOKSHELF_GRID_ROW_GAP);
  assert.equal(projectionBucketTopMarginForProgress(normal, true, 1), 0);

  const expanded = resolveBookshelfProjectionMetrics(800, true, 1);
  assert.equal(projectionBucketHeightForProgress(expanded, 3, 1), 2 * expanded.listRowHeight + expanded.listRowGap);
  assert.equal(projectionBucketTopMarginForProgress(expanded, true, 1), BOOKSHELF_GRID_ROW_GAP);

  const prev = normal;
  for (const scale of [1.3, 1.6, 2.0]) {
    const scaled = resolveBookshelfProjectionMetrics(328, false, scale);
    assert.ok(scaled.listRowHeight >= prev.listRowHeight);
    assert.ok(scaled.gridCardHeight >= prev.gridCardHeight);
    if (scale >= 1.6) {
      assert.equal(scaled.gridColumns, 2);
      assert.equal(scaled.listColumns, 1);
    }
  }
});

test('resolveBookshelfViewSwitchPlan coordinates outgoing fade, staggered incoming fade, and reduceMotion', () => {
  const toCover = resolveBookshelfViewSwitchPlan('cover', false, 320, 120, 120);
  assert.equal(toCover.targetListProgress, 0);
  assert.equal(toCover.targetGridOpacity, 1);
  assert.equal(toCover.targetListOpacity, 0);
  assert.equal(toCover.outgoingTarget, 'list');
  assert.equal(toCover.reflowDurationMs, 320);
  assert.equal(toCover.outgoingDurationMs, 120);
  assert.equal(toCover.incomingDelayMs, 60);
  assert.equal(toCover.incomingDurationMs, 120);
  assert.equal(toCover.safetyTimeoutMs, 400);

  const toList = resolveBookshelfViewSwitchPlan('list', false, 320, 120, 120);
  assert.equal(toList.targetListProgress, 1);
  assert.equal(toList.targetGridOpacity, 0);
  assert.equal(toList.targetListOpacity, 1);
  assert.equal(toList.outgoingTarget, 'grid');

  const reduced = resolveBookshelfViewSwitchPlan('cover', true, 320, 120, 120);
  assert.equal(reduced.reflowDurationMs, 0);
  assert.equal(reduced.outgoingDurationMs, 0);
  assert.equal(reduced.incomingDelayMs, 0);
  assert.equal(reduced.incomingDurationMs, 0);
  assert.equal(reduced.safetyTimeoutMs, 0);
});

test('unified grid-column buckets produce zero KeyedListRows diff ops across mode switches', () => {
  const books = ['a', 'b', 'c', 'd', 'e'].map(id => sampleBook(id));
  const metrics = resolveBookshelfProjectionMetrics(328, false, 1);
  const feed = new KeyedListRows<ShelfRowBucket>();
  const firstOps: KeyedListDiffOp[] = [];
  const initialBuckets = buildShelfBuckets(books, metrics.gridColumns, 1, metrics.gridCardWidth, []);
  feed.sync(initialBuckets, shelfBucketId, shelfBucketChanged, (_, ops) => firstOps.push(...ops));
  assert.deepEqual(firstOps, [{ type: 'reload' }]);

  const switchOps: KeyedListDiffOp[] = [];
  const nextBuckets = buildShelfBuckets(books, metrics.gridColumns, 1, metrics.gridCardWidth, []);
  feed.sync(nextBuckets, shelfBucketId, shelfBucketChanged, (_, ops) => switchOps.push(...ops));
  assert.deepEqual(switchOps, []);
});

test('expanded large-type list layout tiles every global row without bucket gaps for 4, 5, 6 and 7 books', () => {
  for (const scale of [1.6, 2.0]) {
    const metrics = resolveBookshelfProjectionMetrics(800, true, scale);
    assert.equal(metrics.gridColumns, 3);
    assert.equal(metrics.listColumns, 2);
    for (const count of [4, 5, 6, 7]) {
      const books = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].slice(0, count).map(sampleBook);
      const layout = layoutShelf(metrics, books, metrics.bucketColumns, 1);
      const rows = Math.ceil(count / metrics.listColumns);
      assert.equal(layout.rects.length, count);
      assert.equal(layout.height, rows * metrics.listRowHeight + (rows - 1) * metrics.listRowGap);
      books.forEach((book: ShelfBook, index: number): void => {
        const rect = layout.rects[index];
        assert.equal(rect.id, book.bookId);
        assert.equal(rect.width, metrics.listCardWidth);
        assert.equal(rect.height, metrics.listRowHeight);
        assert.equal(rect.x, (index % metrics.listColumns) * (metrics.listCardWidth + BOOKSHELF_LIST_COLUMN_GAP));
        assert.equal(rect.y, Math.floor(index / metrics.listColumns) * (metrics.listRowHeight + metrics.listRowGap));
      });
      assertNoOverlap(layout.rects);
      assertInside(layout.rects, metrics.contentWidth, layout.height);
      if (count % 2 === 1) {
        const lastRow = rows - 1;
        const rightSlot = layout.rects.filter((rect: LayoutRect): boolean =>
          rect.x > 0 && Math.abs(rect.y - lastRow * (metrics.listRowHeight + metrics.listRowGap)) < 1e-6);
        assert.equal(rightSlot.length, 0);
      }
    }
  }
});

test('expanded 1.0x layout keeps 4 grid columns and 2 list columns gap-free across buckets', () => {
  const metrics = resolveBookshelfProjectionMetrics(800, true, 1);
  assert.equal(metrics.gridColumns, 4);
  assert.equal(metrics.listColumns, 2);
  for (const count of [4, 5, 6, 7]) {
    const books = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].slice(0, count).map(sampleBook);
    const list = layoutShelf(metrics, books, metrics.bucketColumns, 1);
    const listRows = Math.ceil(count / 2);
    assert.equal(list.height, listRows * metrics.listRowHeight + (listRows - 1) * metrics.listRowGap);
    books.forEach((book: ShelfBook, index: number): void => {
      const rect = list.rects[index];
      assert.equal(rect.id, book.bookId);
      assert.equal(rect.x, (index % 2) * (metrics.listCardWidth + BOOKSHELF_LIST_COLUMN_GAP));
      assert.equal(rect.y, Math.floor(index / 2) * (metrics.listRowHeight + metrics.listRowGap));
    });
    assertNoOverlap(list.rects);
    assertInside(list.rects, metrics.contentWidth, list.height);

    const grid = layoutShelf(metrics, books, metrics.bucketColumns, 0);
    const gridRows = Math.ceil(count / metrics.gridColumns);
    assert.equal(grid.height, gridRows * metrics.gridCardHeight + (gridRows - 1) * BOOKSHELF_GRID_ROW_GAP);
    books.forEach((book: ShelfBook, index: number): void => {
      const rect = grid.rects[index];
      assert.equal(rect.id, book.bookId);
      assert.equal(rect.width, metrics.gridCardWidth);
      assert.equal(rect.height, metrics.gridCardHeight);
      assert.equal(rect.x, (index % metrics.gridColumns) * (metrics.gridCardWidth + metrics.gridColumnGap));
      assert.equal(rect.y, Math.floor(index / metrics.gridColumns) * (metrics.gridCardHeight + BOOKSHELF_GRID_ROW_GAP));
    });
    assertNoOverlap(grid.rects);
    assertInside(grid.rects, metrics.contentWidth, grid.height);
  }
});

test('narrow layouts stay gap-free and exact at 1.0x, 1.6x and 2.0x', () => {
  for (const scale of [1, 1.6, 2]) {
    const metrics = resolveBookshelfProjectionMetrics(328, false, scale);
    assert.equal(metrics.gridColumns, scale >= 1.6 ? 2 : 3);
    assert.equal(metrics.listColumns, 1);
    for (const count of [5, 6]) {
      const books = ['a', 'b', 'c', 'd', 'e', 'f'].slice(0, count).map(sampleBook);
      const list = layoutShelf(metrics, books, metrics.bucketColumns, 1);
      assert.equal(list.rects.length, count);
      assert.equal(list.height, count * metrics.listRowHeight);
      books.forEach((book: ShelfBook, index: number): void => {
        const rect = list.rects[index];
        assert.equal(rect.id, book.bookId);
        assert.equal(rect.x, 0);
        assert.equal(rect.y, index * metrics.listRowHeight);
      });
      assertNoOverlap(list.rects);
      assertInside(list.rects, metrics.contentWidth, list.height);

      const grid = layoutShelf(metrics, books, metrics.bucketColumns, 0);
      const gridRows = Math.ceil(count / metrics.gridColumns);
      assert.equal(grid.height, gridRows * metrics.gridCardHeight + (gridRows - 1) * BOOKSHELF_GRID_ROW_GAP);
      books.forEach((book: ShelfBook, index: number): void => {
        const rect = grid.rects[index];
        assert.equal(rect.id, book.bookId);
        assert.equal(rect.x, (index % metrics.gridColumns) * (metrics.gridCardWidth + metrics.gridColumnGap));
        assert.equal(rect.y, Math.floor(index / metrics.gridColumns) * (metrics.gridCardHeight + BOOKSHELF_GRID_ROW_GAP));
      });
      assertNoOverlap(grid.rects);
      assertInside(grid.rects, metrics.contentWidth, grid.height);
    }
  }
});

test('expanded large-type transition stays continuous and keeps every card inside its interpolated bucket height', () => {
  const metrics = resolveBookshelfProjectionMetrics(800, true, 1.6);
  const books = ['a', 'b', 'c', 'd', 'e', 'f'].map(sampleBook);
  const gridHeight = 2 * metrics.gridCardHeight + BOOKSHELF_GRID_ROW_GAP;
  const listHeight = 3 * metrics.listRowHeight + 2 * metrics.listRowGap;
  let previous = layoutShelf(metrics, books, metrics.bucketColumns, 0);
  assert.equal(previous.height, gridHeight);
  assertNoOverlap(previous.rects);
  for (const progress of [0.25, 0.5, 0.75, 1]) {
    const layout = layoutShelf(metrics, books, metrics.bucketColumns, progress);
    assert.ok(Math.abs(layout.height - (gridHeight + (listHeight - gridHeight) * progress)) < 1e-6);
    assertInside(layout.rects, metrics.contentWidth, layout.height);
    for (let i = 0; i < layout.rects.length; i += 1) {
      const before = previous.rects[i];
      const after = layout.rects[i];
      assert.ok(Math.abs(after.x - before.x) < metrics.contentWidth);
      assert.ok(Math.abs(after.y - before.y) < listHeight);
    }
    if (progress === 1) {
      assert.equal(layout.height, listHeight);
      assertNoOverlap(layout.rects);
    }
    previous = layout;
  }
});
