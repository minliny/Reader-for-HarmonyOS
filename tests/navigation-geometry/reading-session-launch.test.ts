import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildReaderSessionLaunchGeometry, sampleReaderSessionLaunch }
  from '../../entry/src/main/ets/features/reading/ui/ReaderSessionLaunchPresentation.ts';
import { READER_SESSION_SOURCE_TRANSFER_DEADLINE_MS, ReaderSessionLaunchController }
  from '../../entry/src/main/ets/features/reading/ui/ReaderSessionLaunchController.ts';

const linear = (progress: number): number => progress;
const curves = { flight: linear, expand: linear, easeOut: linear };

function startSourceTransfer(controller: ReaderSessionLaunchController, now: number, reducedMotion = false) {
  const identity = { lifecycle: 1, bookIdentity: 'local:fixture', moduleVisit: 2, viewportRevision: 1,
    scrollRevision: 3, layoutRevision: 1, paletteRevision: 1, fontRevision: 1, sourceRevision: 3, sourceActorId: 'quick-auto' };
  const geometry = buildReaderSessionLaunchGeometry({
    source: { kind: 'quickAutoPage', actorId: identity.sourceActorId, left: 16, top: 284, width: 268, height: 138,
      revision: identity.sourceRevision, visibleLeft: 0, visibleTop: 0, visibleRight: 268, visibleBottom: 138, cornerRadius: 12 },
    fixedIsland: true, targetLeft: 230, targetTop: 770, topBarExitDistance: 64, dockExitDistance: 380,
  });
  assert.ok(geometry);
  const launch = controller.begin(identity, geometry, now, reducedMotion);
  assert.ok(launch);
  return launch;
}

test('regular launch holds origin paint until a measured proxy is ready and will not paint alongside the origin', () => {
  const controller = new ReaderSessionLaunchController(curves);
  const start = startSourceTransfer(controller, 100);
  assert.equal(start.sourceTransfer, 'preparingProxy');
  assert.equal(controller.mayStartBusiness(start.generation), true);
  assert.equal(controller.acknowledgeBusiness(start.generation, 'playing'), true);
  assert.equal(controller.confirmSourceTransfer(start.generation, 116, false, false), 'waiting');
  assert.equal(controller.confirmSourceTransfer(start.generation, 132, true, false), 'retireSource');
  assert.equal(controller.advance(start.generation, 148)?.sample.timeMs, 0);
  assert.equal(controller.confirmSourceTransfer(start.generation, 148, true, false), 'waiting');
  assert.equal(controller.confirmSourceTransfer(start.generation, 164, false, true), 'waiting');
  assert.equal(controller.confirmSourceTransfer(start.generation, 180, true, true), 'present');
  const admitted = controller.snapshot();
  assert.equal(admitted?.sourceTransfer, 'presenting');
  assert.equal(admitted?.startTimeMs, 100);
  assert.equal(admitted?.businessStatus, 'playing');
  assert.equal(admitted?.sample.timeMs, 0);
  assert.equal(controller.advance(start.generation, 196)?.sample.timeMs, 16);
  assert.equal(controller.cancel('openControl')?.ownership, 'handoffPending');
  assert.equal(controller.confirmHandoffReady(start.generation), true);
});

test('a missing or stale native transfer cannot block playback or resume a cancelled launch', () => {
  const controller = new ReaderSessionLaunchController(curves);
  const old = startSourceTransfer(controller, 200, true);
  assert.equal(old.sample.finished, true);
  assert.equal(controller.confirmSourceTransfer(old.generation, 208, true, false), 'retireSource');
  assert.equal(controller.confirmSourceTransfer(old.generation, 200 + READER_SESSION_SOURCE_TRANSFER_DEADLINE_MS, true, false),
    'fallback');
  assert.equal(controller.mayStartBusiness(old.generation), true);
  controller.dispose();
  const current = startSourceTransfer(controller, 500, true);
  assert.equal(controller.confirmSourceTransfer(old.generation, 504, true, true), 'stale');
  assert.equal(controller.confirmSourceTransfer(current.generation, 516, true, true), 'retireSource');
  assert.equal(controller.confirmSourceTransfer(current.generation, 532, true, true), 'present');
  assert.equal(controller.snapshot()?.sample.finished, true);
  assert.equal(controller.snapshot()?.sample.pauseOpacity, 1);
});

for (const kind of ['quickTts', 'quickAutoPage'] as const) {
  test(`${kind} launch preserves measured island card bounds and uniformly fits its source into the dot`, () => {
    for (const [width, height] of [[268, 138], [356.5, 84], [256, 296], [512, 84]]) {
      const geometry = buildReaderSessionLaunchGeometry({
        source: { kind, actorId: kind, left: 16, top: 284, width, height, revision: 3,
          visibleLeft: 0, visibleTop: 8, visibleRight: width, visibleBottom: height, cornerRadius: undefined },
        fixedIsland: true,
        targetLeft: 230, targetTop: 770, topBarExitDistance: 64, dockExitDistance: 380,
      });
      assert.ok(geometry);
      const first = sampleReaderSessionLaunch(0, geometry, curves);
      assert.deepEqual([first.proxyLeft, first.proxyTop, first.proxyWidth, first.proxyHeight], [16, 284, width, height]);
      assert.equal(first.sourceClipTop, 8);
      assert.equal(first.sourceRadius, 12);
      assert.equal(first.sourceContentBaseOffset, 0);
      assert.equal(first.sourceContentScale, 1);
      const docked = sampleReaderSessionLaunch(220, geometry, { ...curves, expand: () => 0 });
      assert.ok(Math.abs(Math.max(width, height) * docked.sourceContentScale - 24) < 1e-6);
      assert.equal(width / 2 + docked.sourceContentTranslateX, 12);
      assert.equal(height / 2 + docked.sourceContentTranslateY, 12);
      const settled = sampleReaderSessionLaunch(380, geometry, curves);
      assert.deepEqual([settled.proxyLeft, settled.proxyTop, settled.proxyWidth, settled.proxyHeight],
        [230, 770, kind === 'quickTts' ? 94 : 96, 24]);
    }
  });

  test(`${kind} source content fades independently before the shell and capsule content enter`, () => {
    const geometry = buildReaderSessionLaunchGeometry({
      source: { kind, actorId: kind, left: 16, top: 284, width: 268, height: 138, revision: 3,
        visibleLeft: 0, visibleTop: 0, visibleRight: 268, visibleBottom: 138, cornerRadius: 12 },
      fixedIsland: true,
      targetLeft: 230, targetTop: 770, topBarExitDistance: 64, dockExitDistance: 380,
    });
    assert.ok(geometry);
    let previous = sampleReaderSessionLaunch(0, geometry, curves);
    assert.equal(previous.sharpOpacity, 1);
    assert.ok(sampleReaderSessionLaunch(128, geometry, curves).sharpOpacity < 1);
    assert.equal(sampleReaderSessionLaunch(159, geometry, curves).sourceSurfaceOpacity, 1);
    for (let ms = 1; ms <= 380; ms++) {
      const sample = sampleReaderSessionLaunch(ms, geometry, curves);
      assert.ok(sample.sharpOpacity <= previous.sharpOpacity);
      assert.ok(sample.sourceSurfaceOpacity <= previous.sourceSurfaceOpacity);
      assert.ok(sample.canonicalSurfaceOpacity >= previous.canonicalSurfaceOpacity);
      assert.ok(sample.leadingOpacity >= previous.leadingOpacity);
      assert.ok(sample.pauseOpacity >= previous.pauseOpacity);
      if (sample.sharpOpacity > 0) {
        assert.equal(sample.canonicalSurfaceOpacity, 0);
        assert.equal(sample.leadingOpacity, 0);
        assert.equal(sample.pauseOpacity, 0);
      }
      if (sample.sourceSurfaceOpacity > 0) {
        assert.equal(sample.leadingOpacity, 0);
        assert.equal(sample.pauseOpacity, 0);
      }
      previous = sample;
    }
    const reduced = sampleReaderSessionLaunch(0, geometry, curves, true);
    assert.equal(reduced.sharpOpacity, 0);
    assert.equal(reduced.canonicalSurfaceOpacity, 1);
    assert.equal(reduced.pauseOpacity, 1);
  });
}
