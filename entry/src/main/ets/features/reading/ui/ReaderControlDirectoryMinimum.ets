import type { ReaderControlDirectorySnapshot } from './ReaderControlListPositioning';
import { readerBookmarkEmptyCopy } from '../presentation/ReaderBookmarkProjection';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { readerReadableFontScale, readerScaledControlHeight } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { readerCompactSearchHeight } from '../../../ui/foundation/ReaderSearchControlGeometry';
import type { UIContext } from '@ohos.arkui.UIContext';
import {
  ReaderInheritedTextStyle, TYPE_READER_DIRECTORY_SHEET_TAB, TYPE_READER_DIRECTORY_TITLE,
  TYPE_SEARCH_DIRECTORY_SHEET_INPUT, TYPE_READER_DIRECTORY_CURRENT_TITLE,
  TYPE_READER_DIRECTORY_FOOTER_META, TYPE_READER_BOOKMARK_SHEET_CHAPTER,
  TYPE_READER_BOOKMARK_SHEET_EXCERPT, TYPE_READER_BOOKMARK_SHEET_META, ReaderTextStyle,
  TYPE_READER_SEARCH_RETAINED_SEARCH_FIELD_INPUT, TYPE_READER_SEARCH_RETAINED_RESULT_ROW_TITLE,
  TYPE_READER_SEARCH_RETAINED_RESULT_SNIPPET_SNIPPET, TYPE_READER_SEARCH_RETAINED_QUICK_BACK_BACK,
  TYPE_SEARCH_FIELD_ACTION, TYPE_READER_REPLACE_RULE_NAME, TYPE_READER_REPLACE_RETAINED_RULE_ROW_PATTERN,
  TYPE_READER_REPLACE_RETAINED_RULE_ROW_META, TYPE_READER_REPLACE_RETAINED_TEXT_ACTION_LABEL,
  TYPE_READER_REPLACE_RETAINED_TOOLBAR_BUTTON_LABEL, TYPE_READER_REPLACE_RETAINED_STATUS_CONTENT_STATUS,
  TYPE_READER_REPLACE_RETAINED_QUICK_BACK_BACK, TYPE_READER_REPLACE_RETAINED_EDITOR_FLAG_LABEL,
  TYPE_READER_REPLACE_RETAINED_TEMPORARY_OVERLAY_BACK,
  TYPE_READER_REPLACE_RETAINED_TEMPORARY_OVERLAY_VALUE,
} from '../../../ui/foundation/ReaderTypography';
import {
  MESSAGE_BODY, MESSAGE_TITLE, MESSAGE_ACTION, MESSAGE_INLINE_STATE_SPACING,
} from '../../../ui/foundation/ReaderMessageStyle';
import { TOK_SPACE_CONTROL_INLINE, TOK_SPACE_SM, TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import type { ReaderControlCandidateWidths, ReaderControlFormMinimum } from './ReaderLayoutGeometry';
import {
  type ReaderControlBookmarkNaturalSize, READER_CONTROL_SEARCH_BORDER,
  READER_CONTROL_SEARCH_COMPACT_PLACEHOLDER, READER_CONTROL_SEARCH_FULL_ACTION_PADDING,
  READER_CONTROL_SEARCH_PLACEHOLDER, type ReaderControlSearchNaturalSize, readerControlSearchFieldChrome,
  sampleReaderControlSearch, type ReaderControlReplaceMinimumProfile,
  type ReaderControlReplaceEndpointMinimum,
} from './ReaderControlDirectoryGeometry';
import { measureReaderControlText, type ReaderControlTextExtent } from './ReaderControlTextMeasurement';
import {
  DIRECTORY_SHEET_FIELD_HEIGHT, DIRECTORY_SHEET_TOOL_SIDE_INSET, readerDirectorySheetFieldChromeWidth,
  readerDirectorySheetToolbarBudget,
} from '../presentation/ReaderFullDirectoryBudget';
import type { ReadingContentSearchResult } from '../application/ReadingSessionContracts';
import type { ReaderQuickSearchState } from '../presentation/ReaderContentSearchPublication';
import type { ReaderControlReplaceState } from '../presentation/ReaderControlReplaceState';

export interface ReaderDirectoryMinimumFactsInput {
  snapshot: ReaderControlDirectorySnapshot;
  tab: string;
  catalogComplete: boolean;
  bookmarkLoadFailed: boolean;
  bookmarkLoadMessage: string;
}
export function readerControlDirectoryMinimumFacts(input: ReaderDirectoryMinimumFactsInput): ReaderDirectoryMinimumFacts {
  const snapshot = input.snapshot;
  const bookmarkEmpty = readerBookmarkEmptyCopy(snapshot.bookmarkFilteredEmpty);
  const representative = input.snapshot.rows[Math.max(0, input.snapshot.targetRow)] ?? input.snapshot.rows[0];
  const incomplete = input.tab === 'directory' && !input.catalogComplete;
  const status = incomplete ? input.snapshot.catalogState === 'failed' ? '目录加载失败，已保留当前条目' :
    input.snapshot.catalogState === 'loading' ? '正在加载完整目录' : '目录尚未加载完整' : '';
  const action = incomplete && input.snapshot.catalogState !== 'loading' ?
    input.snapshot.catalogState === 'failed' ? '重试加载目录' : '加载完整目录' : '';
  return { readViewSnapshot: (): ReaderControlDirectorySnapshot => snapshot, viewCatalogComplete: input.catalogComplete,
    viewBookmarkLoadFailed: input.bookmarkLoadFailed, viewBookmarkLoadMessage: input.bookmarkLoadMessage, tab: input.tab, title: representative?.chapter?.title ?? representative?.bookmark?.chapterTitle ?? '',
    excerpt: representative?.bookmark?.excerpt ?? '', currentTitle: input.snapshot.currentTitle,
    currentPosition: input.snapshot.currentPosition, hasRows: input.snapshot.rows.length > 0,
    loading: input.snapshot.loading || incomplete && input.snapshot.catalogState === 'loading',
    bookmarkError: input.tab === 'bookmarks' && input.bookmarkLoadFailed,
    bookmarkFilteredEmpty: snapshot.bookmarkFilteredEmpty,
    message: input.tab === 'bookmarks' ? input.bookmarkLoadFailed ?
      input.bookmarkLoadMessage.trim().length === 0 || input.bookmarkLoadMessage === '书签载入失败，请稍后重试' ? '请稍后重试。' : input.bookmarkLoadMessage :
      input.snapshot.loading ? '书签载入中…' : bookmarkEmpty.message : incomplete ? status :
        input.snapshot.loading ? '目录载入中…' : '没有匹配的章节',
    action: input.tab === 'bookmarks' ? input.bookmarkLoadFailed ? '重试' : input.snapshot.loading ? '' : bookmarkEmpty.action : action,
    catalogStatus: status, catalogAction: action };
}
export interface ReaderDirectoryMinimumFacts {
  readViewSnapshot: () => ReaderControlDirectorySnapshot;
  viewCatalogComplete: boolean;
  viewBookmarkLoadFailed: boolean;
  viewBookmarkLoadMessage: string;
  tab: string;
  title: string;
  excerpt: string;
  currentTitle: string;
  currentPosition: string;
  hasRows: boolean;
  loading: boolean;
  message: string;
  action: string;
  bookmarkError: boolean;
  bookmarkFilteredEmpty: boolean;
  catalogStatus: string;
  catalogAction: string;
}
export interface ReaderDirectoryFormProfile {
  minimum: ReaderControlFormMinimum;
  tabHeightVp: number;
  rowHeightVp: number;
  listTopVp: number;
  footerHeightVp: number;
  fieldHeightVp: number;
  inputHeightVp: number;
  inputMinimumWidthVp: number;
  toolbarHeightVp: number;
  statusHeightVp: number;
  bookmark: ReaderControlBookmarkNaturalSize;
}
export interface ReaderDirectoryMinimumProfile {
  quick: ReaderDirectoryFormProfile;
  full: ReaderDirectoryFormProfile;
}

/** One row is sufficient. The bookmark profile is a typography upper bound:
 * one declared title line and two declared excerpt lines, never all bookmarks. */
function form(context: UIContext, width: number, full: boolean,
  facts: ReaderDirectoryMinimumFacts): ReaderDirectoryFormProfile | undefined {
  if (!Number.isFinite(width) || width <= 0) return undefined;
  const tab = measureReaderControlText(context, '章节', TYPE_READER_DIRECTORY_SHEET_TAB,
    Math.max(1, (width - (full ? 24 : 30)) / 2 - 20));
  const bookmarkTab = measureReaderControlText(context, '书签', TYPE_READER_DIRECTORY_SHEET_TAB,
    Math.max(1, (width - (full ? 24 : 30)) / 2 - 20));
  const title = measureReaderControlText(context, facts.title, TYPE_READER_DIRECTORY_TITLE,
    Math.max(1, width - (full ? 22 : 34) - 68));
  const fieldWidth = width - 2 - DIRECTORY_SHEET_TOOL_SIDE_INSET * 2 - readerDirectorySheetFieldChromeWidth();
  const field = measureReaderControlText(context, facts.tab === 'bookmarks' ? '搜索书签内容' : '搜索章节名称',
    TYPE_SEARCH_DIRECTORY_SHEET_INPUT, Math.max(1, fieldWidth));
  const fieldGlyph = measureReaderControlText(context, '字', TYPE_SEARCH_DIRECTORY_SHEET_INPUT, Math.max(1, fieldWidth));
  const bookmarkTitle = measureReaderControlText(context, facts.title, TYPE_READER_BOOKMARK_SHEET_CHAPTER, Math.max(1, width - 180));
  const bookmarkLine = measureReaderControlText(context, facts.excerpt, TYPE_READER_BOOKMARK_SHEET_EXCERPT, Math.max(1, width - 62));
  const metaStyle = new ReaderInheritedTextStyle(TYPE_READER_BOOKMARK_SHEET_META.fontFamily,
    undefined, TYPE_READER_BOOKMARK_SHEET_META.fontSizeFp, undefined, undefined, 'system', 'appBaseline');
  const meta = measureReaderControlText(context, facts.currentPosition, metaStyle, Math.max(1, width - 40));
  const pending = measureReaderControlText(context, '待确认',
    new ReaderInheritedTextStyle(undefined, undefined, 8, undefined, undefined, 'system', 'appBaseline'), Math.max(1, width - 40));
  const positionStyle = new ReaderInheritedTextStyle(TYPE_READER_DIRECTORY_FOOTER_META.fontFamily,
    undefined, TYPE_READER_DIRECTORY_FOOTER_META.fontSizeFp, undefined, undefined, 'system', 'appBaseline');
  const footerLabel = measureReaderControlText(context, '当前章节', positionStyle, Math.max(1, width - 32));
  const footerPosition = measureReaderControlText(context, facts.currentPosition, positionStyle, Math.max(1, width - 32));
  const footerTitle = measureReaderControlText(context, facts.currentTitle,
    new ReaderInheritedTextStyle(TYPE_READER_DIRECTORY_CURRENT_TITLE.fontFamily, TYPE_READER_DIRECTORY_CURRENT_TITLE.fontWeight,
      TYPE_READER_DIRECTORY_CURRENT_TITLE.fontSizeFp, undefined, undefined, 'system', 'appBaseline'), Math.max(1, width - 80));
  if (tab === undefined || bookmarkTab === undefined || title === undefined || field === undefined || fieldGlyph === undefined || bookmarkTitle === undefined ||
    bookmarkLine === undefined || meta === undefined || pending === undefined || footerLabel === undefined || footerPosition === undefined || footerTitle === undefined)
    return undefined;
  const scale = readerReadableFontScale(readerWindowMetrics().systemFontScale);
  const tabBase = full ? 38 : 31;
  const tabHeight = Math.max(readerScaledControlHeight(tabBase, TYPE_READER_DIRECTORY_SHEET_TAB.lineHeightFp as number, scale),
    tabBase, tab.heightVp + 10, bookmarkTab.heightVp + 10, 15);
  const fieldHeight = readerCompactSearchHeight(DIRECTORY_SHEET_FIELD_HEIGHT, TYPE_SEARCH_DIRECTORY_SHEET_INPUT.lineHeightFp as number, scale);
  const inputHeight = fieldHeight - 2;
  const inputMinimumWidth = Math.max(44, TYPE_SEARCH_DIRECTORY_SHEET_INPUT.fontSizeFp * 6 * scale,
    Math.min(field.singleLineWidthVp, fieldGlyph.singleLineWidthVp * 6));
  const toolbarBudget = readerDirectorySheetToolbarBudget(width - 2, facts.tab === 'directory', fieldHeight,
    inputMinimumWidth);
  const toolbarHeight = toolbarBudget.height + 1;
  const bookmark: ReaderControlBookmarkNaturalSize = {
    titleHeightVp: Math.max(16, bookmarkTitle.heightVp, meta.heightVp, pending.heightVp),
    excerptHeightVp: (full ? 30 : 24) + Math.max(0, bookmarkLine.heightVp - 15) * 2,
  };
  const bookmarkHeight = Math.max(full ? 68 : 54, (full ? 9 : 7) + bookmark.titleHeightVp +
    (full ? 4 : 2) + bookmark.excerptHeightVp + (full ? 9 : 7));
  const rowHeight = facts.tab === 'bookmarks' ? bookmarkHeight : Math.max(readerScaledControlHeight(full ? 38 : 32, 16, scale), title.heightVp + 12);
  const listTop = (full ? 54 + toolbarHeight : facts.tab === 'bookmarks' ? 47 : 48) + tabHeight - tabBase;
  const footerHeight = facts.tab === 'directory' ? Math.max(readerScaledControlHeight(38, 16, scale),
    2 + Math.max(footerLabel.heightVp, footerPosition.heightVp, footerTitle.heightVp)) : 0;
  let viewport = rowHeight;
  let statusHeight = 0;
  if (!facts.hasRows) {
    const message = measureReaderControlText(context, facts.message, MESSAGE_BODY, Math.max(1, width - (facts.tab === 'bookmarks' ? 40 : 4)), 'wrap');
    const action = measureReaderControlText(context, facts.action, MESSAGE_ACTION, Math.max(1, width - 36), 'wrap');
    const heading = measureReaderControlText(context, facts.bookmarkError ? '书签载入失败' :
      readerBookmarkEmptyCopy(facts.bookmarkFilteredEmpty).title, MESSAGE_TITLE,
      Math.max(1, width - 40), 'wrap');
    if (message === undefined || action === undefined || heading === undefined) return undefined;
    if (facts.tab === 'bookmarks' && !facts.loading && !facts.bookmarkError) {
      const actionHeight = Math.max(44, action.heightVp);
      viewport = facts.bookmarkFilteredEmpty ? heading.heightVp + MESSAGE_INLINE_STATE_SPACING + actionHeight : actionHeight;
    } else {
      viewport = message.heightVp + (facts.loading ? 44 : facts.action.length > 0 ? Math.max(44, action.heightVp) + 12 : 0);
      if (facts.bookmarkError) viewport = heading.heightVp + 9 + message.heightVp + 23 +
        Math.max(44, action.heightVp + 20) + 60;
    }
  } else if (facts.catalogStatus.length > 0) {
    const action = measureReaderControlText(context, facts.catalogAction, MESSAGE_ACTION, Math.max(1, width - 36));
    if (action === undefined) return undefined;
    const actionWidth = facts.catalogAction.length > 0 ? action.singleLineWidthVp + 32 : 0;
    const status = measureReaderControlText(context, facts.catalogStatus, MESSAGE_BODY,
      Math.max(1, width - 22 - actionWidth), 'wrap');
    if (status === undefined) return undefined;
    statusHeight = Math.max(status.heightVp, facts.catalogAction.length > 0 ? Math.max(44, action.heightVp) : 0) + 4;
    viewport += statusHeight;
  }
  const minWidth = Math.max((Math.max(tab.singleLineWidthVp, bookmarkTab.singleLineWidthVp) + 20) * 2 + (full ? 18 : 32),
    full ? TOK_SPACE_CONTROL_INLINE * 2 + Math.max(toolbarBudget.fieldMinimumWidth, toolbarBudget.actionsWidth) : 0,
    full && facts.tab === 'directory' ? TOK_SPACE_SM * 2 + 20 + footerLabel.singleLineWidthVp + footerPosition.singleLineWidthVp + 16 : 0);
  return { minimum: { heightVp: listTop + viewport + 1 + (full ? footerHeight : 0), minWidthVp: minWidth,
    fits: width + .1 >= minWidth }, tabHeightVp: tabHeight, rowHeightVp: rowHeight, listTopVp: listTop,
    footerHeightVp: footerHeight, fieldHeightVp: fieldHeight, inputHeightVp: inputHeight,
    inputMinimumWidthVp: inputMinimumWidth,
    toolbarHeightVp: toolbarHeight, statusHeightVp: statusHeight, bookmark };
}

export function measureReaderDirectoryMinimum(context: UIContext, widths: ReaderControlCandidateWidths,
  facts: ReaderDirectoryMinimumFacts): ReaderDirectoryMinimumProfile | undefined {
  const quick = form(context, widths.quickContentWidthVp, false, facts);
  const full = form(context, widths.fullContentWidthVp, true, facts);
  return quick === undefined || full === undefined ? undefined : { quick, full };
}

export interface ReaderSearchMinimumFactsInput {
  query: string;
  state: ReaderQuickSearchState;
  onlineBook?: boolean;
  resultScope?: number;
  retainedLoadMoreFailure: boolean;
}
export function readerControlSearchResultTitle(result: ReadingContentSearchResult | undefined): string {
  return result === undefined ? '' : result.chapterTitle.trim().length > 0 ? result.chapterTitle : `第 ${result.chapterIndex + 1} 章`;
}
export function readerControlSearchStatusText(state: ReaderQuickSearchState, onlineBook: boolean = false): string {
  const scope = state.kind === 'results' || state.kind === 'empty' ? state.cacheScope : undefined;
  const cacheHint = !onlineBook ? '' : scope === undefined ? '仅搜索已缓存章节' :
    `仅搜索已缓存章节（目录已缓存 ${scope.cachedChapters} / ${scope.totalChapters} 章）`;
  if (state.kind === 'results') return cacheHint;
  if (state.kind === 'idle') return cacheHint.length > 0 ? cacheHint : '输入关键词搜索正文内容';
  const status = state.kind === 'loading' ? '正在搜索…' : state.kind === 'empty' ? `未找到“${state.keyword}”` : state.message;
  return cacheHint.length > 0 ? `${status}\n${cacheHint}` : status;
}
export function readerControlSearchMinimumFacts(input: ReaderSearchMinimumFactsInput): ReaderSearchMinimumFacts {
  const state = input.state;
  const resultScope = input.resultScope ?? 0;
  const first = state.kind === 'results' ? state.results[0] : undefined;
  const pagination = state.kind === 'results' &&
    (state.loadMoreError !== undefined || state.paginationRetired === true);
  const retainedFailure = pagination;
  return { readViewState: (): ReaderQuickSearchState => state,
    resultScope: state.kind === 'results' && Number.isFinite(resultScope) && resultScope > 0 ? resultScope : 0,
    query: input.query, title: readerControlSearchResultTitle(first), snippet: first?.snippet ?? '',
    message: readerControlSearchStatusText(state, input.onlineBook === true),
    hasResults: first !== undefined, resultsMode: state.kind === 'results', loading: state.kind === 'loading',
    loadMoreLabel: !pagination ? '' : state.kind === 'results' && state.continuationRetryable === true ? '重试' : '重新搜索',
    loadMoreMessage: retainedFailure ? state.kind === 'results' && state.paginationRetired === true ?
      '需重新搜索才能加载更多' : '后续结果加载失败' : '' };
}
export interface ReaderSearchMinimumFacts {
  readViewState: () => ReaderQuickSearchState;
  resultScope: number;
  query: string;
  title: string;
  snippet: string;
  message: string;
  hasResults: boolean;
  resultsMode: boolean;
  loading: boolean;
  loadMoreLabel: string;
  loadMoreMessage: string;
}
export interface ReaderSearchFormProfile {
  minimum: ReaderControlFormMinimum;
  natural: ReaderControlSearchNaturalSize;
}
export interface ReaderSearchMinimumProfile {
  quick: ReaderSearchFormProfile;
  full: ReaderSearchFormProfile;
}

function measureSearchForm(context: UIContext, width: number, full: boolean,
  facts: ReaderSearchMinimumFacts): ReaderSearchFormProfile | undefined {
  const original = sampleReaderControlSearch(full ? 1 : 0, width, full ? 666 : 190);
  const hasQuery = facts.query.length > 0;
  const fieldChrome = readerControlSearchFieldChrome(hasQuery);
  if (original.field.width <= fieldChrome || original.firstResult.width <= 18) return undefined;
  const fieldTextWidth = original.field.width - fieldChrome;
  const placeholder = measureReaderControlText(context, READER_CONTROL_SEARCH_PLACEHOLDER,
    TYPE_READER_SEARCH_RETAINED_SEARCH_FIELD_INPUT, fieldTextWidth);
  const field = hasQuery ? measureReaderControlText(context, facts.query, TYPE_READER_SEARCH_RETAINED_SEARCH_FIELD_INPUT,
    fieldTextWidth) : placeholder;
  const title = measureReaderControlText(context, facts.title, TYPE_READER_SEARCH_RETAINED_RESULT_ROW_TITLE,
    original.firstResult.width - 18);
  const snippetRole = TYPE_READER_SEARCH_RETAINED_RESULT_SNIPPET_SNIPPET;
  const snippetStyle = new ReaderTextStyle(snippetRole.fontFamily ?? TYPE_READER_SEARCH_RETAINED_RESULT_ROW_TITLE.fontFamily,
    400, snippetRole.fontSizeFp, snippetRole.lineHeightFp, snippetRole.letterSpacingFp, 'system', 'appBaseline');
  const matchStyle = new ReaderTextStyle(snippetStyle.fontFamily, 700, snippetStyle.fontSizeFp,
    snippetStyle.lineHeightFp, snippetStyle.letterSpacingFp, 'system', 'appBaseline');
  const snippet = measureReaderControlText(context, facts.snippet, snippetStyle, original.firstResult.width - 18);
  const match = measureReaderControlText(context, facts.snippet, matchStyle, original.firstResult.width - 18);
  const backRole = TYPE_READER_SEARCH_RETAINED_QUICK_BACK_BACK;
  const backStyle = new ReaderTextStyle(backRole.fontFamily, backRole.fontWeight, backRole.fontSizeFp,
    backRole.lineHeightFp ?? Math.round(backRole.fontSizeFp * 1.5), backRole.letterSpacingFp, 'system', 'appBaseline');
  const back = measureReaderControlText(context, '返回', backStyle, 51);
  const glyph = measureReaderControlText(context, hasQuery ? '字' : READER_CONTROL_SEARCH_COMPACT_PLACEHOLDER,
    TYPE_READER_SEARCH_RETAINED_SEARCH_FIELD_INPUT, fieldTextWidth);
  const noAction: ReaderControlTextExtent = { widthVp: 0, heightVp: 0, singleLineWidthVp: 0, fitsWidth: true };
  const searchAction = full ? measureReaderControlText(context, '搜索', TYPE_SEARCH_FIELD_ACTION, width) : noAction;
  const loadAction = facts.loadMoreLabel.length > 0 ?
    measureReaderControlText(context, facts.loadMoreLabel, MESSAGE_ACTION, Math.max(1, width - 36), 'wrap') : noAction;
  // ReaderRecoveryAction's text variant keeps a 44vp native minimum and 2vp
  // horizontal padding on each side, beside the weighted message Text.
  const recoveryNativeMinimumWidth = 44;
  const recoveryHorizontalPadding = 2 * 2;
  const loadActionGap = 10;
  const loadWidth = facts.loadMoreLabel.length === 0 || loadAction === undefined ? 0 : Math.max(facts.loadMoreMessage.length > 0 ? recoveryNativeMinimumWidth : 112,
    loadAction.singleLineWidthVp + (facts.loadMoreMessage.length > 0 ? recoveryHorizontalPadding : 16));
  const loadMessage = facts.loadMoreMessage.length === 0 ? noAction : measureReaderControlText(context, facts.loadMoreMessage,
    new ReaderInheritedTextStyle(MESSAGE_BODY.fontFamily, undefined, MESSAGE_BODY.fontSizeFp,
      MESSAGE_BODY.lineHeightFp, undefined, 'system', 'appBaseline'),
    Math.max(1, original.results.width - loadWidth - loadActionGap), 'wrap');
  const statusWidth = facts.resultsMode ? original.results.width : Math.max(1, width - 4);
  const status = facts.message.length === 0 ? noAction :
    measureReaderControlText(context, facts.message, MESSAGE_BODY, statusWidth, 'wrap');
  if (field === undefined || placeholder === undefined || searchAction === undefined ||
    title === undefined || snippet === undefined || match === undefined ||
    loadAction === undefined || loadMessage === undefined || status === undefined || back === undefined || glyph === undefined) return undefined;
  const inputHeight = Math.max(14, field.heightVp);
  const backHeight = Math.max(24, back.heightVp + 8);
  const fieldHeight = Math.max(original.field.height, inputHeight + READER_CONTROL_SEARCH_BORDER * 2,
    full ? searchAction.heightVp : backHeight);
  const actionWidth = Math.max(original.action.width, Math.ceil(searchAction.singleLineWidthVp +
    READER_CONTROL_SEARCH_FULL_ACTION_PADDING * 2));
  const titleHeight = Math.max(13, title.heightVp);
  // The actual Text keeps maxLines(2); both real Span weights share this
  // declared line-height upper bound, including short and long result rows.
  const snippetHeight = Math.max(28, Math.max(snippet.heightVp, match.heightVp) * 2);
  const rowHeight = Math.max(full ? 72 : 54, (full ? 72 : 54) + Math.max(0, titleHeight - 13) + Math.max(0, snippetHeight - 28));
  const loadHeight = facts.loadMoreLabel.length > 0 ? Math.max(44,
    loadAction.heightVp + 8, facts.loadMoreMessage.length > 0 ? loadMessage.heightVp : 0) : 0;
  const cacheScopeHeight = facts.resultsMode && facts.message.length > 0 ? status.heightVp : 0;
  const natural: ReaderControlSearchNaturalSize = { fieldHeightVp: fieldHeight, actionWidthVp: actionWidth,
    placeholderWidthVp: Math.ceil(placeholder.singleLineWidthVp), inputHeightVp: inputHeight,
    titleHeightVp: titleHeight, snippetHeightVp: snippetHeight, rowHeightVp: rowHeight, loadMoreHeightVp: loadHeight,
    loadMoreWidthVp: loadWidth, cacheScopeHeightVp: cacheScopeHeight,
    statusHeightVp: status.heightVp + (facts.loading ? 44 : 0), backHeightVp: backHeight,
    backWidthVp: Math.max(51, Math.ceil(back.singleLineWidthVp + 23)) };
  const actual = sampleReaderControlSearch(full ? 1 : 0, width, full ? 666 : 190, natural);
  const viewport = facts.hasResults ? rowHeight + actual.firstResult.y + loadHeight + (loadHeight > 0 ? 4 : 0) +
    actual.resultEndPadding + cacheScopeHeight :
    facts.resultsMode ? Math.max(1, loadHeight + cacheScopeHeight) : natural.statusHeightVp;
  const minWidth = Math.max(width - actual.field.width + fieldChrome + glyph.singleLineWidthVp,
    facts.loadMoreLabel.length > 0 ? loadWidth + 4 : 0);
  return { minimum: { heightVp: actual.results.y + Math.max(1, viewport) + 1, minWidthVp: minWidth,
    fits: width + .1 >= minWidth && actual.field.width > fieldChrome }, natural };
}

export function measureReaderSearchMinimum(context: UIContext, widths: ReaderControlCandidateWidths,
  facts: ReaderSearchMinimumFacts): ReaderSearchMinimumProfile | undefined {
  const quick = measureSearchForm(context, widths.quickContentWidthVp, false, facts);
  const full = measureSearchForm(context, widths.fullContentWidthVp, true, facts);
  return quick === undefined || full === undefined ? undefined : { quick, full };
}

export interface ReaderControlReplaceFactsInput {
  state: ReaderControlReplaceState;
  localError: string;
  layer: string;
  temporaryTitle: string;
  full: boolean;
}
export interface ReaderControlReplaceMinimumFacts {
  readViewState: () => ReaderControlReplaceState;
  viewLayer: string;
  viewLocalError: string;
  statusText: string;
  recoveryLabel: string;
  name: string;
  pattern: string;
  meta: string;
  temporaryTitle: string;
  editorOpen: boolean;
  layerOpen: boolean;
  ruleCount: number;
  statusVisible: boolean;
}
export function readerControlReplaceMinimumFacts(input: ReaderControlReplaceFactsInput): ReaderControlReplaceMinimumFacts {
  const state = input.state;
  const first = state.rules[0];
  return { readViewState: (): ReaderControlReplaceState => state, viewLayer: input.layer, viewLocalError: input.localError, statusText: state.errorMessage || input.localError || (state.status === 'loading' || state.status === 'idle' ? '规则载入中…' :
      input.full ? '暂无替换规则，点击上方“新增规则”' : '暂无替换规则，可展开后新增'),
    recoveryLabel: state.recoveryLabel || '核对原规则操作', name: first?.name ?? '',
    pattern: first === undefined ? '' : `${first.pattern} → ${first.replacement}`,
    meta: first === undefined ? '' : `${first.scope || '全部书籍'} · ${first.scopeTitle ? '标题 ' : ''}${first.scopeContent ? '正文 ' : ''}${first.scopeSource ? '书源 ' : ''}${first.isRegex ? '正则' : '纯文本'}`,
    temporaryTitle: input.temporaryTitle, editorOpen: input.layer === 'editor', layerOpen: input.layer.length > 0,
    ruleCount: state.rules.length, statusVisible: state.rules.length === 0 || state.errorMessage.length > 0 || input.localError.length > 0 };
}
export function measureReaderControlReplaceMinimum(context: UIContext, widths: ReaderControlCandidateWidths,
  statusText: string, recoveryLabel: string, nameText: string, patternText: string, metaText: string, headerTitle: string, editorOpen: boolean): ReaderControlReplaceMinimumProfile | undefined {
  const quick = measureEndpoint(context, widths.quickContentWidthVp, false, statusText, recoveryLabel, nameText, patternText, metaText, headerTitle, editorOpen);
  const full = measureEndpoint(context, widths.fullContentWidthVp, true, statusText, recoveryLabel, nameText, patternText, metaText, headerTitle, editorOpen);
  if (quick === undefined || full === undefined) return undefined;
  return { quick, full, rowBorderWidth: TOK_BORDER_W };
}
function measureEndpoint(context: UIContext, width: number, full: boolean,
  statusText: string, recoveryLabel: string, nameText: string, patternText: string, metaText: string, headerTitle: string, editorOpen: boolean): ReaderControlReplaceEndpointMinimum | undefined {
  const listWidth = width - (full ? 28 : 36);
  // Metadata keeps its existing one-line ellipsis contract. Heights still use native glyphs.
  const name = measureReaderControlText(context, nameText || '字', TYPE_READER_REPLACE_RULE_NAME, Math.max(1, listWidth - 183));
  const pattern = measureReaderControlText(context, patternText || '字', TYPE_READER_REPLACE_RETAINED_RULE_ROW_PATTERN, Math.max(1, listWidth - 183));
  const meta = measureReaderControlText(context, metaText || '字', TYPE_READER_REPLACE_RETAINED_RULE_ROW_META, Math.max(1, listWidth - 183));
  const back = measureReaderControlText(context, '返回', TYPE_READER_REPLACE_RETAINED_QUICK_BACK_BACK, width - 36);
  const status = measureReaderControlText(context, statusText || '规则载入中…', TYPE_READER_REPLACE_RETAINED_STATUS_CONTENT_STATUS,
    Math.max(1, listWidth), 'wrap');
  if (name === undefined || pattern === undefined || meta === undefined || back === undefined || status === undefined) return undefined;
  const editorFlag = measureReaderControlText(context, '作用于书源导入', TYPE_READER_REPLACE_RETAINED_EDITOR_FLAG_LABEL,
    Math.max(1, width - 24 - 44 - 10), 'wrap');
  const editorBack = measureReaderControlText(context, '返回', TYPE_READER_REPLACE_RETAINED_TEMPORARY_OVERLAY_BACK, width - 24);
  if (editorFlag === undefined || editorBack === undefined) return undefined;
  const toolbarLabels: string[] = ['新增规则', '导入', '导出'];
  const weights: number[] = [100.66, 96.67, 96.67];
  const toolbarIconWidth = 20;
  const toolbarIconLabelGap = 6;
  const toolbarHorizontalBorder = 2 * TOK_BORDER_W;
  const toolbarLabelChrome = toolbarIconWidth + toolbarIconLabelGap + toolbarHorizontalBorder;
  let toolbarHeight = 40; let toolbarFits = true;
  for (let i = 0; i < toolbarLabels.length; i++) {
    const text = measureReaderControlText(context, toolbarLabels[i], TYPE_READER_REPLACE_RETAINED_TOOLBAR_BUTTON_LABEL,
      Math.max(1, (width - 28 - 16) * weights[i] / 294 - toolbarLabelChrome));
    if (text === undefined) return undefined;
    toolbarHeight = Math.max(toolbarHeight, text.heightVp + 12); toolbarFits = toolbarFits && text.fitsWidth;
  }
  // Keep all three original Native buttons; only their finite row allocation changes.
  const columns = toolbarFits ? 3 : 1;
  if (!toolbarFits) {
    toolbarFits = true;
    for (let i = 0; i < toolbarLabels.length; i++) {
      const text = measureReaderControlText(context, toolbarLabels[i], TYPE_READER_REPLACE_RETAINED_TOOLBAR_BUTTON_LABEL,
        Math.max(1, width - 28 - toolbarLabelChrome));
      if (text === undefined) return undefined;
      toolbarHeight = Math.max(toolbarHeight, text.heightVp + 12); toolbarFits = toolbarFits && text.fitsWidth;
    }
  }
  const actionLabels = full ? ['预览当前章节已保存规则', recoveryLabel || '核对原规则操作', '确认删除', '选择文件并导入', '重试预览'] : ['预览效果', '完整管理', recoveryLabel || '核对原规则操作'];
  let actionHeight = 28;
  for (let i = 0; i < actionLabels.length; i++) {
    const constraint = !full && i < 2 ? (width - 35.1 - 6) / 2 - 12 : listWidth - 12;
    const text = measureReaderControlText(context, actionLabels[i], TYPE_READER_REPLACE_RETAINED_TEXT_ACTION_LABEL, Math.max(1, constraint), 'wrap');
    if (text === undefined) return undefined;
    actionHeight = Math.max(actionHeight, text.heightVp);
  }
  const editorBackHeight = Math.max(44, editorBack.heightVp + 10);
  const editorBackWidth = Math.max(44, editorBack.singleLineWidthVp + 12);
  const headerBodyWidth = Math.max(1, width - 24);
  const cancelWidth = Math.max(1, (headerBodyWidth - 8) / 2);
  const cancel = measureReaderControlText(context, '取消', TYPE_READER_REPLACE_RETAINED_TEXT_ACTION_LABEL,
    Math.max(1, cancelWidth - 12), 'wrap');
  const titleRole = TYPE_READER_REPLACE_RETAINED_TEMPORARY_OVERLAY_VALUE;
  const titleStyle = new ReaderTextStyle(titleRole.fontFamily, titleRole.fontWeight, titleRole.fontSizeFp,
    undefined, undefined, titleRole.scalePolicy, titleRole.source);
  const title = measureReaderControlText(context, headerTitle, titleStyle,
    editorOpen ? Math.max(1, headerBodyWidth - editorBackWidth - 8) : cancelWidth, 'wrap');
  if (cancel === undefined || title === undefined) return undefined;
  const editorHeaderHeight = Math.max(44, title.heightVp, editorOpen ? editorBackHeight : cancel.heightVp + 10);
  if (full && !editorOpen) actionHeight = Math.max(actionHeight, cancel.heightVp + 10);
  const nameHeight = Math.max(17, name.heightVp);
  const metaHeight = Math.max(34, pattern.heightVp + meta.heightVp + 4);
  return { width, nameHeight, metaHeight, actionHeight,
    editorFlagHeight: Math.max(44, editorFlag.heightVp + 12), editorHeaderHeight,
    editorBackHeight, editorBackWidth,
    rowHeight: full ? Math.max(77, 11 + nameHeight + 4 + metaHeight + TOK_BORDER_W * 2) :
      Math.max(28, nameHeight + TOK_BORDER_W * 2),
    backHeight: Math.max(24, back.heightVp + 8), backWidth: Math.max(51, 11 + 5 + back.singleLineWidthVp + 8),
    toolbarColumns: columns, toolbarCellHeight: toolbarHeight,
    statusHeight: Math.max(76, status.heightVp + actionHeight + 4), fits: (full ? toolbarFits : true) && back.fitsWidth };
}
