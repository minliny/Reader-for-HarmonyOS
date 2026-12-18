import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  resolveReaderTtsConfigCardLayout,
  resolveReaderTtsConfigCardPhaseLayout,
  type ReaderTtsConfigCardPhase,
} from '../../entry/src/main/ets/features/reading/presentation/ReaderTtsCardLayout.ts';

const PHASES: readonly ReaderTtsConfigCardPhase[] = ['choices', 'manage', 'delete'];

test('TTS config card geometry is identical across choices, manage, and delete phases', () => {
  for (const viewport of [{ width: 390, height: 800 }, { width: 320, height: 560 }]) {
    for (const scale of [1, 1.25, 1.5, 2]) {
      const baseline = resolveReaderTtsConfigCardLayout({
        viewportWidth: viewport.width, viewportHeight: viewport.height, fontScale: scale,
        phase: 'choices', recoveryVisible: false, messageVisible: false,
      });
      for (const phase of PHASES) {
        const layout = resolveReaderTtsConfigCardLayout({
          viewportWidth: viewport.width, viewportHeight: viewport.height, fontScale: scale,
          phase, recoveryVisible: false, messageVisible: false,
        });
        const label = `viewport=${viewport.width}x${viewport.height} scale=${scale} phase=${phase}`;
        assert.equal(layout.width, baseline.width, `${label} width`);
        assert.equal(layout.height, baseline.height, `${label} height`);
        assert.equal(layout.headerHeight, baseline.headerHeight, `${label} headerHeight`);
        assert.equal(layout.recoverySlotHeight, baseline.recoverySlotHeight, `${label} recoverySlotHeight`);
        assert.equal(layout.messageSlotHeight, baseline.messageSlotHeight, `${label} messageSlotHeight`);
        assert.equal(layout.bodyHeight, baseline.bodyHeight, `${label} bodyHeight`);
        assert.equal(layout.listMaxHeight, baseline.listMaxHeight, `${label} listMaxHeight`);
        assert.equal(layout.actionsHeight, baseline.actionsHeight, `${label} actionsHeight`);
        assert.equal(layout.headerSlotReserved, true, `${label} header slot reserved`);
        assert.equal(layout.actionsSlotReserved, true, `${label} actions slot reserved`);
      }
    }
  }
});

test('notice and message states keep the same reserved slots and card height', () => {
  for (const scale of [1, 1.5, 2]) {
    for (const phase of PHASES) {
      const baseline = resolveReaderTtsConfigCardLayout({
        viewportWidth: 390, viewportHeight: 800, fontScale: scale,
        phase: 'choices', recoveryVisible: false, messageVisible: false,
      });
      for (const recoveryVisible of [false, true]) {
        for (const messageVisible of [false, true]) {
          const layout = resolveReaderTtsConfigCardLayout({
            viewportWidth: 390, viewportHeight: 800, fontScale: scale,
            phase, recoveryVisible, messageVisible,
          });
          const label = `scale=${scale} phase=${phase} recovery=${recoveryVisible} message=${messageVisible}`;
          assert.equal(layout.height, baseline.height, `${label} height`);
          assert.equal(layout.bodyHeight, baseline.bodyHeight, `${label} bodyHeight`);
          assert.equal(layout.listMaxHeight, baseline.listMaxHeight, `${label} listMaxHeight`);
          assert.equal(layout.recoverySlotHeight, baseline.recoverySlotHeight, `${label} recoverySlotHeight`);
          assert.equal(layout.messageSlotHeight, baseline.messageSlotHeight, `${label} messageSlotHeight`);
          assert.ok(layout.recoverySlotHeight >= 56, `${label} recovery slot floor`);
          assert.ok(layout.messageSlotHeight >= 48, `${label} message slot floor`);
          assert.equal(
            layout.height,
            2 * layout.padding + layout.headerHeight + layout.recoverySlotHeight + layout.messageSlotHeight +
              layout.bodyHeight + layout.actionsHeight + 4 * layout.gap,
            `${label} height budget`,
          );
          assert.ok(layout.bodyHeight >= 44, `${label} body floor`);
        }
      }
    }
  }
});

test('TTS phase wrapper matches the base resolver and clamps tiny viewports to the minimum body budget', () => {
  for (const scale of [1, 1.5, 2]) {
    for (const phase of PHASES) {
      const input = {
        viewportWidth: 390, viewportHeight: 800, fontScale: scale,
        phase, recoveryVisible: true, messageVisible: true,
      };
      const base = resolveReaderTtsConfigCardLayout(input);
      const wrapped = resolveReaderTtsConfigCardPhaseLayout(input);
      assert.deepEqual(wrapped, base, `phase wrapper scale=${scale} phase=${phase}`);
      assert.equal(base.width, Math.min(364, 390 - 24));
      assert.equal(base.phase, phase);
    }
  }
  const tiny = resolveReaderTtsConfigCardLayout({
    viewportWidth: 300, viewportHeight: 200, fontScale: 1,
    phase: 'manage', recoveryVisible: true, messageVisible: true,
  });
  assert.equal(tiny.bodyHeight, 44);
  assert.equal(tiny.height, 2 * tiny.padding + tiny.headerHeight + tiny.recoverySlotHeight +
    tiny.messageSlotHeight + tiny.bodyHeight + tiny.actionsHeight + 4 * tiny.gap);
  assert.equal(tiny.width, Math.min(364, 300 - 24));
  assert.equal(tiny.width, 276);
});
