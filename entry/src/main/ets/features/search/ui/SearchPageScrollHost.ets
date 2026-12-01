import { LengthMetrics } from '@kit.ArkUI';
import type { UIContext } from '@ohos.arkui.UIContext';
import { READER_LIBRARY_SEARCH_BACK_FOCUS_ID, ReaderLibrarySearchModel } from '../presentation/ReaderLibrarySearchModel';
import type { SearchPresentation } from '../presentation/SearchPresentation';
import type { SearchPublication } from '../presentation/SearchPublication';
import { formatSearchInitialEmptyHint } from '../presentation/SearchSourceDisplay';
import type { SearchViewState } from '../presentation/SearchViewState';
import {
  SearchBookGroup,
  SearchLayoutFrame,
  type SearchPageEvidence,
  type SearchPanelKind,
} from './SearchResultDataSource';

export interface SearchPageScrollPort {
  readonly uiContext: () => UIContext;
  readonly scroller: () => Scroller;
  readonly viewState: () => SearchViewState;
  readonly presentation: () => SearchPresentation;
  readonly visibleGroups: () => SearchBookGroup[];
  readonly ownsPageQuery: () => boolean;
  readonly ownsList: () => boolean;
  readonly pageInputCurrent: () => boolean;
  readonly isPresentationVisible: () => boolean;
  readonly searchPanelOwnsInput: () => boolean;
  readonly retainedViewportPending: () => boolean;
  readonly setRetainedViewportPending: (pending: boolean) => void;
  readonly headerAnchorPending: () => boolean;
  readonly userScrolling: () => boolean;
  readonly scrollRestored: () => boolean;
  readonly setScrollRestored: (restored: boolean) => void;
  readonly restoreCancelled: () => boolean;
  readonly setRestoreCancelled: (cancelled: boolean) => void;
  readonly restoreScheduled: () => boolean;
  readonly setRestoreScheduled: (scheduled: boolean) => void;
  readonly restoreEpoch: () => number;
  readonly advanceRestoreEpoch: () => number;
  readonly pageEpoch: () => number;
  readonly listEpoch: () => number;
  readonly restoreKey: () => string;
  readonly restoreOffset: () => number;
  readonly restoreItemY: () => number;
  readonly startPositionedQuery: () => number;
  readonly setStartPositionedQuery: (revision: number) => void;
  readonly moreResultsQueued: () => boolean;
  readonly setMoreResultsQueued: (queued: boolean) => void;
  readonly visibleStart: () => number;
  readonly visibleEnd: () => number;
  readonly pendingPanelFocus: () => string;
  readonly setPendingPanelFocus: (focus: string) => void;
  readonly pendingResultFocus: () => string;
  readonly setPendingResultFocus: (focus: string) => void;
  readonly lastOpenedPanel: () => SearchPanelKind | undefined;
  readonly clearLastOpenedPanel: () => void;
  readonly panelIdentity: (kind: SearchPanelKind) => string;
  readonly panelTriggerFocusId: (kind: SearchPanelKind) => string;
  readonly searchContentStartInset: () => number;
  readonly searchContentEndInset: () => number;
  readonly resultGroupKey: (group: SearchBookGroup) => string;
  readonly resultFocusId: (key: string) => string;
  readonly resultViewportId: () => string;
  readonly publishVisibleGroups: (start: number, end: number) => void;
  readonly requestMoreResults: () => void;
  readonly observePageAnchor: (action: string) => void;
}

export function searchResultNativeIndex(bookIndex: number): number {
  return bookIndex + 1;
}

export function restoreSearchClosedPanelFocus(port: SearchPageScrollPort, kind: SearchPanelKind, identity: string): void {
  const matchingPanel = (): boolean => !port.searchPanelOwnsInput() && identity === port.panelIdentity(kind);
  const current = (): boolean => port.pageInputCurrent() && port.ownsList() && !port.retainedViewportPending() &&
    AppStorage.get<boolean>('readerAppForeground') !== false && matchingPanel();
  if (port.lastOpenedPanel() !== kind || !matchingPanel()) return;
  port.clearLastOpenedPanel();
  if (!current()) return;
  const focus = `${kind}:${identity}`;
  port.setPendingPanelFocus(focus);
  try {
    const context = port.uiContext();
    context.postFrameCallback(new SearchLayoutFrame(context, (): void => {
      if (port.pendingPanelFocus() !== focus) return;
      port.setPendingPanelFocus('');
      port.setPendingResultFocus('');
      if (!current()) return;
      try {
        const controller = port.uiContext().getFocusController();
        try { controller.requestFocus(port.panelTriggerFocusId(kind)); }
        catch (_unavailableTrigger) { controller.requestFocus(READER_LIBRARY_SEARCH_BACK_FOCUS_ID); }
      } catch (_unavailableFocus) { /* Focus controller is unavailable once the search page detaches; panel focus restore is best-effort. */ }
    }));
  } catch (_unmounted) {
    port.setPendingPanelFocus('');
    port.setPendingResultFocus('');
  }
}

export function saveSearchScrollAnchor(port: SearchPageScrollPort): void {
  if (!port.ownsList() || !port.scrollRestored() || port.headerAnchorPending()) return;
  const view = port.viewState();
  const scroller = port.scroller();
  try {
    const offset = scroller.currentOffset().yOffset;
    if (!Number.isFinite(offset)) return;
    view.anchorOffset = offset;
  } catch (_error) { return; }
  try {
    const prefix = scroller.getItemRect(0);
    if (Number.isFinite(prefix.y) && prefix.height > 0) {
      view.anchorAtStart = prefix.y >= port.searchContentStartInset() - .5;
    }
  } catch (_error) {
    if (port.userScrolling()) view.anchorAtStart = false;
  }
  if (view.anchorKey.length === 0) return;
  try { view.anchorItemY = scroller.getItemRect(searchResultNativeIndex(view.anchorIndex)).y; }
  catch (_error) { /* A lazy row can be between layout passes. */ }
}

export function scheduleMoreSearchResults(port: SearchPageScrollPort): void {
  const groups = port.visibleGroups();
  if (port.moreResultsQueued() || !port.ownsPageQuery() || (!port.ownsList() && groups.length > 0)) return;
  const revision = port.viewState().revision;
  port.setMoreResultsQueued(true);
  void Promise.resolve().then((): void => {
    port.setMoreResultsQueued(false);
    const state = port.presentation();
    const currentGroups = port.visibleGroups();
    if (!port.ownsPageQuery() || (!port.ownsList() && currentGroups.length > 0) || !port.isPresentationVisible() ||
      revision !== port.viewState().revision || state.kind !== 'results' || state.searching || state.stopped ||
      state.hasMoreSources !== true) return;
    if (currentGroups.length === 0) { port.requestMoreResults(); return; }
    const start = port.visibleStart();
    const end = port.visibleEnd();
    const visibleCount = Math.max(1, end - start + 1);
    if (end + Math.max(2, visibleCount) >= currentGroups.length - 1) { port.requestMoreResults(); return; }
    try {
      const last = port.scroller().getItemRect(searchResultNativeIndex(currentGroups.length - 1));
      const viewport = port.uiContext().getComponentUtils().getRectangleById(port.resultViewportId());
      const height = port.uiContext().px2vp(viewport.size.height);
      if (height > 0 && last.height > 0 && last.y < height) port.requestMoreResults();
    } catch (_) { /* Result rect may not be laid out yet; onScrollIndex will request more results later. */ }
  });
}

export function handleResultScrollIndex(port: SearchPageScrollPort, start: number, end: number): void {
  if (!port.ownsList()) return;
  port.publishVisibleGroups(Math.max(0, start - 1), end - 1);
  if (!port.scrollRestored()) return;
  const view = port.viewState();
  if (start === 0 || port.scroller().currentOffset().yOffset <= .5) {
    view.anchorKey = '';
    view.anchorIndex = 0;
    view.anchorItemY = 0;
    view.anchorNeighbors = [];
    saveSearchScrollAnchor(port);
    return;
  }
  const index = start - 1;
  view.anchorAtStart = false;
  const group = port.visibleGroups()[index];
  if (group === undefined) return;
  view.anchorIndex = index;
  view.anchorKey = port.resultGroupKey(group);
  saveSearchScrollAnchor(port);
}

export function rememberSearchAnchorNeighbors(port: SearchPageScrollPort): void {
  if (!port.ownsPageQuery()) return;
  const view = port.viewState();
  const groups = port.visibleGroups();
  const index = groups.findIndex((group: SearchBookGroup): boolean => port.resultGroupKey(group) === view.anchorKey);
  if (index < 0) return;
  const neighbors: string[] = [];
  for (let distance = 1; distance < groups.length; distance++) {
    if (index + distance < groups.length) neighbors.push(port.resultGroupKey(groups[index + distance]));
    if (index - distance >= 0) neighbors.push(port.resultGroupKey(groups[index - distance]));
  }
  view.anchorNeighbors = neighbors;
}

function restoreMeasuredSearchAnchor(port: SearchPageScrollPort, index: number, key: string): boolean {
  try {
    const scroller = port.scroller();
    const rect = scroller.getItemRect(searchResultNativeIndex(index));
    if (!Number.isFinite(rect.y) || !Number.isFinite(rect.height) || rect.height <= 0) return false;
    const offset = Math.max(1 - rect.height, Math.min(port.searchContentStartInset(), port.restoreItemY()));
    const displacement = rect.y - offset;
    if (Math.abs(displacement) > .5) scroller.scrollBy(0, displacement);
    port.viewState().anchorKey = key;
    port.viewState().anchorIndex = index;
    return true;
  } catch (_error) { return false; }
}

export function restoreSearchResultFocus(port: SearchPageScrollPort, current: () => boolean): void {
  const key = port.pendingResultFocus();
  try {
    const context = port.uiContext();
    context.postFrameCallback(new SearchLayoutFrame(context, (): void => {
      if (port.pendingResultFocus() !== key || !current()) return;
      port.setPendingResultFocus('');
      if (!port.pageInputCurrent() || port.searchPanelOwnsInput()) return;
      const resolved = port.viewState().resolveKey(key);
      try {
        const ui = port.uiContext();
        const controller = ui.getFocusController();
        const index = port.visibleGroups().findIndex((group: SearchBookGroup): boolean => port.resultGroupKey(group) === resolved);
        if (index >= 0) {
          try {
            const target = port.resultFocusId(resolved);
            if (ui.getFrameNodeById(target) !== null) {
              const row = port.scroller().getItemRect(searchResultNativeIndex(index));
              const viewport = ui.getComponentUtils().getRectangleById(port.resultViewportId());
              const top = port.searchContentStartInset();
              const bottom = ui.px2vp(viewport.size.height) - port.searchContentEndInset();
              if (Number.isFinite(row.y) && Number.isFinite(row.height) && row.height > 0 && Number.isFinite(bottom) &&
                bottom > top && row.y + row.height > top && row.y < bottom) {
                controller.requestFocus(target);
                return;
              }
            }
          } catch (_unavailableResult) { /* Result row not laid out; fall through to focusing the back button. */ }
        }
        controller.requestFocus(READER_LIBRARY_SEARCH_BACK_FOCUS_ID);
      } catch (_unavailableFocus) { /* Focus controller is unavailable once the search page detaches; focus restore is best-effort. */ }
    }));
  } catch (_unmounted) { port.setPendingResultFocus(''); }
}

function finishSearchScrollRestore(port: SearchPageScrollPort, current: () => boolean, waitForLayout: boolean = false): void {
  const publish = (): void => {
    if (!current()) return;
    port.setRestoreScheduled(false);
    port.setScrollRestored(true);
    port.setRetainedViewportPending(false);
    saveSearchScrollAnchor(port);
    port.observePageAnchor('anchor-restored');
    if (port.pendingResultFocus().length > 0) restoreSearchResultFocus(port, current);
  };
  if (port.retainedViewportPending() && waitForLayout) {
    const context = port.uiContext();
    context.postFrameCallback(new SearchLayoutFrame(context, publish));
  } else {
    publish();
  }
}

export function scheduleSearchScrollRestore(port: SearchPageScrollPort, attempt: number = 0): void {
  if (!port.ownsList() || port.headerAnchorPending() || port.restoreCancelled() || port.restoreScheduled()) return;
  port.setScrollRestored(false);
  port.setRestoreScheduled(true);
  const restore = port.advanceRestoreEpoch();
  const page = port.pageEpoch();
  const list = port.listEpoch();
  const query = port.viewState().revision;
  const current = (): boolean => port.ownsList() && !port.restoreCancelled() &&
    restore === port.restoreEpoch() && page === port.pageEpoch() && page === port.viewState().pageRevision &&
    list === port.listEpoch() && query === port.viewState().revision;
  const context = port.uiContext();
  context.postFrameCallback(new SearchLayoutFrame(context, (): void => {
    if (!current()) return;
    const view = port.viewState();
    const groups = port.visibleGroups();
    const restoreKey = port.restoreKey();
    let key = view.resolveKey(restoreKey);
    let index = groups.findIndex((group: SearchBookGroup): boolean => port.resultGroupKey(group) === key);
    if (index < 0 && restoreKey.length > 0) {
      for (const neighbor of view.anchorNeighbors) {
        key = view.resolveKey(neighbor);
        index = groups.findIndex((group: SearchBookGroup): boolean => port.resultGroupKey(group) === key);
        if (index >= 0) break;
      }
    }
    if (index < 0) {
      if (view.anchorAtStart || restoreKey.length > 0) {
        if (port.startPositionedQuery() !== query) {
          port.scroller().scrollToIndex(0, false, ScrollAlign.START);
          port.setStartPositionedQuery(query);
        }
        view.anchorAtStart = true;
      } else {
        let actual = 0;
        try { actual = port.scroller().currentOffset().yOffset; } catch (_error) { /* Scroller not yet bound; offset stays 0 and restore is retried. */ }
        if (Math.abs(actual - port.restoreOffset()) > .5) {
          port.scroller().scrollTo({ xOffset: 0, yOffset: port.restoreOffset() });
        }
      }
      finishSearchScrollRestore(port, current);
      return;
    }
    if (restoreMeasuredSearchAnchor(port, index, key) || attempt >= 2) {
      finishSearchScrollRestore(port, current, attempt > 0);
      return;
    }
    if (attempt === 0) {
      const targetY = Math.min(port.searchContentStartInset(), port.restoreItemY());
      port.scroller().scrollToIndex(searchResultNativeIndex(index), false, ScrollAlign.START,
        { extraOffset: LengthMetrics.vp(port.searchContentStartInset() - targetY) });
    }
    port.setRestoreScheduled(false);
    scheduleSearchScrollRestore(port, attempt + 1);
  }));
}

let nextSearchSurfaceModelOwner: number = 0;

export interface SearchPageSurfacePort {
  readonly scrollPort: () => SearchPageScrollPort;
  readonly surfaceModel: () => ReaderLibrarySearchModel | undefined;
  readonly publication: () => SearchPublication;
  readonly publicationRevision: () => number;
  readonly surfaceOwner: () => number;
  readonly setSurfaceOwner: (owner: number) => void;
  readonly ownsSurface: () => boolean;
  readonly surfaceInputCurrent: () => boolean;
  readonly keyword: () => string;
  readonly setKeyword: (keyword: string) => void;
  readonly hasActiveSearchRequest: () => boolean;
  readonly hasSearchSession: () => boolean;
  readonly canSubmit: () => boolean;
  readonly focusInputOnAppear: () => boolean;
  readonly spinnerRunKey: () => number;
  readonly searchProgressText: () => string;
  readonly filtersExpanded: () => boolean;
  readonly taskStatusExpanded: () => boolean;
  readonly filterIdentity: () => string;
  readonly taskIdentity: () => string;
  readonly dismissTaskStatus: (identity: string) => void;
  readonly dismissSearchFilters: (identity: string) => void;
  readonly cancelSearchFocusRestore: () => void;
  readonly pageEvidence: () => SearchPageEvidence;
  readonly observePageAction: (action: string) => void;
  readonly submitSearch: (keyword?: string) => void;
  readonly onStop: () => void;
  readonly onClearHistory: () => void;
  readonly onRetryHistory: () => void;
  readonly onDeleteHistory: (keyword: string) => void;
  readonly pageMounted: () => boolean;
  readonly userInteracting: () => boolean;
  readonly setUserInteracting: (active: boolean) => void;
  readonly setUserScrolling: (scrolling: boolean) => void;
  readonly resultsDeferred: () => boolean;
  readonly setResultsDeferred: (deferred: boolean) => void;
  readonly advanceResultFlushEpoch: () => number;
  readonly currentResultFlushEpoch: () => number;
  readonly advanceDisplayIdleRevision: () => void;
  readonly refreshVisibleResults: () => void;
}

export function publishSearchSurfaceModel(port: SearchPageSurfacePort): void {
  const model = port.surfaceModel();
  if (model === undefined || port.surfaceOwner() === 0 || !port.ownsSurface()) return;
  const presentation = port.scrollPort().presentation();
  const publication = port.publication();
  const pubRev = port.publicationRevision();
  model.keyword = port.keyword();
  model.history = presentation.history ?? [];
  model.historyStatus = presentation.historyStatus;
  const entryRead = publication.entrySourceReadAt(pubRev);
  const sources = publication.sourcesAt(pubRev);
  const enabledCount = entryRead?.outcome === 'ready' && entryRead.sourceCount !== undefined ?
    entryRead.sourceCount : (sources.length > 0 ? sources.length : undefined);
  model.emptyHistoryHint = formatSearchInitialEmptyHint(enabledCount);
  model.hasSession = port.hasSearchSession();
  model.sourceRecoveryVisible = presentation.kind === 'sourceRequired' || presentation.kind === 'sourceLoadError';
  const sourceReadPending = presentation.kind === 'initial' && sources.length === 0;
  const noSources = presentation.kind === 'sourceRequired' && presentation.reason === 'noSources';
  model.setFieldKeyboardOnFocus(port.surfaceOwner(), sourceReadPending ? undefined : !noSources);
  model.sweeping = port.hasActiveSearchRequest();
  model.canSubmit = port.canSubmit();
  model.fieldSubmitEnabled = presentation.kind !== 'loading';
  model.focusOnAppear = port.focusInputOnAppear();
  model.spinnerRunKey = port.spinnerRunKey();
  model.progressText = port.searchProgressText();
}

export function bindSearchSurfaceModel(port: SearchPageSurfacePort): void {
  const model = port.surfaceModel();
  if (model === undefined) return;
  const owner = ++nextSearchSurfaceModelOwner;
  port.setSurfaceOwner(owner);
  model.claim(owner);
  model.onTemporaryBack = (): boolean => {
    if (!port.surfaceInputCurrent()) return false;
    if (port.taskStatusExpanded()) {
      port.dismissTaskStatus(port.taskIdentity());
      return true;
    }
    if (port.filtersExpanded()) {
      port.dismissSearchFilters(port.filterIdentity());
      return true;
    }
    return port.scrollPort().searchPanelOwnsInput();
  };
  model.onFieldFocused = (): void => { if (port.surfaceInputCurrent()) port.cancelSearchFocusRestore(); };
  model.onText = (value: string): void => {
    if (!port.surfaceInputCurrent()) return;
    port.setKeyword(value);
    port.scrollPort().viewState().keywordDraft = value;
    publishSearchSurfaceModel(port);
    const verification = model.verification;
    if (verification?.enabled() === true) {
      const evidence = port.pageEvidence();
      evidence.length = port.scrollPort().viewState().keywordDraft.length;
      verification.emit('search-draft-accepted', 'business', evidence);
    }
  };
  const submitOrStop = (): void => {
    if (!port.surfaceInputCurrent() || port.scrollPort().searchPanelOwnsInput()) return;
    if (port.hasActiveSearchRequest()) { port.observePageAction('stop'); port.onStop(); } else port.submitSearch();
  };
  model.onSubmit = submitOrStop;
  model.onAction = submitOrStop;
  model.onClearHistory = (): void => { if (port.surfaceInputCurrent()) port.onClearHistory(); };
  model.onRetryHistory = (): void => { if (port.surfaceInputCurrent()) port.onRetryHistory(); };
  model.onHistory = (keyword: string): void => { if (port.surfaceInputCurrent()) port.submitSearch(keyword); };
  model.onDeleteHistory = (keyword: string): void => { if (port.surfaceInputCurrent()) port.onDeleteHistory(keyword); };
  model.activate(owner);
  publishSearchSurfaceModel(port);
}

export function scheduleDeferredSearchResults(port: SearchPageSurfacePort): void {
  const scroll = port.scrollPort();
  if (!port.resultsDeferred() || !port.pageMounted() || port.userInteracting() || scroll.userScrolling()) return;
  const flush = port.advanceResultFlushEpoch();
  const page = scroll.pageEpoch();
  const query = scroll.viewState().revision;
  const context = scroll.uiContext();
  context.postFrameCallback(new SearchLayoutFrame(context, (): void => {
    if (flush !== port.currentResultFlushEpoch() || !port.pageMounted() || page !== scroll.pageEpoch() ||
      query !== scroll.viewState().revision || port.userInteracting() || scroll.userScrolling()) return;
    if (port.resultsDeferred()) port.refreshVisibleResults();
  }));
}

export function handleSearchListTouch(port: SearchPageSurfacePort, type: TouchType): void {
  const scroll = port.scrollPort();
  if (!scroll.ownsList()) return;
  if (type === TouchType.Down) {
    if (!scroll.pageInputCurrent()) return;
    port.cancelSearchFocusRestore();
    port.setUserInteracting(true);
    port.advanceResultFlushEpoch();
    scroll.setRestoreCancelled(true);
    scroll.advanceRestoreEpoch();
    scroll.setRestoreScheduled(false);
    scroll.setScrollRestored(true);
    scroll.setRetainedViewportPending(false);
  } else if (type === TouchType.Up || type === TouchType.Cancel) {
    port.setUserInteracting(false);
    scheduleDeferredSearchResults(port);
    if (!scroll.userScrolling()) port.advanceDisplayIdleRevision();
  }
}

export function handleSearchListScrollStop(port: SearchPageSurfacePort): void {
  const scroll = port.scrollPort();
  if (!scroll.ownsList()) return;
  const userScrolled = scroll.userScrolling();
  port.setUserScrolling(false);
  saveSearchScrollAnchor(scroll);
  if (userScrolled && scroll.pageInputCurrent()) scroll.observePageAnchor('user-scroll-settled');
  if (scroll.viewState().anchorAtStart) port.setResultsDeferred(true);
  scheduleDeferredSearchResults(port);
  if (!port.userInteracting()) port.advanceDisplayIdleRevision();
}

export function handleSearchListWillScroll(port: SearchPageSurfacePort, offset: number, source: ScrollSource): void {
  const scroll = port.scrollPort();
  if (!scroll.pageInputCurrent() || !scroll.ownsList()) return;
  const userInput = source === ScrollSource.DRAG || source === ScrollSource.FLING ||
    source === ScrollSource.OTHER_USER_INPUT || source === ScrollSource.SCROLL_BAR ||
    source === ScrollSource.SCROLL_BAR_FLING;
  if (!userInput || !Number.isFinite(offset) || Math.abs(offset) < .01) return;
  port.cancelSearchFocusRestore();
  if (port.filtersExpanded()) port.dismissSearchFilters(port.filterIdentity());
  port.setUserScrolling(true);
  port.advanceResultFlushEpoch();
  scroll.setRestoreCancelled(true);
  scroll.advanceRestoreEpoch();
  scroll.setRestoreScheduled(false);
  scroll.setScrollRestored(true);
  scroll.setRetainedViewportPending(false);
}
