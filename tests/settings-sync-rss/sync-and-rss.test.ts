import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SyncWriteObservation } from '../../entry/src/main/ets/features/sync/application/SyncOperationProjection.ts';

test('a new sync operation owns independent acknowledgement and readback facts', () => {
  const previous = new SyncWriteObservation();
  previous.write.dispatched();
  const current = new SyncWriteObservation();
  assert.equal(previous.write.confirmation(), 'unknown');
  assert.equal(current.write.confirmation(), 'undispatched');
  assert.ok(current.writeGeneration > previous.writeGeneration);
  assert.equal(current.uploadQualified, false);
  assert.equal(current.configReceiptQualified, false);
});
