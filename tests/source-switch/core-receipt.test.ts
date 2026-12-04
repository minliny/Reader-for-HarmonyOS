import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { decodeSwitchCommitReceipt, decodeSwitchRollbackReceipt } from '../../entry/src/main/ets/features/source/application/SourceWire.ts';
import type { SourceSwitchCommitParams } from '../../entry/src/main/ets/common/SourceSwitchContracts.ts';

const fixture = JSON.parse(readFileSync(new URL('../contracts/rpc-projections.json', import.meta.url), 'utf8'));
const { commit, rollback } = fixture.sourceSwitch;
const request: SourceSwitchCommitParams = {
  from: { sourceId: 'source-old', bookId: 'book-old' },
  target: { sourceId: 'source-new', bookId: 'book-new', title: 'Fixture Novel' },
  newToc: [commit.matchedChapter], currentChapterIndex: 1, currentChapterTitle: 'Chapter 2', updatedAt: 1,
};

test('a real Core switch and rollback produce one transaction and restore the original shelf identity', () => {
  const switched = decodeSwitchCommitReceipt(commit, request);
  const restored = decodeSwitchRollbackReceipt(rollback, switched.transactionId);
  assert.equal(switched.matchedChapter.order, 1);
  assert.deepEqual([switched.book.sourceId, switched.book.bookId], ['source-new', 'book-new']);
  assert.equal(restored.changed, true);
  assert.deepEqual([restored.restoredBook.sourceId, restored.restoredBook.bookId], ['source-old', 'book-old']);
});

test('a receipt for another caller, target, or rollback is rejected before publication', () => {
  assert.throws(() => decodeSwitchCommitReceipt(commit, { ...request, operationId: 'other/1' }), /another caller/);
  assert.throws(() => decodeSwitchCommitReceipt(commit, { ...request, target: { ...request.target, bookId: 'other' } }), /another book/);
  assert.throws(() => decodeSwitchRollbackReceipt(rollback, 'other/1'), /invalid transaction result/);
});
