import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BOOKSHELF_IMPORT_BODY_GAP,
  BOOKSHELF_IMPORT_HEADER_SLOT_HEIGHT,
  BOOKSHELF_IMPORT_RESULT_GAP,
  bookshelfImportDialogActionSlotHeight,
  resolveBookshelfImportDialogLayout,
  resolveBookshelfImportDialogPhaseLayout,
  type BookshelfImportDialogFrame,
  type BookshelfImportDialogPhase,
} from '../../entry/src/main/ets/features/bookshelf/presentation/BookshelfImportDialogLayout.ts';

const FRAME: BookshelfImportDialogFrame = {
  padding: 19, headerGap: 14, bodyActionsGap: 16, actionHeight: 44, border: 1,
};
const PHASES: readonly BookshelfImportDialogPhase[] = ['fileSelection', 'pickerOpening', 'importing', 'result'];

test('import dialog header and actions slots stay reserved and equal across all phases', () => {
  for (const scale of [1, 1.25, 1.5, 2]) {
    const expectedActions = bookshelfImportDialogActionSlotHeight(FRAME.actionHeight, scale);
    for (const phase of PHASES) {
      for (const itemCount of [0, 1, 50]) {
        for (const messageVisible of [false, true]) {
          for (const recoveryVisible of [false, true]) {
            const layout = resolveBookshelfImportDialogLayout({
              phase, fontScale: scale, itemCount, messageVisible, recoveryVisible, frame: FRAME,
            });
            const label = `scale=${scale} phase=${phase} items=${itemCount} message=${messageVisible} recovery=${recoveryVisible}`;
            assert.equal(layout.headerSlotHeight, BOOKSHELF_IMPORT_HEADER_SLOT_HEIGHT, `${label} header`);
            assert.equal(layout.actionsSlotHeight, expectedActions, `${label} actions`);
            assert.ok(layout.actionsSlotHeight >= FRAME.actionHeight, `${label} action floor`);
            assert.equal(layout.closeSlotReserved, true, `${label} close slot`);
            assert.equal(layout.actionsReserved, true, `${label} actions slot`);
            assert.equal(layout.phase, phase);
          }
        }
      }
    }
  }
});

test('import dialog outer frame and body budget stay invariant across phases, items, and status states', () => {
  for (const scale of [1, 1.25, 1.5, 2]) {
    const baseline = resolveBookshelfImportDialogLayout({
      phase: 'fileSelection', fontScale: scale, itemCount: 0,
      messageVisible: false, recoveryVisible: false, frame: FRAME,
    });
    for (const phase of PHASES) {
      for (const itemCount of [0, 1, 50]) {
        for (const messageVisible of [false, true]) {
          for (const recoveryVisible of [false, true]) {
            const layout = resolveBookshelfImportDialogLayout({
              phase, fontScale: scale, itemCount, messageVisible, recoveryVisible, frame: FRAME,
            });
            const label = `scale=${scale} phase=${phase} items=${itemCount} message=${messageVisible} recovery=${recoveryVisible}`;
            assert.equal(layout.phaseSlotHeight, baseline.phaseSlotHeight, `${label} phaseSlotHeight`);
            assert.equal(layout.resultSummaryHeight, baseline.resultSummaryHeight, `${label} summaryHeight`);
            assert.equal(layout.messageSlotHeight, baseline.messageSlotHeight, `${label} messageSlotHeight`);
            assert.equal(layout.recoverySlotHeight, baseline.recoverySlotHeight, `${label} recoverySlotHeight`);
            assert.equal(layout.bodySlotHeight, baseline.bodySlotHeight, `${label} bodySlotHeight`);
            assert.equal(layout.listMaxHeight, baseline.listMaxHeight, `${label} listMaxHeight`);
            assert.equal(layout.outerHeight, baseline.outerHeight, `${label} outerHeight`);
            assert.equal(layout.bodyGap, BOOKSHELF_IMPORT_BODY_GAP);
            assert.ok(layout.messageSlotHeight >= 48, `${label} message floor`);
            assert.ok(layout.recoverySlotHeight >= 56, `${label} recovery floor`);
            assert.equal(
              layout.bodySlotHeight,
              layout.phaseSlotHeight + layout.messageSlotHeight + layout.recoverySlotHeight + 2 * BOOKSHELF_IMPORT_BODY_GAP,
              `${label} body budget`,
            );
            assert.equal(
              layout.outerHeight,
              2 * FRAME.padding + FRAME.headerGap + layout.headerSlotHeight + layout.bodySlotHeight +
                FRAME.bodyActionsGap + layout.actionsSlotHeight + 2 * FRAME.border,
              `${label} outer height budget`,
            );
            assert.ok(layout.listMaxHeight >= 0, `${label} list max`);
            assert.ok(
              layout.resultSummaryHeight + BOOKSHELF_IMPORT_RESULT_GAP + layout.listMaxHeight <= layout.phaseSlotHeight,
              `${label} list fits phase slot`,
            );
          }
        }
      }
    }
  }
});

test('import dialog phase wrapper matches the base resolver and preserves the action slot budget', () => {
  for (const scale of [1, 1.5, 2]) {
    for (const phase of PHASES) {
      const input = {
        phase, fontScale: scale, itemCount: 3, messageVisible: true, recoveryVisible: true, frame: FRAME,
      };
      const base = resolveBookshelfImportDialogLayout(input);
      const wrapped = resolveBookshelfImportDialogPhaseLayout(input);
      assert.deepEqual(wrapped, base, `phase wrapper scale=${scale} phase=${phase}`);
      const reference = resolveBookshelfImportDialogLayout({
        phase: 'fileSelection', fontScale: scale, itemCount: 0, messageVisible: true, recoveryVisible: true, frame: FRAME,
      });
      assert.equal(wrapped.outerHeight, reference.outerHeight, `phase wrapper outer height scale=${scale} phase=${phase}`);
      assert.equal(wrapped.bodySlotHeight, reference.bodySlotHeight, `phase wrapper body slot scale=${scale} phase=${phase}`);
      assert.equal(wrapped.headerSlotHeight, reference.headerSlotHeight, `phase wrapper header slot scale=${scale} phase=${phase}`);
      assert.equal(wrapped.actionsSlotHeight, reference.actionsSlotHeight, `phase wrapper actions slot scale=${scale} phase=${phase}`);
    }
  }
  const scaled = resolveBookshelfImportDialogLayout({
    phase: 'result', fontScale: 1.5, itemCount: 10, messageVisible: false, recoveryVisible: false, frame: FRAME,
  });
  assert.equal(scaled.actionsSlotHeight, Math.ceil(44 + 20 * 0.5));
  assert.equal(scaled.listMaxHeight, scaled.phaseSlotHeight - scaled.resultSummaryHeight - BOOKSHELF_IMPORT_RESULT_GAP);
  assert.ok(scaled.listMaxHeight >= 132);
});
