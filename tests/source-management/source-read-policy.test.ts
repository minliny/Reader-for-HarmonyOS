import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  decideSourceOpenRead,
  isSourceManagementMutation,
  SOURCE_INITIAL_LOADING_DELAY_MS,
  SourceLoadingDelayGate,
  type SourceOpenReadInput,
} from '../../entry/src/main/ets/features/source/application/SourceReadPolicy.ts';

function baseOpenInput(overrides: Partial<SourceOpenReadInput> = {}): SourceOpenReadInput {
  return {
    hasRead: true,
    lastReadRevision: 3,
    currentRevision: 3,
    hasPendingImportReadback: false,
    hasUnresolvedReceipt: false,
    originalBlocked: false,
    lastReadFailed: false,
    hasQueuedOperations: false,
    ...overrides,
  };
}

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

test('decideSourceOpenRead reuses clean snapshots and refreshes only when dirty or unread', () => {
  assert.equal(decideSourceOpenRead(baseOpenInput({ hasRead: false })), 'initial-read');
  assert.equal(decideSourceOpenRead(baseOpenInput()), 'reuse-snapshot');
  assert.equal(decideSourceOpenRead(baseOpenInput({ currentRevision: 4 })), 'silent-refresh');
  assert.equal(decideSourceOpenRead(baseOpenInput({ hasPendingImportReadback: true })), 'silent-refresh');
  assert.equal(decideSourceManagementCheck('hasUnresolvedReceipt'), 'silent-refresh');
  assert.equal(decideSourceManagementCheck('originalBlocked'), 'silent-refresh');
  assert.equal(decideSourceManagementCheck('lastReadFailed'), 'silent-refresh');
  assert.equal(decideSourceManagementCheck('hasQueuedOperations'), 'silent-refresh');
});

function decideSourceManagementCheck(
  field: 'hasUnresolvedReceipt' | 'originalBlocked' | 'lastReadFailed' | 'hasQueuedOperations',
): string {
  const input = baseOpenInput();
  input[field] = true;
  return decideSourceOpenRead(input);
}

test('SourceLoadingDelayGate suppresses fast read flashes and reveals slow or immediate loads', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const events: boolean[] = [];
  const gate = new SourceLoadingDelayGate((visible: boolean) => events.push(visible));

  // Fast read completes before the delay threshold: never flashes loading UI.
  gate.begin();
  assert.equal(gate.isVisible(), false);
  t.mock.timers.tick(SOURCE_INITIAL_LOADING_DELAY_MS - 1);
  assert.deepEqual(events, []);
  gate.end();
  t.mock.timers.tick(SOURCE_INITIAL_LOADING_DELAY_MS);
  assert.deepEqual(events, []);
  assert.equal(gate.isVisible(), false);

  // Slow read crosses the delay threshold: shows loading UI, then hides on end.
  gate.begin();
  t.mock.timers.tick(SOURCE_INITIAL_LOADING_DELAY_MS - 1);
  assert.deepEqual(events, []);
  t.mock.timers.tick(1);
  assert.deepEqual(events, [true]);
  assert.equal(gate.isVisible(), true);
  gate.end();
  assert.deepEqual(events, [true, false]);
  assert.equal(gate.isVisible(), false);

  // Immediate explicit retry reveals loading UI synchronously.
  gate.begin(true);
  assert.deepEqual(events, [true, false, true]);
  assert.equal(gate.isVisible(), true);
  gate.end();
  assert.deepEqual(events, [true, false, true, false]);

  // Disposal cancels pending timer and avoids post-dispose callbacks.
  gate.begin();
  gate.dispose();
  t.mock.timers.tick(SOURCE_INITIAL_LOADING_DELAY_MS);
  assert.deepEqual(events, [true, false, true, false]);
  assert.equal(gate.isVisible(), false);
});
