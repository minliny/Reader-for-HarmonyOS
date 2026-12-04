import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isSourceManagementMutation } from '../../entry/src/main/ets/features/source/application/SourceReadPolicy.ts';

test('isSourceManagementMutation classifies source-mutating commands accurately', () => {
  assert.equal(isSourceManagementMutation('source.supply', { operation: 'apply' }), true);
  assert.equal(isSourceManagementMutation('source.supply', { operation: 'withdraw' }), true);
  assert.equal(isSourceManagementMutation('source.import', {}), true);
  assert.equal(isSourceManagementMutation('source.update', {}), true);
  assert.equal(isSourceManagementMutation('source.delete', {}), true);
  assert.equal(isSourceManagementMutation('source.group.mutate', {}), true);
  assert.equal(isSourceManagementMutation('source.check', {}), true);
  assert.equal(isSourceManagementMutation('source.check.run', {}), true);
  assert.equal(isSourceManagementMutation('source.check.reports.clear', {}), true);
  assert.equal(isSourceManagementMutation('runtime.storage.apply', {}), true);
  assert.equal(isSourceManagementMutation('runtime.storage.restore', {}), true);

  assert.equal(isSourceManagementMutation('source.supply', { operation: 'status' }), false);
  assert.equal(isSourceManagementMutation('source.supply', { operation: 'finish' }), false);
  assert.equal(isSourceManagementMutation('source.list', {}), false);
  assert.equal(isSourceManagementMutation('source.group.list', {}), false);
  assert.equal(isSourceManagementMutation('book.search', {}), false);
  assert.equal(isSourceManagementMutation('reading.progress.update', {}), false);
  assert.equal(isSourceManagementMutation('bookshelf.list', {}), false);
});
