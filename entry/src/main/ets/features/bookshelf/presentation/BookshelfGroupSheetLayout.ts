import {
  ReaderRectVp,
  readerInteractiveSafeInsets,
  type ReaderWindowMetricsSnapshot,
} from '../../../ui/foundation/ReaderWindowMetrics';
import { readerKeyboardViewport } from '../../../ui/layout/ReaderKeyboardGeometry';
import { readerBottomSheetViewport } from '../../../ui/layout/ReaderOverlayGeometry';

export interface BookshelfGroupSheetLayoutInput {
  readonly viewportHeight: number;
  readonly keyboardActive: boolean;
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

/** Evaluates keyboard occlusion against the un-shrunk window host before
 * applying the docked bottom-sheet viewport so known keyboard geometry is
 * never double-deducted into occluded=false. */
export function isBookshelfGroupKeyboardActive(metrics: ReaderWindowMetricsSnapshot): boolean {
  const windowWidth = Number.isFinite(metrics.windowRect.width) && metrics.windowRect.width > 0
    ? metrics.windowRect.width : 0;
  const windowHeight = Number.isFinite(metrics.windowRect.height) && metrics.windowRect.height > 0
    ? metrics.windowRect.height : 0;
  const safe = readerInteractiveSafeInsets(metrics);
  const left = Math.max(0, Math.min(windowWidth, Number.isFinite(safe.left) ? safe.left : 0));
  const right = Math.max(left, Math.min(windowWidth, windowWidth - (Number.isFinite(safe.right) ? safe.right : 0)));
  const fullHost = new ReaderRectVp(left, 0, Math.max(0, right - left), windowHeight);
  const keyboard = readerKeyboardViewport(metrics, fullHost);
  return keyboard.occluded || (!keyboard.known && metrics.keyboardInsets.bottom > 0);
}

export function resolveBookshelfGroupSheetChrome(
  metrics: ReaderWindowMetricsSnapshot,
  editingForm: boolean,
  bottomPadding: number,
  headerReserve: number,
  footerReserve: number,
): BookshelfGroupSheetLayout {
  const viewport = readerBottomSheetViewport(metrics);
  return resolveBookshelfGroupSheetLayout({
    viewportHeight: viewport.viewport.height,
    keyboardActive: isBookshelfGroupKeyboardActive(metrics),
    editingForm,
    bottomPadding,
    headerReserve,
    footerReserve,
  });
}
