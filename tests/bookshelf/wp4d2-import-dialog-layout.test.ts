import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BOOKSHELF_IMPORT_BODY_GAP,
  BOOKSHELF_IMPORT_PENDING_IMPORT_LABEL,
  BOOKSHELF_IMPORT_PENDING_PICKER_LABEL,
  BOOKSHELF_IMPORT_RESULT_GAP,
  bookshelfImportDialogActionSlotHeight,
  bookshelfImportDialogPendingActionLabel,
  resolveBookshelfImportDialogLayout,
  type BookshelfImportDialogFrame,
  type BookshelfImportDialogLayout,
  type BookshelfImportDialogPhase,
} from '../../entry/src/main/ets/features/bookshelf/presentation/BookshelfImportDialogLayout.ts';

const FRAME: BookshelfImportDialogFrame = {
  padding: 19, headerGap: 14, bodyActionsGap: 16, actionHeight: 44, border: 1,
};
const PHASES: readonly BookshelfImportDialogPhase[] = ['fileSelection', 'pickerOpening', 'importing', 'result'];
const VIEWPORTS = [
  { name: 'portrait-390x800', width: 390, height: 800 },
  { name: 'landscape-590x400', width: 590, height: 400 },
] as const;
const SCALES = [1, 1.6, 2] as const;

function layoutFor(
  phase: BookshelfImportDialogPhase,
  fontScale: number,
  viewportHeight: number,
  overrides: { itemCount?: number; messageVisible?: boolean; recoveryVisible?: boolean } = {},
): BookshelfImportDialogLayout {
  return resolveBookshelfImportDialogLayout({
    phase,
    fontScale,
    viewportHeight,
    itemCount: overrides.itemCount ?? 3,
    messageVisible: overrides.messageVisible ?? false,
    recoveryVisible: overrides.recoveryVisible ?? false,
    frame: FRAME,
  });
}

test('import dialog transitional phases expose non-empty disabled action labels and keep the action slot', () => {
  for (const phase of ['pickerOpening', 'importing'] as const) {
    const label = bookshelfImportDialogPendingActionLabel(phase);
    assert.equal(label.trim().length > 0, true, `${phase} pending action label must not be empty`);
    assert.equal(label, phase === 'pickerOpening' ? BOOKSHELF_IMPORT_PENDING_PICKER_LABEL : BOOKSHELF_IMPORT_PENDING_IMPORT_LABEL);
    for (const scale of SCALES) {
      const layout = layoutFor(phase, scale, 800);
      assert.equal(layout.actionsSlotHeight, bookshelfImportDialogActionSlotHeight(FRAME.actionHeight, scale));
      assert.ok(layout.actionsSlotHeight >= FRAME.actionHeight);
      assert.equal(layout.actionsReserved, true);
      assert.equal(layout.closeSlotReserved, true);
    }
  }
  assert.equal(bookshelfImportDialogPendingActionLabel('fileSelection'), '');
  assert.equal(bookshelfImportDialogPendingActionLabel('result'), '');
});

test('all four phases share one fixed phase slot, header slot and actions slot', () => {
  for (const scale of SCALES) {
    const baseline = layoutFor('fileSelection', scale, 800);
    assert.ok(baseline.headerSlotHeight >= 44);
    for (const phase of PHASES) {
      for (const itemCount of [0, 1, 50]) {
        const layout = layoutFor(phase, scale, 800, { itemCount });
        const label = `scale=${scale} phase=${phase} items=${itemCount}`;
        assert.equal(layout.phaseSlotHeight, baseline.phaseSlotHeight, `${label} phase slot`);
        assert.equal(layout.headerSlotHeight, baseline.headerSlotHeight, `${label} header slot`);
        assert.equal(layout.actionsSlotHeight, baseline.actionsSlotHeight, `${label} actions slot`);
        assert.equal(layout.resultSummaryHeight, baseline.resultSummaryHeight, `${label} summary`);
        assert.equal(layout.listMaxHeight, baseline.listMaxHeight, `${label} list max`);
        assert.equal(layout.listMaxHeight, layout.phaseSlotHeight - layout.resultSummaryHeight - BOOKSHELF_IMPORT_RESULT_GAP);
        assert.ok(layout.listMaxHeight >= 132, `${label} list floor`);
      }
    }
  }
});

test('normal state reserves no message or recovery dead zone across portrait and landscape viewports', () => {
  for (const viewport of VIEWPORTS) {
    for (const scale of SCALES) {
      for (const phase of PHASES) {
        const layout = layoutFor(phase, scale, viewport.height);
        const label = `${viewport.name} scale=${scale} phase=${phase}`;
        assert.equal(layout.messageSlotHeight, 0, `${label} message slot`);
        assert.equal(layout.recoverySlotHeight, 0, `${label} recovery slot`);
        assert.ok(layout.messageSlotHeight + layout.recoverySlotHeight < 100, `${label} dead zone`);
        assert.equal(layout.bodySlotHeight, layout.phaseSlotHeight, `${label} body equals phase slot`);
        assert.equal(layout.bodyScrollable, false, `${label} body scroll`);
        assert.ok(layout.outerHeight <= viewport.height, `${label} outer height ${layout.outerHeight} > ${viewport.height}`);
        assert.equal(
          layout.outerHeight,
          2 * FRAME.padding + FRAME.headerGap + layout.headerSlotHeight + layout.bodySlotHeight +
            FRAME.bodyActionsGap + layout.actionsSlotHeight + 2 * FRAME.border,
          `${label} outer height budget`,
        );
      }
    }
  }
});

test('message and recovery regions appear only on demand and the clamped body never overflows the viewport', () => {
  for (const viewport of VIEWPORTS) {
    for (const scale of SCALES) {
      for (const phase of PHASES) {
        for (const messageVisible of [false, true]) {
          for (const recoveryVisible of [false, true]) {
            const layout = layoutFor(phase, scale, viewport.height, { messageVisible, recoveryVisible });
            const label = `${viewport.name} scale=${scale} phase=${phase} message=${messageVisible} recovery=${recoveryVisible}`;
            assert.equal(layout.messageSlotHeight, messageVisible ? Math.ceil(48 * scale) : 0, `${label} message slot`);
            assert.equal(layout.recoverySlotHeight, recoveryVisible ? Math.ceil(72 * scale) : 0, `${label} recovery slot`);
            const notices = (messageVisible ? 1 : 0) + (recoveryVisible ? 1 : 0);
            const naturalBody = layout.phaseSlotHeight + layout.messageSlotHeight + layout.recoverySlotHeight +
              notices * BOOKSHELF_IMPORT_BODY_GAP;
            const chrome = 2 * FRAME.padding + FRAME.headerGap + layout.headerSlotHeight +
              FRAME.bodyActionsGap + layout.actionsSlotHeight + 2 * FRAME.border;
            assert.equal(layout.bodySlotHeight, Math.min(naturalBody, Math.max(0, Math.floor(viewport.height - chrome))), `${label} body budget`);
            assert.equal(layout.bodyScrollable, naturalBody > layout.bodySlotHeight, `${label} scroll flag`);
            assert.ok(layout.outerHeight <= viewport.height, `${label} outer height ${layout.outerHeight} > ${viewport.height}`);
            assert.ok(layout.outerHeight <= viewport.height, `${label} outer height floor`);
            assert.ok(layout.listMaxHeight >= 132, `${label} list floor`);
          }
        }
      }
    }
  }
});

test('landscape 590x400 at 2.0x clamps the body and scrolls instead of overflowing', () => {
  const normal = layoutFor('result', 2, 400);
  assert.ok(normal.outerHeight <= 400, `normal outer ${normal.outerHeight}`);
  assert.equal(normal.bodyScrollable, false);

  const both = layoutFor('result', 2, 400, { messageVisible: true, recoveryVisible: true });
  assert.equal(both.outerHeight, 400);
  assert.equal(both.bodyScrollable, true);
  assert.ok(both.bodySlotHeight < both.phaseSlotHeight + both.messageSlotHeight + both.recoverySlotHeight);
  assert.ok(both.listMaxHeight >= 132);

  const hostViewport = layoutFor('fileSelection', 2, 376);
  assert.ok(hostViewport.outerHeight <= 376, `host outer ${hostViewport.outerHeight}`);
  assert.equal(hostViewport.bodyScrollable, true);
  assert.equal(hostViewport.phaseSlotHeight, layoutFor('fileSelection', 2, 400).phaseSlotHeight);
});
