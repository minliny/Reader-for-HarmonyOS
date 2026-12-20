export interface BookshelfGroupSheetLayoutInput {
  readonly viewportHeight: number;
  readonly keyboardActive: boolean;
  readonly fontScale: number;
  readonly editingForm: boolean;
  readonly bottomPadding: number;
  readonly headerReserve: number;
  readonly footerReserve: number;
}

export interface BookshelfGroupSheetLayout {
  readonly pinHeader: boolean;
  readonly pinFooter: boolean;
  readonly listMaxHeight: number;
}

export const BOOKSHELF_GROUP_SHEET_MIN_BODY_HEIGHT = 120;
export const BOOKSHELF_GROUP_SHEET_EDITING_MIN_BODY_HEIGHT = 140;

function nonNegative(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/** Keeps the group sheet header/footer pinned in normal heights, and scrolls
 * footer then header into the body list when a soft keyboard shrinks the lane. */
export function resolveBookshelfGroupSheetLayout(
  input: BookshelfGroupSheetLayoutInput,
): BookshelfGroupSheetLayout {
  const usableHeight = Math.max(0, Math.floor(nonNegative(input.viewportHeight) - nonNegative(input.bottomPadding)));
  const headerReserve = nonNegative(input.headerReserve);
  const footerReserve = nonNegative(input.footerReserve);
  const minBody = input.editingForm
    ? BOOKSHELF_GROUP_SHEET_EDITING_MIN_BODY_HEIGHT
    : BOOKSHELF_GROUP_SHEET_MIN_BODY_HEIGHT;
  const bodyWithBoth = Math.max(0, usableHeight - headerReserve - footerReserve);
  const bodyWithHeaderOnly = Math.max(0, usableHeight - headerReserve);

  if (!input.keyboardActive && bodyWithBoth >= minBody) {
    return {
      pinHeader: true,
      pinFooter: true,
      listMaxHeight: bodyWithBoth,
    };
  }
  if (bodyWithHeaderOnly >= minBody) {
    return {
      pinHeader: true,
      pinFooter: false,
      listMaxHeight: bodyWithHeaderOnly,
    };
  }
  return {
    pinHeader: false,
    pinFooter: false,
    listMaxHeight: usableHeight,
  };
}
