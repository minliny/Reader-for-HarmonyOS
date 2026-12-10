import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';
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
  const helper = fs.readFileSync(`${ETS_ROOT}/ui/surfaces/ReaderOverlayChromeHelper.ets`, 'utf8');
  assert.match(
    helper,
    /transparentSystemBars:\s*true/,
    'readerUiScrimmedStatusChrome must enable transparentSystemBars = true consistently',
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

  // 3. Strict owner priority: when an app overlay lease is active, reader direct requests
  //    (requestReaderChrome / requestOverlayChrome / requestAppChrome) update baseState
  //    without overriding the active app overlay lease, then restore baseState once released.
  coordinator.requestReaderChrome('reader-paper');
  assert.deepEqual(coordinator.desired(), { owner: 'overlay', style: 'scrim-2' });
  coordinator.requestOverlayChrome('reader-control-scrim');
  assert.deepEqual(coordinator.desired(), { owner: 'overlay', style: 'scrim-2' });

  // Releasing lease2 while baseState is reader overlay restores reader-control-scrim.
  lease2.release();
  lease2.release();
  assert.equal(coordinator.overlayStackSize(), 0);
  assert.deepEqual(coordinator.desired(), { owner: 'overlay', style: 'reader-control-scrim' });

  // Acquire another app overlay while reader is active, then issue requestAppChrome (reader exit) before release.
  const lease3 = coordinator.acquireAppOverlayChrome('sheet:3', 'scrim-3', { owner: 'sheet' });
  assert.deepEqual(coordinator.desired(), { owner: 'overlay', style: 'scrim-3' });
  coordinator.requestAppChrome();
  assert.deepEqual(coordinator.desired(), { owner: 'overlay', style: 'scrim-3' });
  lease3.release();
  assert.deepEqual(coordinator.desired(), { owner: 'app', style: 'app-default' });

  // 4. Dynamic invalidation & exception safety:
  //    - accepts throwing on acquire returns an inert lease and does not throw
  const throwingLease = coordinator.acquireAppOverlayChrome('bad-acquire', 'scrim-bad', {
    accepts: () => {
      throw new Error('detached component');
    },
  });
  assert.equal(throwingLease.claimed, false);
  assert.equal(coordinator.overlayStackSize(), 0);

  //    - dynamically invalidated or throwing accepts is pruned automatically
  let alive = true;
  let shouldThrow = false;
  const baseLease = coordinator.acquireAppOverlayChrome('base-modal', 'scrim-base', { owner: 'base' });
  coordinator.acquireAppOverlayChrome('dynamic-modal', 'scrim-dynamic', {
    owner: 'dynamic',
    accepts: () => {
      if (shouldThrow) throw new Error('gone');
      return alive;
    },
  });
  assert.equal(coordinator.desired().style, 'scrim-dynamic');
  alive = false;
  assert.equal(coordinator.pruneStaleLeases(), true);
  assert.equal(coordinator.desired().style, 'scrim-base');

  // Re-add another entry whose accepts later throws; pruneStaleLeases catches and evicts safely.
  let throwOnCheck = false;
  coordinator.acquireAppOverlayChrome('throwing-top', 'scrim-throw', {
    accepts: () => {
      if (throwOnCheck) throw new Error('unmounted');
      return true;
    },
  });
  throwOnCheck = true;
  assert.equal(coordinator.pruneStaleLeases(), true);
  assert.equal(coordinator.desired().style, 'scrim-base');
  baseLease.release();
  assert.deepEqual(coordinator.desired(), { owner: 'app', style: 'app-default' });

  // 5. detach() immediately resets desired() & stack and invalidates pre-detach lease handles.
  const oldEpochLease = coordinator.acquireAppOverlayChrome('modal-epoch', 'scrim-old', { owner: 'old-win' });
  coordinator.detach();
  assert.equal(coordinator.overlayStackSize(), 0);
  assert.deepEqual(coordinator.desired(), { owner: 'app', style: 'app-default' });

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

test('setReaderChromeAllowed(false) rejects late reader/overlay chrome and reverts baseState to app', () => {
  const coordinator = new ReaderWindowChromeCoordinator('app-night');
  coordinator.requestReaderChrome('reader-night');
  assert.deepEqual(coordinator.desired(), { owner: 'reader', style: 'reader-night' });

  coordinator.setReaderChromeAllowed(false);
  assert.deepEqual(coordinator.desired(), { owner: 'app', style: 'app-night' });

  // Late requests from an unmounting transition scene must be ignored.
  coordinator.requestReaderChrome('reader-night-late');
  coordinator.requestOverlayChrome('reader-overlay-late');
  assert.deepEqual(coordinator.desired(), { owner: 'app', style: 'app-night' });

  // Subsequent App theme changes apply immediately because baseState stays 'app'.
  coordinator.updateAppChromeStyle('app-day');
  assert.deepEqual(coordinator.desired(), { owner: 'app', style: 'app-day' });

  coordinator.setReaderChromeAllowed(true);
  coordinator.requestReaderChrome('reader-reenter');
  assert.deepEqual(coordinator.desired(), { owner: 'reader', style: 'reader-reenter' });
});

test('readerUiScrimmedStatusChrome keeps un-scrimmed foreground ink across day and night modal scrims', async () => {
  const arkUiColorMetricsStub = `
    function parseArgb(hex) {
      const clean = String(hex).replace('#', '');
      const full = clean.length === 6 ? 'FF' + clean : clean;
      return {
        a: parseInt(full.slice(0, 2), 16),
        r: parseInt(full.slice(2, 4), 16),
        g: parseInt(full.slice(4, 6), 16),
        b: parseInt(full.slice(6, 8), 16),
      };
    }
    class ColorValue {
      constructor(argb) { this.red = argb.r; this.green = argb.g; this.blue = argb.b; this.alpha = argb.a; }
      blendColor(overlay) {
        const a = overlay.alpha / 255;
        return new ColorValue({
          a: 255,
          r: Math.round(this.red * (1 - a) + overlay.red * a),
          g: Math.round(this.green * (1 - a) + overlay.green * a),
          b: Math.round(this.blue * (1 - a) + overlay.blue * a),
        });
      }
    }
    export const ColorMetrics = { resourceColor(color) { return new ColorValue(parseArgb(color)); } };
  `;
  const hooks = registerStrictHarmonyHooks({
    loadEts: true,
    specifiers: { '@kit.ArkUI': arkUiColorMetricsStub },
  });
  try {
    const { readerUiScrimmedStatusChrome } = await import(
      '../../entry/src/main/ets/ui/surfaces/ReaderOverlayChromeHelper.ets'
    );
    const night = readerUiScrimmedStatusChrome('night', '#94000000');
    assert.equal(night.tone, 'light');
    assert.equal(night.transparentSystemBars, true);
    assert.equal(night.contentColor, '#FFECE8E0');
    assert.equal(night.navigationContentColor, '#FFECE8E0');
    assert.equal(night.underlayColor, '#FF060707');

    const day = readerUiScrimmedStatusChrome('day', '#61151715');
    assert.equal(day.tone, 'dark');
    assert.equal(day.transparentSystemBars, true);
    assert.equal(day.contentColor, '#FF1D1B18');
    assert.equal(day.navigationContentColor, '#FF1D1B18');
    assert.notEqual(day.underlayColor, '#FFECE5D8');
  } finally {
    hooks.deregister();
  }
});
