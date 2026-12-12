import { ReaderRectVp } from '../../../ui/foundation/ReaderWindowMetrics.ts';
import { type ReaderControlActorFrame, readerControlActor, readerControlLerp,
  readerControlUnit, sampleReaderControlActor } from './ReaderControlLayout.ts';

export const READER_CONTROL_DIRECTORY_TAB_GAP = 6;
export const READER_CONTROL_SEARCH_ROW_HEIGHT = 68;

/** Computes the catalog viewport height inside ReaderControlDirectoryContent, subtracting both
 * the tab strip container (minimum 44vp) and the 6vp Column gap between tabs and catalog. */
export function readerControlDirectoryCatalogViewportHeight(
  availableHeight: number,
  tabHeight: number,
): number {
  const safeAvailable = Number.isFinite(availableHeight) ? Math.max(0, availableHeight) : 0;
  const safeTab = Number.isFinite(tabHeight) ? Math.max(0, tabHeight) : 0;
  const tabStripHeight = Math.max(44, safeTab + 12);
  return Math.max(0, safeAvailable - tabStripHeight - READER_CONTROL_DIRECTORY_TAB_GAP);
}

/** Computes a bounded editing reveal context for ReaderControlSearchContent that depends on
 * intrinsic search-bar + minimal task context height rather than availableHeight, preventing
 * keyboard upward-push oscillation loops. */
export function resolveReaderControlSearchEditingContext(
  field: ReaderRectVp,
  availableWidth: number,
  hasResults: boolean,
  fontScale: number,
  keyboardLaneHeight: number = 0,
): ReaderRectVp {
  const safeWidth = Number.isFinite(availableWidth) ? Math.max(field.width, availableWidth - 12) : field.width;
  const barHeight = Math.max(0, field.height) + 12;
  const scale = Number.isFinite(fontScale) && fontScale > 0 ? fontScale : 1;
  const contextExtra = hasResults
    ? READER_CONTROL_SEARCH_ROW_HEIGHT + 6
    : Math.ceil(22 * Math.max(1, scale)) + 6;
  const desiredHeight = barHeight + contextExtra;
  const laneCap = Number.isFinite(keyboardLaneHeight) && keyboardLaneHeight > 0
    ? Math.max(barHeight, keyboardLaneHeight - 16)
    : desiredHeight;
  return new ReaderRectVp(field.left - 6, field.top - 6, safeWidth, Math.min(desiredHeight, laneCap));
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
