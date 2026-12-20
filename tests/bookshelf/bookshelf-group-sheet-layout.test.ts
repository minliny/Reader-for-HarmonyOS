import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BOOKSHELF_GROUP_SHEET_EDITING_MIN_BODY_HEIGHT,
  BOOKSHELF_GROUP_SHEET_MIN_BODY_HEIGHT,
  resolveBookshelfGroupSheetLayout,
} from '../../entry/src/main/ets/features/bookshelf/presentation/BookshelfGroupSheetLayout.ts';

test('portrait and spacious landscape keep both header and footer pinned', () => {
  const portrait = resolveBookshelfGroupSheetLayout({
    viewportHeight: 844,
    keyboardActive: false,
    fontScale: 1,
    editingForm: true,
    bottomPadding: 20,
    headerReserve: 64,
    footerReserve: 52,
  });
  assert.deepEqual(portrait, { pinHeader: true, pinFooter: true, listMaxHeight: 708 });

  const landscapeNoKeyboard = resolveBookshelfGroupSheetLayout({
    viewportHeight: 400,
    keyboardActive: false,
    fontScale: 1,
    editingForm: false,
    bottomPadding: 16,
    headerReserve: 64,
    footerReserve: 52,
  });
  assert.deepEqual(landscapeNoKeyboard, { pinHeader: true, pinFooter: true, listMaxHeight: 268 });
});

test('keyboard unpins footer first and keeps header when enough body room remains', () => {
  const layout = resolveBookshelfGroupSheetLayout({
    viewportHeight: 240,
    keyboardActive: true,
    fontScale: 1,
    editingForm: true,
    bottomPadding: 0,
    headerReserve: 64,
    footerReserve: 52,
  });
  assert.deepEqual(layout, { pinHeader: true, pinFooter: false, listMaxHeight: 176 });
  assert.ok(layout.listMaxHeight >= BOOKSHELF_GROUP_SHEET_EDITING_MIN_BODY_HEIGHT);
});

test('landscape with soft keyboard scrolls header and footer with list instead of squashing inputs', () => {
  for (const fontScale of [1, 1.6, 2]) {
    const headerReserve = 20 + Math.max(44, Math.ceil(24 * fontScale));
    const buttonHeight = Math.ceil(44 + 20 * (fontScale - 1));
    const footerReserve = 8 + buttonHeight * (fontScale >= 1.6 ? 2 : 1) + (fontScale >= 1.6 ? 14 : 0);
    for (const remainingViewport of [164, 184, 200]) {
      const layout = resolveBookshelfGroupSheetLayout({
        viewportHeight: remainingViewport,
        keyboardActive: true,
        fontScale,
        editingForm: true,
        bottomPadding: 0,
        headerReserve,
        footerReserve,
      });
      assert.equal(layout.pinHeader, false, `scale=${fontScale} vh=${remainingViewport} must unpin header`);
      assert.equal(layout.pinFooter, false, `scale=${fontScale} vh=${remainingViewport} must unpin footer`);
      assert.equal(layout.listMaxHeight, remainingViewport, `scale=${fontScale} vh=${remainingViewport} keeps full lane`);
      assert.ok(layout.listMaxHeight >= BOOKSHELF_GROUP_SHEET_MIN_BODY_HEIGHT);
      assert.ok(layout.listMaxHeight >= 140);
    }
  }
});
