import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ReaderOverlayChromeStack } from '../../entry/src/main/ets/app/ReaderOverlayChromeStack.ts';
import {
  ReaderWindowChromeCoordinator,
  type ReaderWindowChromeDesiredState,
} from '../../entry/src/main/ets/app/ReaderWindowChromeCoordinator.ts';
import {
  ReaderOverlayChromeLease,
  type ReaderWindowChromeStyleSpec,
} from '../../entry/src/main/ets/common/ReaderOverlayChromePort.ts';

function makeChromeSpec(
  underlayColor: string,
  tone: 'light' | 'dark',
  contentColor: string,
): ReaderWindowChromeStyleSpec {
  return {
    underlayColor,
    tone,
    contentColor,
    paperThemeId: '',
    transparentSystemBars: true,
    navigationUnderlayColor: underlayColor,
    navigationContentColor: contentColor,
  };
}

test('ReaderOverlayChromeStack.updateLeaseStyle updates matching entry in-place without promoting it to stack top', () => {
  const stack = new ReaderOverlayChromeStack<string>();
  stack.upsertLease('sheet:lower', 'lower-day', 1, { owner: 'bottom-sheet', mountId: '1' });
  stack.upsertLease('sheet:upper', 'upper-day', 2, { owner: 'bottom-sheet', mountId: '2' });

  assert.equal(stack.updateLeaseStyle('sheet:lower', 1, 'lower-night'), false);
  assert.equal(stack.size(), 2);
  assert.equal(stack.activeEntry()?.token, 'sheet:upper');
  assert.equal(stack.active(), 'upper-day');

  // Mismatched leaseId or absent token must not mutate stack entries.
  assert.equal(stack.updateLeaseStyle('sheet:lower', 99, 'stale-write'), false);
  assert.equal(stack.updateLeaseStyle('sheet:missing', 1, 'missing-write'), false);

  // Updating the current top entry returns true and refreshes active() immediately.
  assert.equal(stack.updateLeaseStyle('sheet:upper', 2, 'upper-night'), true);
  assert.equal(stack.active(), 'upper-night');

  // Removing the upper entry reveals the in-place updated lower entry.
  assert.deepEqual(stack.removeLease('sheet:upper', 2), { changed: true, active: 'lower-night' });
  assert.equal(stack.activeEntry()?.token, 'sheet:lower');
});

test('nested two-layer chrome leases allow in-place style updates without stealing top ownership', () => {
  const appDefault = makeChromeSpec('#F8F4EC', 'dark', '#FF2B241D');
  const lowerDay = makeChromeSpec('#FF9E9B95', 'dark', '#FF1D1B18');
  const lowerNight = makeChromeSpec('#FF060707', 'light', '#FFECE8E0');
  const upperDay = makeChromeSpec('#FFA39F99', 'dark', '#FF1D1B18');
  const upperNight = makeChromeSpec('#FF080909', 'light', '#FFECE8E0');

  const emissions: ReaderWindowChromeDesiredState<ReaderWindowChromeStyleSpec>[] = [];
  const coordinator = new ReaderWindowChromeCoordinator<ReaderWindowChromeStyleSpec>(appDefault, (desired) => {
    emissions.push(desired);
  });

  const lowerLease: ReaderOverlayChromeLease<ReaderWindowChromeStyleSpec> = coordinator.acquireAppOverlayChrome(
    'bottom-sheet:10',
    lowerDay,
    { owner: 'bottom-sheet', mountId: '10' },
  );
  const upperLease: ReaderOverlayChromeLease<ReaderWindowChromeStyleSpec> = coordinator.acquireAppOverlayChrome(
    'bottom-sheet:11',
    upperDay,
    { owner: 'bottom-sheet', mountId: '11' },
  );
  assert.equal(coordinator.overlayStackSize(), 2);
  assert.equal(coordinator.activeOverlayEntry()?.token, 'bottom-sheet:11');
  assert.deepEqual(coordinator.desired(), { owner: 'overlay', style: upperDay });
  assert.equal(emissions.length, 2);

  // Lower sheet updating its theme in-place must NOT steal top ownership or trigger syncDesiredState.
  lowerLease.updateStyle(lowerNight);
  assert.equal(emissions.length, 2);
  assert.equal(coordinator.activeOverlayEntry()?.token, 'bottom-sheet:11');
  assert.deepEqual(coordinator.desired(), { owner: 'overlay', style: upperDay });

  // Top sheet updating its theme refreshes desired state immediately.
  upperLease.updateStyle(upperNight);
  assert.equal(emissions.length, 3);
  assert.deepEqual(coordinator.desired(), { owner: 'overlay', style: upperNight });

  // Releasing top sheet restores the already-updated lower sheet theme.
  upperLease.release();
  assert.equal(emissions.length, 4);
  assert.equal(coordinator.activeOverlayEntry()?.token, 'bottom-sheet:10');
  assert.deepEqual(coordinator.desired(), { owner: 'overlay', style: lowerNight });

  // Releasing lower sheet restores app base chrome; subsequent updates on released/detached leases are ignored.
  lowerLease.release();
  assert.equal(emissions.length, 5);
  assert.deepEqual(coordinator.desired(), { owner: 'app', style: appDefault });

  lowerLease.updateStyle(lowerDay);
  assert.equal(emissions.length, 5);

  const epochLease = coordinator.acquireAppOverlayChrome('bottom-sheet:12', lowerDay, { owner: 'bottom-sheet' });
  const emissionsBeforeDetach = emissions.length;
  coordinator.detach();
  epochLease.updateStyle(lowerNight);
  assert.equal(emissions.length, emissionsBeforeDetach);
  assert.deepEqual(coordinator.desired(), { owner: 'app', style: appDefault });
});
