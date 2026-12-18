import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGateway.ts';
import {
  buildShelfBuckets, currentShelfBook, shelfBucketChanged, shelfBucketColumns, shelfBucketId, shelfColumns,
  type ShelfRowBucket,
} from '../../entry/src/main/ets/features/bookshelf/application/BookshelfRows.ts';
import { KeyedListRows, type KeyedListDiffOp } from '../../entry/src/main/ets/ui/foundation/ReaderKeyedListDiff.ts';

function book(id: string, sourceId = 'local'): ShelfBook {
  return { sourceId, bookId: id, title: id, author: '', coverUrl: 'cover-' + id, addedAt: 1 };
}

function shelfFeed() {
  const feed = new KeyedListRows<ShelfRowBucket>();
  return (books: ShelfBook[], columns = 1, width = 0, failures: string[] = [], navigation = 1) => {
    const ops: KeyedListDiffOp[] = [];
    const buckets = buildShelfBuckets(books, columns, navigation, width, failures);
    const rows = feed.sync(buckets, shelfBucketId, shelfBucketChanged, (_, changes) => ops.push(...changes));
    return { rows, rendered: rows.map(row => feed.renderKey(row)), ops };
  };
}

test('shelf identity separates sources and changes only the book whose group, progress or cover changed', () => {
  const update = shelfFeed();
  const a = book('shared'), b = book('shared', 'network');
  const first = update([a, b]);
  assert.deepEqual(first.ops, [{ type: 'reload' }]);
  assert.notEqual(first.rows[0].id, first.rows[1].id);
  assert.deepEqual(update([{ ...a }, { ...b }]).ops, []);
  const grouped = { ...b, group: '甲组' };
  const result = update([a, grouped]);
  assert.deepEqual(result.ops, [{ type: 'change', index: 1, key: result.rendered[1] }]);
  assert.equal(first.rendered[0], result.rendered[0]);
  assert.notEqual(first.rendered[1], result.rendered[1]);
  assert.equal(first.rows[1].id, result.rows[1].id);
  const progress = { ...a, readingPosition: { chapterIndex: 2, chapterOffset: 5, updatedAt: 1 } };
  const reading = update([progress, grouped]);
  assert.deepEqual(reading.ops, [{ type: 'change', index: 0, key: reading.rendered[0] }]);
  const failed = update([progress, grouped], 1, 0, [a.coverUrl!]);
  assert.deepEqual(failed.ops.map(op => op.type), ['change', 'change']);
});

test('shelf moves interior rows, then pays for only the changed end decoration on append and removal', () => {
  const update = shelfFeed();
  const [a, b, c, d, e] = ['a', 'b', 'c', 'd', 'e'].map(id => book(id));
  const initial = update([a, b, c, d]);
  const moved = update([a, c, b, d]);
  assert.deepEqual(moved.ops, [{ type: 'move', from: 1, to: 2 }]);
  assert.equal(moved.rendered[1], initial.rendered[2]);
  const more = update([a, c, b, d, e]);
  assert.deepEqual(more.ops, [
    { type: 'add', index: 4, count: 1, keys: [more.rendered[4]] },
    { type: 'change', index: 3, key: more.rendered[3] },
  ]);
  assert.equal(more.rows[3].isLast, false);
  assert.equal(more.rows[4].isLast, true);
  const less = update([c, b, d, e]);
  assert.deepEqual(less.ops, [
    { type: 'delete', index: 0, count: 1 },
    { type: 'change', index: 0, key: less.rendered[0] },
  ]);
  assert.equal(less.rows[0].isFirst, true);
  assert.equal(less.rendered[1], more.rendered[2]);
});

test('a partial cover row keeps its identity as members, order, layout and navigation change', () => {
  const update = shelfFeed();
  const books = ['a', 'b', 'c', 'd', 'e'].map(id => book(id));
  const initial = update(books, 3, 88);
  const full = update([...books, book('f')], 3, 88);
  assert.deepEqual(full.ops, [{ type: 'change', index: 1, key: full.rendered[1] }]);
  assert.equal(full.rows[1].id, initial.rows[1].id);
  const reordered = [books[0], books[2], books[1], books[3], books[4], book('f')];
  const swapped = update(reordered, 3, 88);
  assert.deepEqual(swapped.ops, [{ type: 'change', index: 0, key: swapped.rendered[0] }]);
  assert.deepEqual(update(reordered, 3, 100).ops.map(op => op.type), ['change', 'change']);
  assert.deepEqual(update(reordered, 3, 100, [], 2).ops, []);
  const resized = update(reordered, 2, 136, [], 2);
  assert.deepEqual(resized.rows.flatMap(row => row.books), reordered);
  assert.ok(!resized.ops.some(op => op.type === 'reload'));
});

test('cover columns respond to live large type and list grouping keeps the same anchor stride', () => {
  assert.equal(shelfColumns(true, false, 1), 3);
  assert.equal(shelfColumns(true, true, 1.3), 4);
  for (const scale of [1.6, 2]) {
    assert.equal(shelfColumns(true, false, scale), 2);
    assert.equal(shelfColumns(true, true, scale), 3);
    assert.equal(shelfColumns(false, false, scale), 1);
    assert.equal(shelfColumns(false, true, scale), 2);
  }
});

test('expanded large-type buckets align both grid and list row boundaries', () => {
  assert.equal(shelfBucketColumns(4, 2), 4);
  assert.equal(shelfBucketColumns(3, 2), 6);
  assert.equal(shelfBucketColumns(3, 1), 3);
  assert.equal(shelfBucketColumns(2, 1), 2);
  const books = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(id => book(id));
  const buckets = buildShelfBuckets(books, shelfBucketColumns(3, 2), 1, 100, []);
  assert.deepEqual(buckets.map(bucket => bucket.books.map(item => item.bookId)), [
    ['a', 'b', 'c', 'd', 'e', 'f'],
    ['g'],
  ]);
  assert.equal(buckets[0].isLastRow, false);
  assert.equal(buckets[1].isLastRow, true);
});

test('a retained row opens the current book metadata and cannot act on a removed or different source', () => {
  const update = shelfFeed();
  const a = book('shared'), b = book('shared', 'network');
  const retained = update([a, b]).rows[1].books[0];
  const revised = { ...b, sourceName: '新书源名', intro: '新版简介', localOriginalMissing: true };
  assert.deepEqual(update([a, revised]).ops, []);
  assert.equal(currentShelfBook([a, revised], retained), revised);
  assert.equal(currentShelfBook([a], retained), undefined);
});
