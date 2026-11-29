import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ReaderOverlayChromeStack } from '../../entry/src/main/ets/app/ReaderOverlayChromeStack.ts';
import {
  ReaderWindowChromeCoordinator,
  type ReaderWindowChromeDesiredState,
} from '../../entry/src/main/ets/app/ReaderWindowChromeCoordinator.ts';

const ETS_ROOT = fileURLToPath(new URL('../../entry/src/main/ets', import.meta.url));

test('ReaderOverlayChromeStack enforces structured lease ids and stale-release isolation', () => {
  const stack = new ReaderOverlayChromeStack<string>();

  const first = stack.upsertLease('modal-a', 'style-1', 101, {
    owner: 'bookshelf-action',
    routeGeneration: 4,
    mountId: 'm-1',
  });
  assert.equal(first.leaseId, 101);
  assert.equal(first.owner, 'bookshelf-action');
  assert.equal(first.routeGeneration, 4);
  assert.equal(stack.has('modal-a'), true);
  assert.equal(stack.size(), 1);
  assert.equal(stack.active(), 'style-1');

  // Re-acquiring the same token issues a newer leaseId. A late release holding the old leaseId must be ignored.
  const replacement = stack.upsertLease('modal-a', 'style-2', 102, {
    owner: 'bookshelf-action',
    routeGeneration: 5,
    mountId: 'm-2',
  });
  assert.equal(replacement.leaseId, 102);
  assert.deepEqual(stack.removeLease('modal-a', 101), { changed: false, active: 'style-2' });
  assert.equal(stack.has('modal-a'), true);
  assert.equal(stack.active(), 'style-2');

  // Layering a second overlay and releasing with the current leaseId restores the first overlay cleanly.
  stack.upsertLease('modal-b', 'style-b', 103, { owner: 'local-import', routeGeneration: 5 });
  assert.equal(stack.activeEntry()?.token, 'modal-b');
  assert.deepEqual(stack.removeLease('modal-b', 103), { changed: true, active: 'style-2' });

  // Pruning stale route generations removes matching leases without disturbing active ones.
  stack.upsertLease('modal-c', 'style-c', 104, { owner: 'stale', routeGeneration: 3 });
  const pruned = stack.removeWhere((entry) => entry.routeGeneration === 3);
  assert.equal(pruned.changed, true);
  assert.equal(stack.active(), 'style-2');
  assert.equal(stack.size(), 1);
});

test('ReaderOverlayChromeHelper and ReaderWindowCoordinator keep transparentSystemBars and requestAppChrome lease protection', () => {
  const helper = fs.readFileSync(`${ETS_ROOT}/app/ReaderOverlayChromeHelper.ets`, 'utf8');
  assert.match(
    helper,
    /new ReaderWindowChromeStyle\([^)]*,\s*true\)/,
    'readerAppScrimmedStatusChrome must enable transparentSystemBars = true consistently',
  );

  const coordinator = fs.readFileSync(`${ETS_ROOT}/app/ReaderWindowCoordinator.ts`, 'utf8');
  assert.match(coordinator, /export \{ ReaderOverlayChromeLease\b/);
  assert.match(coordinator, /static acquireAppOverlayChrome\(/);
  assert.equal(/static claimAppOverlayChrome\b/.test(coordinator), false);
  assert.equal(/static releaseAppOverlayChrome\b/.test(coordinator), false);
});

test('ReaderWindowChromeCoordinator enforces lease isolation, reader/app interleaving, late exit chrome, and epoch detach', () => {
  const emissions: ReaderWindowChromeDesiredState<string>[] = [];
  const coordinator = new ReaderWindowChromeCoordinator<string>('app-default', (desired) => {
    emissions.push(desired);
  });
  assert.deepEqual(coordinator.desired(), { owner: 'app', style: 'app-default' });

  // 1. Rejected accepts guard returns an inert lease without touching the stack or emitting chrome.
  const rejected = coordinator.acquireAppOverlayChrome('modal-a', 'scrim-a', {
    owner: 'test',
    accepts: () => false,
  });
  assert.equal(rejected.claimed, false);
  assert.equal(rejected.isActive(), false);
  rejected.release();
  assert.equal(coordinator.overlayStackSize(), 0);
  assert.equal(emissions.length, 0);

  // 2. Same-token replacement: stale lease.release() from first owner is ignored; repeated release is idempotent.
  const lease1 = coordinator.acquireAppOverlayChrome('sheet:1', 'scrim-1', { owner: 'sheet', routeGeneration: 1 });
  const lease2 = coordinator.acquireAppOverlayChrome('sheet:1', 'scrim-2', { owner: 'sheet', routeGeneration: 2 });
  assert.equal(coordinator.desired().style, 'scrim-2');
  lease1.release();
  assert.equal(coordinator.overlayStackSize(), 1);
  assert.equal(coordinator.desired().style, 'scrim-2');

  // 3. Interleaving reader controls & reader-session overlay with an active app overlay lease:
  //    late requestAppChrome() restores the active app overlay instead of bare app-default chrome.
  coordinator.requestReaderChrome('reader-paper');
  assert.deepEqual(coordinator.desired(), { owner: 'reader', style: 'reader-paper' });
  coordinator.requestOverlayChrome('reader-control-scrim');
  assert.deepEqual(coordinator.desired(), { owner: 'overlay', style: 'reader-control-scrim' });

  coordinator.requestAppChrome();
  assert.deepEqual(coordinator.desired(), { owner: 'overlay', style: 'scrim-2' });

  // Releasing lease2 once restores bare app-default chrome; repeated calls are no-ops.
  lease2.release();
  lease2.release();
  assert.equal(coordinator.overlayStackSize(), 0);
  assert.deepEqual(coordinator.desired(), { owner: 'app', style: 'app-default' });

  // 4. Epoch rollover via detach() invalidates any pre-detach lease handles so late teardown callbacks cannot mutate new windows.
  const oldEpochLease = coordinator.acquireAppOverlayChrome('modal-epoch', 'scrim-old', { owner: 'old-win' });
  coordinator.detach();
  coordinator.beginInstallEpoch(coordinator.installEpoch() + 1);
  const newEpochLease = coordinator.acquireAppOverlayChrome('modal-epoch', 'scrim-new', { owner: 'new-win' });
  assert.equal(coordinator.desired().style, 'scrim-new');

  oldEpochLease.release();
  assert.equal(coordinator.overlayStackSize(), 1);
  assert.equal(coordinator.desired().style, 'scrim-new');

  newEpochLease.release();
  assert.equal(coordinator.overlayStackSize(), 0);
  assert.deepEqual(coordinator.desired(), { owner: 'app', style: 'app-default' });
});
