import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BOOKSHELF_IMPORT_BODY_GAP,
  BOOKSHELF_IMPORT_PENDING_IMPORT_LABEL,
  BOOKSHELF_IMPORT_PENDING_PICKER_LABEL,
  BOOKSHELF_IMPORT_RESULT_GAP,
  bookshelfImportDialogPendingActionLabel,
  resolveBookshelfImportDialogLayout,
  resolveBookshelfImportVisibleMessage,
  type BookshelfImportDialogFrame,
  type BookshelfImportDialogLayout,
  type BookshelfImportDialogPhase,
} from '../../entry/src/main/ets/features/bookshelf/presentation/BookshelfImportDialogLayout.ts';

const FRAME: BookshelfImportDialogFrame = {
  padding: 19, headerLineHeight: 26, headerGap: 14, bodyActionsGap: 16, actionHeight: 44, border: 1,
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
      const rowHeight = Math.ceil(44 + 20 * (scale - 1));
      assert.equal(layout.actionsSlotHeight, scale >= 1.6 ? 2 * rowHeight + 16 : rowHeight);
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
        const actionSpace = viewport.height - 2 * FRAME.padding - FRAME.headerGap - layout.headerSlotHeight -
          FRAME.bodyActionsGap - layout.actionsSlotHeight - 2 * FRAME.border;
        assert.equal(layout.bodySlotHeight, Math.min(layout.phaseSlotHeight, actionSpace), `${label} available body`);
        assert.equal(layout.bodyScrollable, layout.bodyViewportHeight < layout.phaseSlotHeight, `${label} body scroll`);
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
            const stackedRows = phase !== 'fileSelection' && scale >= 1.6 ? Math.ceil(44 + 20 * (scale - 1)) + 16 : 0;
            assert.equal(layout.bodyViewportHeight, layout.bodySlotHeight + stackedRows, `${label} body uses reclaimed action space`);
            assert.equal(layout.bodyScrollable, naturalBody > layout.bodyViewportHeight, `${label} scroll flag`);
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
  const selection = layoutFor('fileSelection', 2, 400);
  assert.equal(selection.actionsSlotHeight, 144,
    'two 64vp action rows and their 16vp gap both consume the card height');
  assert.ok(selection.bodySlotHeight <= 136, 'body leaves space for the full native action stack');
  assert.equal(selection.bodyScrollable, true);

  const normal = layoutFor('result', 2, 400);
  assert.ok(normal.outerHeight <= 400, `normal outer ${normal.outerHeight}`);
  assert.equal(normal.bodyScrollable, normal.phaseSlotHeight > normal.bodyViewportHeight);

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

test('the large-text import budget fits both native heading lines and the visible action stack', () => {
  const height = 376;
  const selection = layoutFor('fileSelection', 2, height);
  const nativeHeading = 2 * 26 * 2;
  assert.equal(selection.headerSlotHeight, nativeHeading);
  assert.equal(2 * FRAME.padding + FRAME.headerGap + nativeHeading + selection.bodyViewportHeight +
    FRAME.bodyActionsGap + selection.actionsSlotHeight + 2 * FRAME.border, height);
  assert.equal(selection.bodyScrollable, true);
});

test('import dialog suppresses shelf blockMessage outside fileSelection while keeping explicit failureMessage', () => {
  const block = '上次书架操作仍在处理，请稍候。';
  const fail = '导入文件失败，请重试。';
  assert.equal(resolveBookshelfImportVisibleMessage('fileSelection', '', block), block);
  assert.equal(resolveBookshelfImportVisibleMessage('pickerOpening', '', block), '');
  assert.equal(resolveBookshelfImportVisibleMessage('importing', '', block), '');
  assert.equal(resolveBookshelfImportVisibleMessage('result', '', block), '');
  for (const phase of PHASES) {
    assert.equal(resolveBookshelfImportVisibleMessage(phase, fail, block), fail);
    assert.equal(resolveBookshelfImportVisibleMessage(phase, '', ''), '');
  }
});

test('R5-FB10: fileSelection slot reserves wrapped subtitle, two badge rows, and vertical borders at 1.4x-2.0x', () => {
  // Concrete budgets derived from BookshelfDialogs.ets:
  // padding(18)*2=36, dropzone border 2*2=4, icon=44, gaps=8+2+8=18,
  // title=ceil(19.5*s), subtitle=ceil(16.5*s)*lines,
  // badges=rows*(ceil(15*s)+6+2)+(rows-1)*6 (TOK_BORDER_W top+bottom per badge row).
  assert.ok(layoutFor('fileSelection', 1, 800).phaseSlotHeight >= 200);
  assert.ok(layoutFor('fileSelection', 1.4, 800).phaseSlotHeight >= 242);
  assert.ok(layoutFor('fileSelection', 1.6, 800).phaseSlotHeight >= 258);
  assert.ok(layoutFor('fileSelection', 2, 800).phaseSlotHeight >= 289);
});

for (const height of [340, 320, 318, 300]) {
  test(`2.0x import at ${height}vp lets the host scroll the full dialog`, () => {
    for (const phase of PHASES) {
      const layout = layoutFor(phase, 2, height, { messageVisible: true, recoveryVisible: true });
      const naturalBody = layout.phaseSlotHeight + layout.messageSlotHeight + layout.recoverySlotHeight +
        2 * BOOKSHELF_IMPORT_BODY_GAP;
      assert.ok(layout.outerHeight > height, `${phase} must offer scroll travel in the host`);
      assert.equal(layout.bodyViewportHeight, naturalBody, `${phase} must keep its content in the host scroll flow`);
      assert.equal(layout.bodyScrollable, false, `${phase} must leave the scroll to the host`);
      assert.equal(layout.scrollWholeDialog, true);
    }
  });
}
