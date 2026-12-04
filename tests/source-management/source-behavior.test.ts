import assert from 'node:assert/strict';
import { test } from 'node:test';
import { encodeGroupMutation, prepareGroupedSourceDocument, prepareSubscriptionDocument } from '../../entry/src/main/ets/features/source/application/SourceWire.ts';

test('import preview preserves the exact rule DTO and reports invalid rows without losing selectable sources', () => {
  const document = [
    { bookSourceUrl: 'https://one.example/#provider', bookSourceName: 'Novel', bookSourceType: 0, bookSourceGroup: 'Shelf', ruleSearch: { name: 'title' } },
    { invalid: true },
    { bookSourceUrl: 'https://two.example/', bookSourceName: 'Comic', bookSourceType: 2 },
  ];
  const preview = prepareGroupedSourceDocument(JSON.stringify(document), (raw) => new URL(raw));
  assert.deepEqual(preview.items.map(({ sourceId, index }) => [sourceId, index]), [
    ['https://one.example/#provider', 0], ['https://two.example/', 2],
  ]);
  assert.deepEqual(preview.items[0].bookSource, document[0]);
  assert.deepEqual(preview.failures.map(({ index }) => index), [1]);
});

test('a malformed row in an online subscription cannot displace another source identity', () => {
  const correct = { bookSourceUrl: 'https://source.example/', bookSourceName: 'Novel' };
  const result = prepareSubscriptionDocument(JSON.stringify([
    { bookSourceUrl: '', bookSourceName: 'Rejected' }, correct,
  ]));
  assert.deepEqual(result.items, [{ index: 1, sourceId: correct.bookSourceUrl, bookSource: correct }]);
  assert.equal(result.failures.length, 1);
  assert.equal(result.failures[0].index, 0);
});

test('source group assignment uses only the target and keeps an empty target for ungrouping', () => {
  const sourceIds = ['a'];
  // Same mutation payload as Core conformance valid-rules-source-group-assign.json.
  assert.deepEqual(encodeGroupMutation({
    expectedRevision: 0, action: 'assign', groupId: 'group-previous', targetGroupId: '', sourceIds,
  }), { expectedRevision: 0, action: 'assign', targetGroupId: '', sourceIds });
  assert.deepEqual(encodeGroupMutation({
    expectedRevision: 1, action: 'assign', targetGroupId: 'group-next', sourceIds,
  }), { expectedRevision: 1, action: 'assign', targetGroupId: 'group-next', sourceIds });
});
