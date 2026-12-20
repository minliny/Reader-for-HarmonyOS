import assert from 'node:assert/strict';
import { test } from 'node:test';
import { refreshesSourceManagementAfterRequest } from '../../entry/src/main/ets/features/source/application/SourceReadPolicy.ts';

test('source management refreshes after standalone mutations and leaves bundled supply to the batch', () => {
  assert.equal(refreshesSourceManagementAfterRequest('source.supply'), false);
  assert.equal(refreshesSourceManagementAfterRequest('source.import'), true);
  assert.equal(refreshesSourceManagementAfterRequest('source.update'), true);
  assert.equal(refreshesSourceManagementAfterRequest('source.update.batch'), true);
  assert.equal(refreshesSourceManagementAfterRequest('source.delete'), true);
  assert.equal(refreshesSourceManagementAfterRequest('source.group.mutate'), true);
  assert.equal(refreshesSourceManagementAfterRequest('source.check'), true);
  assert.equal(refreshesSourceManagementAfterRequest('source.check.run'), true);
  assert.equal(refreshesSourceManagementAfterRequest('source.check.reports.clear'), true);
  assert.equal(refreshesSourceManagementAfterRequest('runtime.storage.apply'), true);
  assert.equal(refreshesSourceManagementAfterRequest('runtime.storage.restore'), true);

  assert.equal(refreshesSourceManagementAfterRequest('source.list'), false);
  assert.equal(refreshesSourceManagementAfterRequest('source.group.list'), false);
  assert.equal(refreshesSourceManagementAfterRequest('book.search'), false);
  assert.equal(refreshesSourceManagementAfterRequest('reading.progress.update'), false);
  assert.equal(refreshesSourceManagementAfterRequest('bookshelf.list'), false);
});
