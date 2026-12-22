import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  READER_TTS_CONFIG_CARD_BODY_BUDGET,
  resolveReaderTtsConfigCardLayout,
  type ReaderTtsConfigCardLayout,
  type ReaderTtsConfigCardPhase,
} from '../../entry/src/main/ets/features/reading/presentation/ReaderTtsCardLayout.ts';

const PHASES: readonly ReaderTtsConfigCardPhase[] = ['choices', 'manage'];
const VIEWPORTS = [
  { name: 'portrait-390x800', width: 390, height: 800 },
  { name: 'landscape-590x400', width: 590, height: 400 },
] as const;
const SCALES = [1, 1.6, 2] as const;

function layoutFor(
  viewportWidth: number,
  viewportHeight: number,
  fontScale: number,
  phase: ReaderTtsConfigCardPhase,
  recoveryVisible: boolean = false,
  messageVisible: boolean = false,
): ReaderTtsConfigCardLayout {
  return resolveReaderTtsConfigCardLayout({
    viewportWidth,
    viewportHeight,
    fontScale,
    phase,
    recoveryVisible,
    messageVisible,
  });
}

test('normal TTS config card reserves no notice or action dead slots and stays compact on portrait', () => {
  for (const scale of SCALES) {
    for (const phase of PHASES) {
      const layout = layoutFor(390, 800, scale, phase);
      const label = `scale=${scale} phase=${phase}`;
      assert.equal(layout.recoverySlotHeight, 0, `${label} recovery slot`);
      assert.equal(layout.messageSlotHeight, 0, `${label} message slot`);
      assert.ok(layout.recoverySlotHeight + layout.messageSlotHeight < 100, `${label} dead zone`);
      assert.equal(layout.chromeHeight, 2 * layout.padding + layout.headerHeight + layout.gap, `${label} chrome`);
      assert.equal(layout.height, layout.chromeHeight + layout.listMaxHeight, `${label} height budget`);
      assert.ok(layout.listMaxHeight <= READER_TTS_CONFIG_CARD_BODY_BUDGET, `${label} body cap`);
      assert.ok(layout.height <= 800, `${label} viewport bound`);
    }
  }
  const portrait = layoutFor(390, 800, 1, 'choices');
  assert.ok(portrait.height < 520, `normal portrait card must not stretch to the old 677vp frame (got ${portrait.height})`);
  assert.equal(portrait.height, 499);
});

test('notice and message regions only grow the card when they have content, across choices and manage', () => {
  for (const scale of SCALES) {
    for (const phase of PHASES) {
      const base = layoutFor(390, 800, scale, phase);
      const message = layoutFor(390, 800, scale, phase, false, true);
      const recovery = layoutFor(390, 800, scale, phase, true, false);
      const both = layoutFor(390, 800, scale, phase, true, true);
      const label = `scale=${scale} phase=${phase}`;
      assert.equal(message.messageSlotHeight, Math.ceil(48 * scale), `${label} message slot`);
      assert.equal(recovery.recoverySlotHeight, Math.ceil(56 * scale), `${label} recovery slot`);
      assert.ok(message.height > base.height, `${label} message grows card`);
      assert.ok(recovery.height > base.height, `${label} recovery grows card`);
      assert.equal(both.chromeHeight, base.chromeHeight, `${label} notice rows scroll below fixed chrome`);
      assert.equal(both.listMaxHeight, base.listMaxHeight + message.messageSlotHeight + recovery.recoverySlotHeight +
        2 * base.gap, `${label} visible notices raise the body budget`);
      assert.ok(both.height <= 800, `${label} both fits viewport`);
      const other = layoutFor(390, 800, scale, phase === 'choices' ? 'manage' : 'choices', true, true);
      assert.equal(other.width, both.width, `${label} width stable`);
      assert.equal(other.headerHeight, both.headerHeight, `${label} header stable`);
      assert.equal(other.height, both.height, `${label} height stable across phases`);
    }
  }
});

test('every viewport and font scale keeps layout.height within the viewport', () => {
  for (const viewport of VIEWPORTS) {
    for (const scale of SCALES) {
      for (const phase of PHASES) {
        for (const recoveryVisible of [false, true]) {
          for (const messageVisible of [false, true]) {
            const layout = layoutFor(viewport.width, viewport.height, scale, phase, recoveryVisible, messageVisible);
            const label = `${viewport.name} scale=${scale} phase=${phase} recovery=${recoveryVisible} message=${messageVisible}`;
            assert.ok(layout.height <= viewport.height, `${label} height ${layout.height} > ${viewport.height}`);
            assert.equal(layout.width, Math.min(364, viewport.width - 24), `${label} width`);
            assert.ok(layout.listMaxHeight >= 0, `${label} list max`);
            const notices = (recoveryVisible ? 1 : 0) + (messageVisible ? 1 : 0);
            const budget = READER_TTS_CONFIG_CARD_BODY_BUDGET + layout.recoverySlotHeight +
              layout.messageSlotHeight + notices * layout.gap;
            assert.ok(layout.listMaxHeight <= budget, `${label} list cap`);
            assert.equal(
              layout.chromeHeight,
              2 * layout.padding + layout.headerHeight + layout.gap,
              `${label} chrome budget`,
            );
            if (viewport.height >= layout.chromeHeight) {
              assert.equal(layout.listMaxHeight,
                Math.min(budget, viewport.height - layout.chromeHeight), `${label} list budget`);
              assert.equal(layout.height, layout.chromeHeight + layout.listMaxHeight, `${label} height budget`);
            } else {
              assert.equal(layout.listMaxHeight, 0, `${label} no body when chrome exceeds viewport`);
              assert.equal(layout.height, viewport.height, `${label} height clamped`);
            }
          }
        }
      }
    }
  }
});

test('landscape 590x400 at 2.0x keeps the list scrollable inside the viewport and tiny viewports clamp', () => {
  const landscape = layoutFor(590, 400, 2, 'manage');
  assert.ok(landscape.height <= 400, `landscape height ${landscape.height}`);
  assert.ok(landscape.listMaxHeight > 0, 'landscape list keeps usable height');
  assert.equal(landscape.height, landscape.chromeHeight + landscape.listMaxHeight);

  const withNotices = layoutFor(590, 400, 2, 'manage', true, true);
  assert.ok(withNotices.height <= 400, `landscape notices height ${withNotices.height}`);
  assert.ok(withNotices.listMaxHeight > 0, 'landscape notices keep list scrollable');

  const tiny = layoutFor(300, 200, 1, 'manage', true, true);
  assert.equal(tiny.width, 276);
  assert.equal(tiny.height, 200);
  assert.equal(tiny.listMaxHeight, tiny.height - tiny.chromeHeight);
});

test('FB-10 gives tall recovery and status text the same scroll viewport as TTS choices', () => {
  const narrow = layoutFor(320, 240, 2, 'manage', true, true);
  const spaceBelowHeader = 240 - 2 * narrow.padding - narrow.headerHeight - narrow.gap;
  assert.ok(narrow.recoverySlotHeight + narrow.messageSlotHeight > spaceBelowHeader,
    'the minimum notice budgets alone are taller than the space below the header');
  assert.equal(narrow.listMaxHeight, 240, 'large-font short viewport keeps 120*scale list height for outer dialog scrolling');
  assert.equal(narrow.height, narrow.chromeHeight + narrow.listMaxHeight);
});
