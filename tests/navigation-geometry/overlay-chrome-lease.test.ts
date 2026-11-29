import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ReaderOverlayChromeStack } from '../../entry/src/main/ets/app/ReaderOverlayChromeStack.ts';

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
  assert.match(coordinator, /export class ReaderOverlayChromeLease\b/);
  assert.match(coordinator, /static acquireAppOverlayChrome\(/);
  assert.match(coordinator, /static releaseOverlayLeaseIfCurrent\(/);
  const reqAppStart = coordinator.indexOf('static requestAppChrome()');
  assert.ok(reqAppStart >= 0);
  const reqAppBody = coordinator.slice(reqAppStart, reqAppStart + 320);
  assert.match(
    reqAppBody,
    /overlayChromeStack\.active\(\)/,
    'requestAppChrome must check overlayChromeStack.active() so direct callers cannot clobber active overlay leases',
  );
});
