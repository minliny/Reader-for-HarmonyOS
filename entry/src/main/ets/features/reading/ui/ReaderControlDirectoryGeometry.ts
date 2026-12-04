import {
  DIRECTORY_SHEET_FIELD_HEIGHT, DIRECTORY_SHEET_TOOLBAR_CHROME_Y,
} from '../presentation/ReaderFullDirectoryBudget';
import {
  readerControlUnit as unit,
  type ReaderControlActorFrame, readerControlActor, readerControlLerp,
  readerControlUnit, sampleReaderControlActor,
} from './ReaderControlActorGeometry.ts';

/** One control-directory allocation. The shell still owns motion and height;
 * these local viewports reveal the existing unscaled toolbar/footer actors. */
export interface ReaderControlDirectoryGeometry {
  tabTop: number;
  tabHeight: number;
  tabBottom: number;
  dividerTop: number;
  toolbarTop: number;
  toolbarHeight: number;
  toolbarViewportHeight: number;
  toolbarComplete: boolean;
  nominalListTop: number;
  listTop: number;
  listHeight: number;
  footerReservation: number;
  footerViewportHeight: number;
  footerTop: number;
  footerContentY: number;
  wholeRowFits: boolean;
  rowShortfall: number;
  headerShortfall: number;
  fixedChromeHeight: number;
  minUnitHeight: number;
  shortContentRequired: boolean;
}

export interface ReaderControlDirectoryMeasuredGeometry {
  listTop: number;
  toolbarHeight: number;
  footerHeight: number;
}

export function resolveReaderControlDirectoryGeometry(progress: number, tab: string,
  availableHeight: number, tabHeight: number,
  rowHeight: number, measured?: ReaderControlDirectoryMeasuredGeometry,
  fallbackToolbarHeight?: number): ReaderControlDirectoryGeometry {
  const p = Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : 0;
  const height = Number.isFinite(availableHeight) ? Math.max(0, availableHeight) : 0;
  const actualTabHeight = Number.isFinite(tabHeight) ? Math.max(0, tabHeight) : 31 + 7 * p;
  const tabGrowth = actualTabHeight - (31 + 7 * p);
  const row = Number.isFinite(rowHeight) ? Math.max(0, rowHeight) : 32 + 6 * p;
  const bookmarks = tab === 'bookmarks';
  const tabQuickTop = bookmarks ? 12 : 13;
  const tabTop = tabQuickTop + (8 - tabQuickTop) * p;
  const tabBottom = tabTop + actualTabHeight;
  const toolbarTop = 61 - 9 * p + tabGrowth;
  const toolbarHeight = measured === undefined ?
    Math.max(DIRECTORY_SHEET_FIELD_HEIGHT + DIRECTORY_SHEET_TOOLBAR_CHROME_Y + 1,
      Number.isFinite(fallbackToolbarHeight) ? fallbackToolbarHeight as number : 0) : Math.max(0, measured.toolbarHeight);
  const toolbarViewportHeight = Math.min(toolbarHeight * p, Math.max(0, height - toolbarTop));
  const quickListTop = bookmarks ? 47 : 48;
  const fullListTop = 54 + toolbarHeight;
  const nominalListTop = measured === undefined ? quickListTop + (fullListTop - quickListTop) * p + tabGrowth :
    Math.max(tabBottom, measured.listTop);
  const listTop = Math.min(height, nominalListTop);
  // The current-chapter summary is informational. Give it only space left
  // after one whole row; shortage is explicit even when no summary remains.
  const footerHeight = measured === undefined ? 38 : Math.max(0, measured.footerHeight);
  const footerReservation = bookmarks ? Math.min(1, Math.max(0, height - listTop)) :
    Math.min(1 + footerHeight * p, Math.max(0, height - listTop - row));
  const footerViewportHeight = bookmarks ? 0 : Math.max(0, footerReservation - 1);
  const footerTop = height - footerReservation;
  const listHeight = Math.max(0, height - listTop - footerReservation);
  return { tabTop, tabHeight: actualTabHeight, tabBottom, dividerTop: tabBottom,
    toolbarTop, toolbarHeight, toolbarViewportHeight,
    toolbarComplete: p === 1 && toolbarViewportHeight === toolbarHeight,
    nominalListTop, listTop, listHeight, footerReservation, footerViewportHeight, footerTop,
    footerContentY: height - 1 - footerHeight + 24 * (1 - p) - footerTop,
    wholeRowFits: listHeight >= row, rowShortfall: Math.max(0, row - listHeight),
    headerShortfall: Math.max(0, nominalListTop - height),
    fixedChromeHeight: nominalListTop + (bookmarks ? 1 : 0), minUnitHeight: row,
    shortContentRequired: p === 1 && (nominalListTop + (bookmarks ? 1 : 0) + row > height || toolbarViewportHeight < toolbarHeight) };
}

export const READER_CONTROL_SEARCH_BORDER = 1;
export const READER_CONTROL_SEARCH_LEADING_INSET = 10;
export const READER_CONTROL_SEARCH_ICON_SIZE = 14;
export const READER_CONTROL_SEARCH_ICON_GAP = 6;
export const READER_CONTROL_SEARCH_INPUT_START = READER_CONTROL_SEARCH_BORDER + READER_CONTROL_SEARCH_LEADING_INSET +
  READER_CONTROL_SEARCH_ICON_SIZE + READER_CONTROL_SEARCH_ICON_GAP;
export const READER_CONTROL_SEARCH_END_INSET = 6;
export const READER_CONTROL_SEARCH_CLEAR_SLOT = 24;
export const READER_CONTROL_SEARCH_FULL_ACTION_PADDING = 16;
export const READER_CONTROL_SEARCH_PLACEHOLDER = '搜索正文内容';
export const READER_CONTROL_SEARCH_COMPACT_PLACEHOLDER = '正文';

export function readerControlSearchFieldChrome(hasQuery: boolean): number {
  return READER_CONTROL_SEARCH_INPUT_START + READER_CONTROL_SEARCH_END_INSET + READER_CONTROL_SEARCH_BORDER +
    (hasQuery ? READER_CONTROL_SEARCH_CLEAR_SLOT : 0);
}

export interface ReaderControlSearchFrame {
  field: ReaderControlActorFrame;
  action: ReaderControlActorFrame;
  actionLabelOpacity: number;
  back: ReaderControlActorFrame;
  /** Results viewport begins immediately below the current query row. */
  results: ReaderControlActorFrame;
  /** First row in Results-local coordinates, including its authored motion. */
  firstResult: ReaderControlActorFrame;
  rowHeight: number;
  resultEndPadding: number;
  queryDivider: ReaderControlActorFrame;
  placeholder: string;
  inputHeightVp: number;
  titleHeightVp: number;
  snippetHeightVp: number;
  loadMoreHeightVp: number;
  loadMoreWidthVp: number;
  cacheScopeHeightVp: number;
}
export interface ReaderControlSearchNaturalSize {
  fieldHeightVp: number;
  actionWidthVp: number;
  placeholderWidthVp: number;
  inputHeightVp: number;
  titleHeightVp: number;
  snippetHeightVp: number;
  rowHeightVp: number;
  loadMoreHeightVp: number;
  loadMoreWidthVp: number;
  cacheScopeHeightVp?: number;
  statusHeightVp: number;
  backHeightVp: number;
  backWidthVp: number;
}

/** Source-local actors before adapting the source's unanimated viewport to the
 * common Stage slot. Preserve the original parent origins. */
export function readerControlSearchSourceField(p: number): ReaderControlActorFrame {
  return sampleReaderControlActor(readerControlActor(64.55, -17.45, 167, 24), readerControlActor(10, 9, 277, 32), p);
}

export function readerControlSearchSourceResult(index: number, p: number): ReaderControlActorFrame {
  const i = Number.isFinite(index) ? Math.max(0, Math.floor(index)) : 0;
  return sampleReaderControlActor(readerControlActor(9.55, -38.45 + 54 * i, 262, 54),
    readerControlActor(10, 5 + 72 * i, 314, 72), p);
}

/** Search 1938:4927 has no ContentViewport motion. Source shell content origin
 * is (14,58)+(1,1), while the shared Stage slot is (13,29+28p).
 * This changes coordinate basis, not the Stage translation or clock.
 * Source shell fractional translation -.448/406.443 is a local residual.
 * Width changes outside canonical phone bounds reflow controls, never text.
 */
export function sampleReaderControlSearch(p: number, availableWidth: number,
  availableHeight: number, natural?: ReaderControlSearchNaturalSize): ReaderControlSearchFrame {
  const progress = readerControlUnit(p);
  const width = Number.isFinite(availableWidth) ? Math.max(0, availableWidth) : readerControlLerp(286, 338, progress);
  const height = Number.isFinite(availableHeight) ? Math.max(0, availableHeight) : readerControlLerp(190, 666, progress);
  const widthDelta = width - readerControlLerp(286, 338, progress);
  const basisX = 2 - .448 * (1 - progress);
  const basisY = 2 + 28.443 * (1 - progress);
  const field = readerControlSearchSourceField(progress);
  const action = sampleReaderControlActor(readerControlActor(236.55, -17.45, 36, 24), readerControlActor(292, 9, 32, 32), progress);
  const first = readerControlSearchSourceResult(0, progress);
  // The unanimated Full Query parent left a 38.45vp empty band in Quick,
  // and clipped most of the first result. Adapt the viewport to the query
  // row while compensating its children so their authored screen paths stay.
  const fieldHeight = Math.max(readerControlLerp(32, 36, progress), natural?.fieldHeightVp ?? 0);
  const actionWidth = Math.max(readerControlLerp(36, 58, progress), natural?.actionWidthVp ?? 0);
  const actionGrowth = actionWidth - action.width;
  const queryBottom = basisY + field.y + fieldHeight + readerControlLerp(5, 9, progress);
  const resultsY = queryBottom + 1;
  // Use the existing result inset to absorb the added Full capsule height.
  // This keeps the default first row on its authored screen path.
  const resultOriginCorrection = 51 - (field.y + field.height + readerControlLerp(5, 9, progress) + 1) - 4 * progress;
  const back = sampleReaderControlActor(readerControlActor(10.1, 12.99, 51, 24), readerControlActor(10.1, 404.99, 51, 24, 0), progress);
  const rowHeight = natural === undefined ? first.height : Math.max(first.height, natural.rowHeightVp);
  const backWidth = natural === undefined ? back.width : Math.max(back.width, natural.backWidthVp);
  const fieldShift = natural === undefined ? 0 : Math.max(0, back.x + backWidth + 4 - (basisX + field.x)) * (1 - progress);
  const fieldX = basisX + field.x + fieldShift;
  const actionX = Math.max(0, basisX + action.x + widthDelta - actionGrowth);
  const fieldWidth = Math.max(0, actionX - fieldX - 8);
  const placeholderWidth = natural?.placeholderWidthVp ?? READER_CONTROL_SEARCH_PLACEHOLDER.length * 13;
  return {
    field: readerControlActor(fieldX, basisY + field.y, fieldWidth, fieldHeight),
    action: readerControlActor(actionX, basisY + action.y, Math.min(width, actionWidth), fieldHeight),
    actionLabelOpacity: readerControlUnit(2 * progress - 1),
    // Back is a screen-level sibling, NOT under the moving source shell.
    back: readerControlActor(back.x, back.y, backWidth, natural === undefined ? back.height : Math.max(back.height, natural.backHeightVp), back.opacity),
    // Both viewports follow the actual query height. Row offsets preserve
    // the underlying authored path as the query capsule grows.
    results: readerControlActor(basisX, resultsY, Math.max(0, width - 4), Math.max(0, height - resultsY - 1)),
    firstResult: readerControlActor(first.x, first.y + resultOriginCorrection,
      Math.max(0, first.width + widthDelta), rowHeight),
    rowHeight,
    // Source Results inner wrapper uses py-[5px]. The first row's static y=5
    // already contains its top padding; retain the bottom padding separately.
    resultEndPadding: 5,
    queryDivider: readerControlActor(basisX, queryBottom, Math.max(0, width - 4), 1),
    placeholder: fieldWidth - readerControlSearchFieldChrome(false) >= placeholderWidth
      ? READER_CONTROL_SEARCH_PLACEHOLDER : READER_CONTROL_SEARCH_COMPACT_PLACEHOLDER,
    inputHeightVp: natural?.inputHeightVp ?? 0,
    titleHeightVp: natural?.titleHeightVp ?? 13,
    snippetHeightVp: natural?.snippetHeightVp ?? 28,
    loadMoreHeightVp: natural?.loadMoreHeightVp ?? 0,
    loadMoreWidthVp: natural?.loadMoreWidthVp ?? 112,
    cacheScopeHeightVp: natural?.cacheScopeHeightVp ?? 0,
  };
}

export interface ReaderControlReplaceEndpointMinimum {
  width: number;
  nameHeight: number;
  metaHeight: number;
  actionHeight: number;
  editorFlagHeight: number;
  editorHeaderHeight: number;
  editorBackHeight: number;
  editorBackWidth: number;
  rowHeight: number;
  backHeight: number;
  backWidth: number;
  toolbarColumns: number;
  toolbarCellHeight: number;
  statusHeight: number;
  fits: boolean;
}
export interface ReaderControlReplaceMinimumProfile {
  quick: ReaderControlReplaceEndpointMinimum;
  full: ReaderControlReplaceEndpointMinimum;
  rowBorderWidth?: number;
}

export interface ReaderControlReplaceFrame {
  progress: number;
  toolbar: ReaderControlActorFrame;
  list: ReaderControlActorFrame;
  rowHeight: number;
  rowInnerHeight: number;
  nameHeight: number;
  nameY: number;
  metaHeight: number;
  metaY: number;
  actionHeight: number;
  editorFlagHeight: number;
  editorHeaderHeight: number;
  editorBackHeight: number;
  editorBackWidth: number;
  statusHeight: number;
  toolbarColumns: number;
  toolbarCellHeight: number;
  rowGap: number;
  rowPadding: number;
  toggleWidth: number;
  toggleHeight: number;
  thumbSize: number;
  back: ReaderControlActorFrame;
  quickFooter: ReaderControlActorFrame;
}

export interface ReaderControlReplaceHeaderFrame {
  title: ReaderControlActorFrame;
  icon: ReaderControlActorFrame;
  action: ReaderControlActorFrame;
}

/** Header is a sibling of the viewport, not its child. Stage's header origin
 * is shell-local (13,19); live Header is (14,20). Keep this wrapper opacity 1
 * and unclipped: the persistent Quick title extends below its 30px bounds.
 */
export function sampleReaderControlReplaceHeader(progress: number,
  headerWidth: number): ReaderControlReplaceHeaderFrame {
  const p = readerControlUnit(progress);
  const actionX = Math.max(0, headerWidth - 41);
  return {
    title: sampleReaderControlActor(readerControlActor(66.55, 29.55, 208, 14),
      readerControlActor(25, 7.5, 84, 17), p),
    icon: sampleReaderControlActor(readerControlActor(1, 22, 16, 16, 0),
      readerControlActor(1, 8, 16, 16), p),
    action: sampleReaderControlActor(readerControlActor(actionX, 17, 40, 26, 0),
      readerControlActor(actionX, 3, 40, 26), p),
  };
}

/** Live 1938:11606 -> Stage viewport-local coordinates. Raw hold/ease is
 * intentionally replaced by the user's one shared continuous p. The Quick
 * three-row window is a projection, never a truncated source array.
 */
export function sampleReaderControlReplace(progress: number, availableWidth: number,
  availableHeight: number, minimum?: ReaderControlReplaceMinimumProfile, quickContentHeight: number = 190): ReaderControlReplaceFrame {
  const p = readerControlUnit(progress);
  const width = Math.max(0, availableWidth);
  const fullInset = 14;
  const quickInset = 17.55;
  const inset = readerControlLerp(quickInset, fullInset, p);
  const q = minimum?.quick; const f = minimum?.full;
  const qBackHeight = q?.backHeight ?? 24;
  const qListY = Math.max(47.55, 14.55 + qBackHeight + 9);
  const fullToolbarHeight = f === undefined ? 40 : Math.ceil(3 / f.toolbarColumns) * (f.toolbarCellHeight + 8) - 8;
  const fullListY = 14 + fullToolbarHeight + 10;
  const listY = readerControlLerp(qListY, fullListY, p);
  const qActionHeight = q?.actionHeight ?? 28;
  const quickFooterY = minimum === undefined ? 145 : quickContentHeight - qActionHeight - 17;
  const actionHeight = readerControlLerp(qActionHeight, f?.actionHeight ?? 28, p);
  const nameHeight = readerControlLerp(q?.nameHeight ?? 17, f?.nameHeight ?? 17, p);
  const rowHeight = readerControlLerp(q?.rowHeight ?? 28, f?.rowHeight ?? 77, p);
  const rowBorderWidth = minimum?.rowBorderWidth ?? 1;
  const rowInnerHeight = Math.max(0, rowHeight - rowBorderWidth * 2);
  return {
    progress: p,
    toolbar: sampleReaderControlActor(readerControlActor(14, 60, width - 28, 40, 0),
      readerControlActor(14, 14, width - 28, fullToolbarHeight), p),
    list: readerControlActor(inset, listY, width - readerControlLerp(36, 28, p),
      Math.max(0, availableHeight - listY - readerControlLerp(qActionHeight + 30.45, 13, p))),
    rowHeight, rowInnerHeight, nameHeight,
    nameY: readerControlLerp(((q?.rowHeight ?? 28) - rowBorderWidth * 2 - (q?.nameHeight ?? 17)) / 2, 11, p),
    metaHeight: readerControlLerp(q?.metaHeight ?? 34, f?.metaHeight ?? 34, p),
    metaY: 11 + nameHeight + 4, actionHeight,
    editorHeaderHeight: f?.editorHeaderHeight ?? 28, editorFlagHeight: f?.editorFlagHeight ?? 32, editorBackHeight: f?.editorBackHeight ?? 28, editorBackWidth: f?.editorBackWidth ?? 38,
    statusHeight: readerControlLerp(q?.statusHeight ?? 76, f?.statusHeight ?? 76, p),
    toolbarColumns: f?.toolbarColumns ?? 3,
    toolbarCellHeight: readerControlLerp(40, f?.toolbarCellHeight ?? 40, p), rowGap: readerControlLerp(0, 7, p),
    rowPadding: readerControlLerp(5, 13, p),
    toggleWidth: 44, toggleHeight: readerControlLerp(16, 24, p),
    thumbSize: readerControlLerp(12, 20, p),
    back: sampleReaderControlActor(readerControlActor(10.1, 14.55, q?.backWidth ?? 51, qBackHeight),
      readerControlActor(10.1, 28.55, 51, 24, 0), p),
    // Existing Quick preview/expand affordances are retained as an explicit
    // business overlay; they are not claimed as actors in this restored cohort.
    quickFooter: sampleReaderControlActor(readerControlActor(17.55, quickFooterY, width - 35.1, qActionHeight),
      readerControlActor(14, quickFooterY + 14, width - 28, qActionHeight, 0), p),
  };
}

export function readerControlReplaceEndpoint(progress: number, enabled: boolean): 'none' | 'quick' | 'full' {
  if (!enabled) return 'none';
  const p = readerControlUnit(progress);
  return p === 0 ? 'quick' : p === 1 ? 'full' : 'none';
}

export interface ReaderControlBookmarkFrame {
  card: ReaderControlActorFrame;
  title: ReaderControlActorFrame;
  accent: ReaderControlActorFrame;
  excerpt: ReaderControlActorFrame;
  divider: ReaderControlActorFrame;
}
export interface ReaderControlBookmarkNaturalSize {
  titleHeightVp: number;
  excerptHeightVp: number;
}

/** Restored 1841:3781..3790, all coordinates inside the real clipped card.
 * M-02 overrides Title SCALE .857->1: native text stays at Full font/line size.
 * The title box reflows to the current card for existing position/time metadata;
 * other source actor position/size tracks remain unchanged. No local clock.
 */
export function sampleReaderControlBookmark(progress: number, availableWidth: number,
  natural?: ReaderControlBookmarkNaturalSize, showExcerpt: boolean = true): ReaderControlBookmarkFrame {
  const p = readerControlUnit(progress);
  const sourceWidth = readerControlLerp(254, 316, p);
  const width = Number.isFinite(availableWidth) ? Math.max(0, availableWidth) : sourceWidth;
  const delta = width - sourceWidth;
  const titleY = readerControlLerp(7, 9, p);
  const titleHeight = natural === undefined ? 16 : Math.max(16, natural.titleHeightVp);
  const excerptY = natural === undefined ? readerControlLerp(25, 29, p) : titleY + titleHeight + readerControlLerp(2, 4, p);
  const excerptHeight = !showExcerpt ? 0 : natural === undefined ? readerControlLerp(24, 30, p) :
    Math.max(readerControlLerp(24, 30, p), natural.excerptHeightVp);
  const cardHeight = !showExcerpt ? Math.max(38, titleY + titleHeight + 9) : natural === undefined ? readerControlLerp(54, 68, p) :
    Math.max(readerControlLerp(54, 68, p), excerptY + excerptHeight + readerControlLerp(7, 9, p));
  return {
    card: readerControlActor(0, 0, width, cardHeight),
    title: readerControlActor(readerControlLerp(8, 10, p), titleY, Math.max(0, width - 20), titleHeight),
    accent: readerControlActor(readerControlLerp(8, 10, p), natural === undefined ? readerControlLerp(25, 29, p) : excerptY, 1.5, excerptHeight),
    excerpt: readerControlActor(readerControlLerp(18, 19, p), excerptY, Math.max(0, readerControlLerp(228, 287, p) + delta), excerptHeight),
    divider: readerControlActor(readerControlLerp(8, 10, p), cardHeight - 0.5, Math.max(0, readerControlLerp(238, 296, p) + delta), 0.5),
  };
}
