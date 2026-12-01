import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import type { SearchOperationFacts } from '../presentation/SearchPresentation';
import { bookTitleAuthorKey, type BookAuthorIdentityProof } from '../../../app/library/BookAuthorMetadata';
import { SearchResultProjection } from '../presentation/SearchResultProjection';
import { SEARCH_RESULT_GEOMETRY } from './SearchResultGeometry';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { ReaderFrameStyle } from '../../../ui/layout/ReaderFrameStyle';
import { ReaderScrollLayout, readerScrollLayout, readerScrollEndOffset, readerScrollStartOffset } from '../../../ui/layout/ReaderScrollLayout';
import { ReaderLibrarySearchModel } from '../presentation/ReaderLibrarySearchModel';
import { SearchViewState, type SearchContentType } from '../presentation/SearchViewState';
import { SearchPublication } from '../presentation/SearchPublication';
import type { SearchPresentation } from '../presentation/SearchPresentation';
import type { SearchBook } from '../application/SearchGateway';
import type { ShelfBook } from '../../../app/ReaderCoreGateway';
import { readerMediaIdentity } from '../../source/application/ReaderSourceCategory';
import { ReaderOverlayChromeLease, ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { type SheetSpecId } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { readerFloatingBarBottomInset } from '../../../ui/layout/ReaderFloatingBarMetrics';
import { registerReaderFonts } from '../../../ui/foundation/ReaderFonts';
import { readerSearchControlHeight } from '../../../ui/foundation/ReaderSearchControlGeometry';
import { SurfaceHorizontalFrame } from '../../../ui/layout/SurfaceHorizontalGeometry';
import { ReaderPageScaffold } from '../../../ui/layout/ReaderPageScaffold';
import { ReaderMeasurementStore } from '../../../ui/layout/ReaderMeasurements';
import { ReaderPageGeometry } from '../../../ui/layout/ReaderPageGeometry';
import { SearchHeaderSpec, searchHeaderSpec } from '../../../ui/foundation/ReaderHeaderSpecs';
import {
  SearchBookGroup, SearchLayoutFrame, SearchResultDataSource,
  type SearchNativePanel, type SearchNoticeFacts, type SearchPageEvidence,
  type SearchPanelKind, type SearchProjectionEvidence, type SearchVerificationProjection,
} from './SearchResultDataSource';
import { SearchResultCard } from './SearchResultCard';
import {
  SEARCH_LOCAL_SCOPE, buildSearchFilterAppliedEvidence, buildSearchPageProjectionEvidence,
  resolveSearchContentFrame, resolveSearchFrameStyle, resolveSearchPageGeometry,
  resolveSearchPanelChromeStyle, resolveSearchSheetWidth, searchCaptureNoticeFacts,
  searchFailureMessage, searchFailureTitle, searchFilteredEmptyMessage, searchHasActiveRequest,
  searchHasIncompleteSources, searchHasSession, searchIncompleteMessage, searchIsStoppedEmpty,
  searchIsSweeping, searchNoticeFactsMatch, searchNoticeMessageText, searchNoticeRetryKindFor,
  searchOperationFacts, searchProgressFraction, searchProgressText, searchProjectionVerificationState,
  searchSourceRequiredReason, searchStatusColor, searchStatusLabel,
} from './SearchPageModel';
import {
  bindSearchSurfaceModel, handleResultScrollIndex, handleSearchListScrollStop,
  handleSearchListTouch, handleSearchListWillScroll, publishSearchSurfaceModel,
  rememberSearchAnchorNeighbors, restoreSearchClosedPanelFocus, restoreSearchResultFocus,
  saveSearchScrollAnchor, scheduleDeferredSearchResults, scheduleMoreSearchResults,
  scheduleSearchScrollRestore, searchResultNativeIndex,
  type SearchPageScrollPort, type SearchPageSurfacePort,
} from './SearchPageScrollHost';
import {
  SearchEmptyStateView, SearchErrorStateView, SearchMainNoticesView,
  SearchResultSheetsView, SearchSourceLoadErrorView, SearchSourceRequiredView,
} from './SearchPageStateViews';


/**
 * Figma-backed Book Search for `11 · Search`:
 * `2635:58749`(Phone) / `2635:59195`(Tablet) Initial, `2635:58809` Loading,
 * `2635:58985` Results, `2635:59076` Empty, `2635:59138` Error.
 *
 * This is a presentation component. It consumes characterized page state and
 * emits user intents; it never creates a Core runtime or parses Core protocol.
 */
@Component
export struct SearchPage {
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';

  @StorageProp('readerWindowMetricsRevision') private readerWindowMetricsRevision: number = 0;
  @Prop @Watch('acceptPublication') publicationRevision: number = 0;
  publication: SearchPublication = new SearchPublication();
  // @State observes the top-level reference without @Prop's recursive copy.
  // Status Builders receive native dependency updates; nested immutable books
  // retain their identities for the incremental projection.
  @State private presentation: SearchPresentation = { kind: 'initial', history: [] };
  private shelfBooks: ShelfBook[] = [];
  /** The retained query owns filter selections and the saved result anchor. */
  viewState: SearchViewState = new SearchViewState();
  private resultScroller: Scroller = new Scroller();
  private restoreKey: string = '';
  private restoreOffset: number = 0;
  private restoreItemY: number = 0;
  private scrollRestored: boolean = false;
  @State private retainedViewportPending: boolean = false;
  private viewStateRevision: number = -1;
  @Prop expandedLayout: boolean;
  @Prop reduceMotion: boolean = false;
  @Prop @Watch('presentationVisibilityChanged') presented: boolean = true;
  @Prop @Watch('externalHeaderChanged') externalHeaderHeight: number = 0;
  /** Optional persistent surface; the query page remains the business owner. */
  surfaceModel: ReaderLibrarySearchModel | undefined = undefined;
  private surfaceOwner: number = 0;
  /** Host checks the captured route, generation, mount, runtime and search host. */
  isPresentationCurrent: () => boolean = (): boolean => true;
  isPresentationVisible: () => boolean = (): boolean => true;
  private readonly headerSpec: SearchHeaderSpec = searchHeaderSpec();
  @State private measurementRevision: number = 0;
  private readonly measurements: ReaderMeasurementStore = new ReaderMeasurementStore();
  @State private filtersExpanded: boolean = false;
  @State private filterSheetIdentity: string = '';
  private filterGeneration: number = 0;
  @State private taskStatusExpanded: boolean = false;
  @State private taskSheetIdentity: string = '';
  private taskStatusGeneration: number = 0;
  private lastOpenedPanel: SearchPanelKind | undefined = undefined;
  private nativePanel: SearchNativePanel | undefined = undefined;
  private nativePanelChromeLease: ReaderOverlayChromeLease | undefined = undefined;
  private pendingPanelFocus: string = '';
  private pendingResultFocus: string = '';
  private queryAtMount: number = -1;
  private startPositionedQuery: number = -1;
  private headerAnchorPending: boolean = false;
  private headerAnchorInset: number = 0;
  @State private spinnerRunKey: number = 0;
  onBack: () => void = (): void => {};
  /**
   * `scopeSourceIds` is undefined for the all-sources scope; an explicit array
   * restricts the sweep to those sources (ACQ-02). Callers forwarding the
   * intent must pass it through to the orchestrator verbatim.
   */
  onSearch: (keyword: string, scopeSourceIds?: string[]) => void =
    (_keyword: string, _scopeSourceIds?: string[]): void => {};
  /** Stop the live sweep, keeping whatever partial results already landed. */
  onStop: () => void = (): void => {};
  onClearHistory: () => void = (): void => {};
  onRetryHistory: () => void = (): void => {};
  onDeleteHistory: (keyword: string) => void = (_keyword: string): void => {};
  onSelectResult: (book: SearchBook, variants: SearchBook[], displayCoverUrl?: string, focusKey?: string) => void =
    (_book: SearchBook, _variants: SearchBook[]): void => {};
  onVisibleGroups: (groups: SearchBook[][]) => void = (_groups: SearchBook[][]): void => {};
  private visibleStart: number = 0;
  private visibleEnd: number = 0;
  private warmupGroups: SearchBook[][] = [];
  onRetry: () => void = (): void => {};
  onNeedMore: () => void = (): void => {};
  private moreResultsQueued: boolean = false;
  onManageSources: () => void = (): void => {};
  @State keyword: string = '';
  @State private focusInputOnAppear: boolean = false;
  // Product result categories filter one session; changing a chip never
  // starts another network sweep.
  @State selectedGroupName: string = '全部';
  @State private selectedContentType: SearchContentType = '全部类型';
  @State private visibleGroups: SearchBookGroup[] = [];
  private acceptedVisibleGroups: SearchBookGroup[] | undefined = undefined;
  private resultDataSource: SearchResultDataSource = new SearchResultDataSource();
  private groupedCategory: string = '';
  private groupedContentType: string = '';
  private groupedResultsCache: SearchBookGroup[] = [];
  private resultProjection: SearchResultProjection | undefined = undefined;
  private projectedGroups: Map<string, SearchBookGroup> = new Map();
  private projectedGroupKeys: string[] = [];
  private projectedGroupIndexes: Map<string, number> = new Map();
  private changedGroupKeys: Set<string> = new Set();
  private pageEpoch: number = 0;
  private listEpoch: number = 0;
  private restoreEpoch: number = 0;
  private pageMounted: boolean = false;
  private listMounted: boolean = false;
  private restoreCancelled: boolean = false;
  private userInteracting: boolean = false;
  private userScrolling: boolean = false;
  private restoreScheduled: boolean = false;
  private resultsDeferred: boolean = false;
  private resultFlushEpoch: number = 0;
  @State private displayIdleRevision: number = 0;
  @State private resultNoticeFacts: SearchNoticeFacts | undefined = undefined;
  private observedProjection: SearchProjectionEvidence | undefined;
  private observedPagePublication: number = -1;
  private readonly scrollPort: SearchPageScrollPort = {
    uiContext: (): UIContext => this.getUIContext(), scroller: (): Scroller => this.resultScroller,
    viewState: (): SearchViewState => this.viewState, presentation: (): SearchPresentation => this.presentation,
    visibleGroups: (): SearchBookGroup[] => this.visibleGroups, ownsPageQuery: (): boolean => this.ownsPageQuery(),
    ownsList: (): boolean => this.ownsList(), pageInputCurrent: (): boolean => this.pageInputCurrent(),
    isPresentationVisible: (): boolean => this.isPresentationVisible(),
    searchPanelOwnsInput: (): boolean => this.searchPanelOwnsInput(),
    retainedViewportPending: (): boolean => this.retainedViewportPending,
    setRetainedViewportPending: (pending: boolean): void => { this.retainedViewportPending = pending; },
    headerAnchorPending: (): boolean => this.headerAnchorPending, userScrolling: (): boolean => this.userScrolling,
    scrollRestored: (): boolean => this.scrollRestored,
    setScrollRestored: (restored: boolean): void => { this.scrollRestored = restored; },
    restoreCancelled: (): boolean => this.restoreCancelled,
    setRestoreCancelled: (cancelled: boolean): void => { this.restoreCancelled = cancelled; },
    restoreScheduled: (): boolean => this.restoreScheduled,
    setRestoreScheduled: (scheduled: boolean): void => { this.restoreScheduled = scheduled; },
    restoreEpoch: (): number => this.restoreEpoch, advanceRestoreEpoch: (): number => ++this.restoreEpoch,
    pageEpoch: (): number => this.pageEpoch, listEpoch: (): number => this.listEpoch,
    restoreKey: (): string => this.restoreKey, restoreOffset: (): number => this.restoreOffset,
    restoreItemY: (): number => this.restoreItemY, startPositionedQuery: (): number => this.startPositionedQuery,
    setStartPositionedQuery: (revision: number): void => { this.startPositionedQuery = revision; },
    moreResultsQueued: (): boolean => this.moreResultsQueued,
    setMoreResultsQueued: (queued: boolean): void => { this.moreResultsQueued = queued; },
    visibleStart: (): number => this.visibleStart, visibleEnd: (): number => this.visibleEnd,
    pendingPanelFocus: (): string => this.pendingPanelFocus,
    setPendingPanelFocus: (focus: string): void => { this.pendingPanelFocus = focus; },
    pendingResultFocus: (): string => this.pendingResultFocus,
    setPendingResultFocus: (focus: string): void => { this.pendingResultFocus = focus; },
    lastOpenedPanel: (): SearchPanelKind | undefined => this.lastOpenedPanel,
    clearLastOpenedPanel: (): void => { this.lastOpenedPanel = undefined; },
    panelIdentity: (kind: SearchPanelKind): string =>
      kind === 'filter' ? this.filterPresentationIdentity() : this.taskStatusIdentity(),
    panelTriggerFocusId: (kind: SearchPanelKind): string => this.panelTriggerFocusId(kind),
    searchContentStartInset: (): number => this.searchContentStartInset(),
    searchContentEndInset: (): number => this.searchContentEndInset(),
    resultGroupKey: (group: SearchBookGroup): string => this.resultGroupKey(group.book),
    resultFocusId: (key: string): string => this.resultFocusId(key), resultViewportId: (): string => this.resultViewportId(),
    publishVisibleGroups: (start: number, end: number): void => this.publishVisibleGroups(start, end),
    requestMoreResults: (): void => this.requestMoreResults(),
    observePageAnchor: (action: string): void => this.observePageAnchor(action),
  };
  private readonly surfacePort: SearchPageSurfacePort = {
    scrollPort: (): SearchPageScrollPort => this.scrollPort, surfaceModel: (): ReaderLibrarySearchModel | undefined => this.surfaceModel,
    publication: (): SearchPublication => this.publication, publicationRevision: (): number => this.publicationRevision,
    surfaceOwner: (): number => this.surfaceOwner, setSurfaceOwner: (owner: number): void => { this.surfaceOwner = owner; },
    ownsSurface: (): boolean => this.ownsSurface(), surfaceInputCurrent: (): boolean => this.surfaceInputCurrent(),
    keyword: (): string => this.keyword, setKeyword: (keyword: string): void => { this.keyword = keyword; },
    hasActiveSearchRequest: (): boolean => this.hasActiveSearchRequest(), hasSearchSession: (): boolean => this.hasSearchSession(),
    canSubmit: (): boolean => this.canSubmit(), focusInputOnAppear: (): boolean => this.focusInputOnAppear,
    spinnerRunKey: (): number => this.spinnerRunKey, searchProgressText: (): string => this.searchProgressText(),
    filtersExpanded: (): boolean => this.filtersExpanded, taskStatusExpanded: (): boolean => this.taskStatusExpanded,
    filterIdentity: (): string => this.filterPresentationIdentity(), taskIdentity: (): string => this.taskStatusIdentity(),
    dismissTaskStatus: (identity: string): void => this.dismissTaskStatus(identity),
    dismissSearchFilters: (identity: string): void => this.dismissSearchFilters(identity),
    cancelSearchFocusRestore: (): void => this.cancelSearchFocusRestore(),
    pageEvidence: (): SearchPageEvidence => this.pageEvidence(), observePageAction: (action: string): void => this.observePageAction(action),
    submitSearch: (keyword?: string): void => this.submitSearch(keyword), onStop: (): void => this.onStop(),
    onClearHistory: (): void => this.onClearHistory(), onRetryHistory: (): void => this.onRetryHistory(),
    onDeleteHistory: (keyword: string): void => this.onDeleteHistory(keyword),
    pageMounted: (): boolean => this.pageMounted, userInteracting: (): boolean => this.userInteracting,
    setUserInteracting: (active: boolean): void => { this.userInteracting = active; },
    setUserScrolling: (scrolling: boolean): void => { this.userScrolling = scrolling; },
    resultsDeferred: (): boolean => this.resultsDeferred,
    setResultsDeferred: (deferred: boolean): void => { this.resultsDeferred = deferred; },
    advanceResultFlushEpoch: (): number => ++this.resultFlushEpoch, currentResultFlushEpoch: (): number => this.resultFlushEpoch,
    advanceDisplayIdleRevision: (): void => { this.displayIdleRevision += 1; },
    refreshVisibleResults: (): void => this.refreshVisibleResults(),
  };

  private acceptPublication(): void {
    if (!this.ownsPageQuery()) return;
    this.presentation = this.publication.presentationAt(this.publicationRevision);
    this.shelfBooks = this.publication.shelfAt(this.publicationRevision);
    this.refreshVisibleResults();
    this.publishSurface();
    if (this.surfaceModel?.verification !== undefined) this.observeResultProjection();
  }

  aboutToAppear(): void {
    this.pageMounted = true;
    this.observedProjection = undefined;
    this.observedPagePublication = -1;
    this.pageEpoch = ++this.viewState.pageRevision;
    this.queryAtMount = this.viewState.revision;
    this.startPositionedQuery = -1;
    this.restoreCancelled = false;
    registerReaderFonts(this.getUIContext().getFont());
    this.restoreKey = this.viewState.anchorKey;
    this.restoreOffset = this.viewState.anchorOffset;
    this.restoreItemY = this.viewState.anchorItemY;
    this.retainedViewportPending = !this.viewState.anchorAtStart &&
      (this.restoreKey.length > 0 || Math.abs(this.restoreOffset) > .5);
    this.scrollRestored = false;
    this.selectedGroupName = this.viewState.category;
    this.selectedContentType = this.viewState.contentType;
    this.retirePanelScope();
    this.pendingResultFocus = this.viewState.takeReturningResult();
    this.focusInputOnAppear = this.viewState.consumeInputFocusRequest();
    this.keyword = this.viewState.keywordDraft;
    this.acceptPublication();
    this.bindSurface();
    if (this.surfaceModel?.verification !== undefined) this.observeResultProjection();
    if (this.pendingResultFocus.length > 0 && !this.hasSearchSession())
      this.restoreResultFocus((): boolean => this.ownsPageQuery());
  }

  aboutToDisappear(): void {
    const current = this.ownsPageQuery();
    this.surfaceModel?.release(this.surfaceOwner);
    const verification = this.surfaceModel?.verification;
    if (verification?.enabled() === true && this.surfaceOwner > 0) {
      const evidence = this.pageEvidence();
      evidence.released = !this.surfaceModel?.owns(this.surfaceOwner);
      verification.emit('search-page-owner-released', 'business', evidence);
    }
    if (current) this.rememberAnchorNeighbors();
    this.taskStatusGeneration += 1;
    this.retirePanelScope();
    this.pageMounted = false;
    this.listMounted = false;
    this.retainedViewportPending = false;
    this.scrollRestored = false;
    this.headerAnchorPending = false;
    this.restoreEpoch += 1;
    this.restoreScheduled = false;
    this.resultsDeferred = false;
    this.resultNoticeFacts = undefined;
    this.resultFlushEpoch += 1;
    this.userInteracting = false;
    this.userScrolling = false;
    if (current) this.onVisibleGroups([]);
  }

  private presentationVisibilityChanged(): void {
    if (!this.ownsPageQuery()) return;
    this.onVisibleGroups(this.warmupGroups);
    if (!this.presented) {
      this.retirePanelScope();
      this.userInteracting = false;
      this.userScrolling = false;
      this.scheduleDeferredResults();
      return;
    }
    // The mounted list already owns its viewport. Consume the return focus
    // separately, without replaying the mount-time scroll or paper mask.
    const returning = this.viewState.takeReturningResult();
    if (returning.length > 0) {
      this.pendingResultFocus = returning;
      if (!this.hasSearchSession() || (this.ownsList() && this.scrollRestored)) {
        this.restoreResultFocus((): boolean => this.pageInputCurrent());
      }
    }
    this.scheduleMoreResults();
  }

  private ownsPageQuery(): boolean {
    return this.pageMounted && this.isPresentationCurrent() && this.pageEpoch === this.viewState.pageRevision &&
      this.queryAtMount === this.viewState.revision;
  }

  private ownsSurface(): boolean {
    return this.ownsPageQuery() && this.surfaceModel?.owns(this.surfaceOwner) === true &&
      this.surfaceModel?.interactive === true;
  }

  private resultProjectionState(): SearchVerificationProjection {
    return searchProjectionVerificationState(this.presentation);
  }

  private observeResultProjection(): void {
    const verification = this.surfaceModel?.verification;
    if (verification === undefined || !verification.enabled() || !this.surfaceInputCurrent()) return;
    const state = this.resultProjectionState();
    const searchActive = this.hasActiveSearchRequest();
    const previous = this.observedProjection;
    if (this.observedPagePublication !== this.publicationRevision) {
      this.observedPagePublication = this.publicationRevision;
      this.observePageProjection();
    }
    // Result publications can update the native list while the sweep continues.
    if (previous !== undefined && previous.state === state && previous.searchActive === searchActive &&
      (state === 'pending' || previous.publicationRevision === this.publicationRevision)) return;
    const facts: SearchProjectionEvidence = { queryRevision: this.queryAtMount, publicationRevision: this.publicationRevision,
      owner: this.surfaceOwner, page: this.pageEpoch, state: state, searchActive: searchActive, viewportId: this.resultViewportId() };
    this.observedProjection = facts;
    verification.emit('search-result-projection', 'business', facts);
  }

  private pageEvidence(): SearchPageEvidence {
    return { queryRevision: this.queryAtMount, owner: this.surfaceOwner, page: this.pageEpoch };
  }

  private observePageProjection(): void {
    const verification = this.surfaceModel?.verification;
    if (verification?.enabled() !== true) return;
    const evidence = buildSearchPageProjectionEvidence(
      this.pageEvidence(), this.presentation, this.publicationRevision,
      this.resultViewportId(), this.visibleGroups.length,
      this.publication.entrySourceReadAt(this.publicationRevision),
    );
    verification.emit('search-page-projection', 'business', evidence);
  }

  private observePageAction(action: string, panel?: SearchPanelKind): void {
    const verification = this.surfaceModel?.verification;
    if (verification?.enabled() !== true) return;
    const evidence = this.pageEvidence();
    evidence.action = action;
    evidence.panel = panel;
    evidence.operationGeneration = this.operation()?.generation;
    evidence.resultCount = this.presentation.kind === 'results' ? this.presentation.results.length : 0;
    verification.emit('search-page-action', 'business', evidence);
  }

  private observePageAnchor(action: string): void {
    const verification = this.surfaceModel?.verification;
    if (verification?.enabled() !== true) return;
    const view = this.viewState, evidence = this.pageEvidence();
    evidence.action = action;
    evidence.anchorIndex = view.anchorIndex;
    evidence.anchorOffset = view.anchorOffset;
    evidence.anchorItemY = view.anchorItemY;
    evidence.anchorAtStart = view.anchorAtStart;
    evidence.anchorMatchesRestore = this.restoreKey.length > 0 && view.anchorKey === view.resolveKey(this.restoreKey);
    verification.emit('search-page-anchor', 'business', evidence);
  }

  private pageInputCurrent(): boolean {
    return this.ownsPageQuery() && this.isPresentationVisible();
  }

  private surfaceInputCurrent(): boolean {
    return this.ownsSurface() && this.isPresentationVisible();
  }

  private bindSurface(): void {
    bindSearchSurfaceModel(this.surfacePort);
  }

  private publishSurface(): void {
    publishSearchSurfaceModel(this.surfacePort);
  }

  private ownsList(): boolean { return this.ownsPageQuery() && this.listMounted; }

  private publishVisibleGroups(start: number = this.visibleStart, end: number = this.visibleEnd): void {
    this.visibleStart = Math.max(0, start);
    this.visibleEnd = Math.max(-1, end);
    this.scheduleMoreResults();
    const groups = this.presentation.kind !== 'results' || this.presentation.stopped === true ||
      this.visibleEnd < this.visibleStart ? [] :
      this.visibleGroups.slice(this.visibleStart, Math.min(this.visibleEnd + 1, this.visibleStart + 6))
        .filter((group: SearchBookGroup): boolean => group.book.sourceId !== 'local')
        .map((group: SearchBookGroup): SearchBook[] => group.variants);
    if (groups.length === this.warmupGroups.length && groups.every((group: SearchBook[], i: number): boolean =>
      group.length === this.warmupGroups[i].length && group.every((book: SearchBook, j: number): boolean =>
        book === this.warmupGroups[i][j]))) return;
    this.warmupGroups = groups;
    this.onVisibleGroups(groups);
  }

  private frameStyle(): ReaderFrameStyle {
    return resolveSearchFrameStyle(this.appThemeScheme);
  }

  private sourceRecoveryVisible(): boolean {
    return this.presentation.kind === 'sourceRequired' || this.presentation.kind === 'sourceLoadError';
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      ReaderPageScaffold({
        // Only the rounded card paints the header. A solid search host also
        // paints its side/bottom gutters beyond that card's visible border.
        frameStyle: this.frameStyle(),
        headerVisible: false,
        transparentContent: true,
        geometry: this.pageGeometry(),
        content: (): void => { this.stateContent(); },
      });
      SearchResultSheetsView({
        appThemeScheme: this.appThemeScheme,
        reduceMotion: this.reduceMotion,
        filterSheetIdentity: this.filterSheetIdentity,
        filtersExpanded: this.filtersExpanded,
        filterSheetWidth: this.resultSheetWidth('search-result-filter'),
        filterIdentity: this.filterPresentationIdentity(),
        selectedGroupName: this.selectedGroupName,
        selectedContentType: this.selectedContentType,
        taskSheetIdentity: this.taskSheetIdentity,
        taskStatusExpanded: this.taskStatusExpanded,
        taskSheetWidth: this.resultSheetWidth('search-task-status'),
        taskIdentity: this.taskStatusIdentity(),
        progressText: this.displayedSearchNoticeFacts().progressText,
        searching: this.displayedSearchNoticeFacts().searching,
        partialText: this.displayedSearchNoticeFacts().partialText,
        failed: this.displayedSearchNoticeFacts().failed,
        skipped: this.displayedSearchNoticeFacts().skipped,
        failedText: this.searchNoticeText('failed'),
        skippedText: this.searchNoticeText('skipped'),
        canRetry: this.hasSearchNoticeRetry(),
        retryIdentity: this.searchNoticeActionKey(this.searchNoticeRetryKind()),
        onOpenFilter: (identity: string): void => this.acceptNativePanel('filter', identity),
        onDismissFilter: (identity: string): void => this.dismissSearchFilters(identity),
        onClosedFilter: (identity: string): void => {
          if (identity !== this.filterSheetIdentity) return;
          this.dismissSearchFilters(identity);
          this.filterSheetIdentity = '';
          this.finishNativePanel('filter', identity);
        },
        onResetFilters: (identity: string): void => this.resetSearchFilters(identity),
        onSelectGroup: (value: string, identity: string): void => {
          if (!this.acceptsFilter(identity) || this.selectedGroupName === value) return;
          this.selectGroup(value);
          if (this.surfaceModel?.verification?.enabled() === true) this.observeFilterApplied('scope', identity);
        },
        onSelectType: (value: SearchContentType, identity: string): void => {
          if (this.acceptsFilter(identity)) this.selectContentType(value);
        },
        onOpenTask: (identity: string): void => this.acceptNativePanel('task', identity),
        onDismissTask: (identity: string): void => this.dismissTaskStatus(identity),
        onClosedTask: (identity: string): void => {
          if (identity !== this.taskSheetIdentity) return;
          this.dismissTaskStatus(identity);
          this.taskSheetIdentity = '';
          this.finishNativePanel('task', identity);
        },
        onRetryTask: (identity: string, retryIdentity: string): void => this.retryTaskStatus(identity, retryIdentity),
      });
    }.width('100%').height('100%').hitTestBehavior(HitTestMode.Transparent);
  }

  private resultSheetWidth(id: SheetSpecId): number {
    this.readerWindowMetricsRevision;
    return resolveSearchSheetWidth(id, ReaderWindowCoordinator.metrics());
  }

  private filterPresentationIdentity(): string {
    return `${this.pageEpoch}:${this.viewState.revision}:${this.filterGeneration}`;
  }

  private acceptsFilter(identity: string): boolean {
    return this.pageInputCurrent() && this.filtersExpanded && identity === this.filterPresentationIdentity();
  }

  private dismissSearchFilters(identity: string): void {
    if (!this.ownsPageQuery() || !this.filtersExpanded || identity !== this.filterPresentationIdentity()) return;
    this.filtersExpanded = false;
    this.publishSurfacePanelInput();
  }

  private toggleSearchFilters(identity: string, wasExpanded: boolean): void {
    if (!this.pageInputCurrent() || !this.ownsList() || this.retainedViewportPending || identity !== this.filterPresentationIdentity() ||
      wasExpanded !== this.filtersExpanded) return;
    if (wasExpanded) {
      this.dismissSearchFilters(identity);
      return;
    }
    if (this.searchPanelOwnsInput()) return;
    this.cancelSearchFocusRestore();
    this.filterGeneration += 1;
    this.lastOpenedPanel = 'filter';
    this.filterSheetIdentity = this.filterPresentationIdentity();
    this.filtersExpanded = true;
    this.publishSurfacePanelInput();
  }

  private resetSearchFilters(identity: string): void {
    if (!this.acceptsFilter(identity) || !this.hasSearchFilters()) return;
    this.resetSelectedFilters();
    if (this.surfaceModel?.verification?.enabled() === true) this.observeFilterApplied('reset',identity);
  }

  private hasSearchFilters(): boolean {
    return this.selectedGroupName !== '全部' || this.selectedContentType !== '全部类型';
  }

  private acceptsEmptyFilterReset(): boolean {
    return this.pageInputCurrent() && this.ownsList() && !this.retainedViewportPending && !this.searchPanelOwnsInput() &&
      this.presentation.kind === 'results' && this.visibleGroups.length === 0 && this.hasSearchFilters();
  }

  private resetEmptySearchFilters(revision: number): void {
    if (revision === this.viewState.revision && this.acceptsEmptyFilterReset()) this.resetSelectedFilters();
  }

  private resetSelectedFilters(): void {
    this.selectedGroupName = '全部'; this.selectedContentType = '全部类型';
    this.viewState.category = '全部'; this.viewState.contentType = '全部类型';
    this.resetFilteredResults();
  }

  private observeFilterApplied(action: 'scope' | 'reset', identity: string): void {
    const verification = this.surfaceModel?.verification;
    const operation = this.operation();
    if (verification === undefined || !this.ownsSurface() || this.nativePanel?.kind !== 'filter' ||
      this.nativePanel.identity !== identity || this.presentation.kind !== 'results' || operation === undefined) return;
    const observation = buildSearchFilterAppliedEvidence(
      this.pageEvidence(), this.filterGeneration, operation.generation, this.resultViewportId(),
      action, this.selectedGroupName, this.selectedContentType, this.presentation.results.length, this.visibleGroups.length,
    );
    verification.emit('search-filter-applied', 'business', observation);
  }

  private taskStatusIdentity(): string {
    return `${this.pageEpoch}:${this.viewState.revision}:${this.taskStatusGeneration}`;
  }
  private acceptsTaskStatus(identity: string): boolean {
    return this.pageInputCurrent() && this.taskStatusExpanded && identity === this.taskStatusIdentity();
  }
  private dismissTaskStatus(identity: string): void {
    if (!this.ownsPageQuery() || !this.taskStatusExpanded || identity !== this.taskStatusIdentity()) return;
    this.taskStatusExpanded = false;
    this.publishSurfacePanelInput();
  }
  private toggleTaskStatus(identity: string, wasExpanded: boolean): void {
    if (!this.pageInputCurrent() || !this.ownsList() || this.retainedViewportPending || identity !== this.taskStatusIdentity() ||
      wasExpanded !== this.taskStatusExpanded) return;
    if (wasExpanded) {
      this.dismissTaskStatus(identity);
      return;
    }
    if (this.searchPanelOwnsInput()) return;
    this.cancelSearchFocusRestore();
    this.taskStatusGeneration += 1;
    this.lastOpenedPanel = 'task';
    this.taskSheetIdentity = this.taskStatusIdentity();
    this.taskStatusExpanded = true;
    this.publishSurfacePanelInput();
  }

  private retirePanelScope(): void {
    this.cancelSearchFocusRestore();
    const panel = this.nativePanel;
    if (panel !== undefined) this.releaseNativePanelChrome(panel.kind, panel.identity);
    this.nativePanel = undefined;
    this.lastOpenedPanel = undefined;
    this.filtersExpanded = false;
    this.taskStatusExpanded = false;
    this.filterSheetIdentity = '';
    this.taskSheetIdentity = '';
    this.publishSurfacePanelInput();
  }

  private searchPanelOwnsInput(): boolean {
    return this.filtersExpanded || this.taskStatusExpanded || this.nativePanel !== undefined ||
      this.filterSheetIdentity.length > 0 || this.taskSheetIdentity.length > 0;
  }

  private publishSurfacePanelInput(): void {
    const model = this.surfaceModel;
    if (model !== undefined && this.ownsSurface()) model.panelOwnsInput = this.searchPanelOwnsInput();
  }

  private acceptNativePanel(kind: SearchPanelKind, identity: string): void {
    if (!this.ownsList() || this.nativePanel !== undefined || this.lastOpenedPanel !== kind ||
      identity !== (kind === 'filter' ? this.filterPresentationIdentity() : this.taskStatusIdentity())) return;
    const chromeClaimed = kind === 'filter' ? this.acceptsFilter(identity) : this.acceptsTaskStatus(identity);
    this.nativePanel = { kind, identity, chromeClaimed };
    this.publishSurfacePanelInput();
    if (!chromeClaimed) return;
    this.observePageAction('panel-open', kind);
    const style = resolveSearchPanelChromeStyle(kind === 'filter' ? 'search-result-filter' : 'search-task-status', this.appThemeScheme);
    const nextLease = ReaderWindowCoordinator.acquireAppOverlayChrome(`search-panel:${kind}:${identity}`, style, {
      owner: 'search-panel',
      routeGeneration: this.pageEpoch,
      mountId: identity,
      accepts: (): boolean => this.ownsList() && this.nativePanel?.kind === kind && this.nativePanel?.identity === identity,
    });
    const previousLease = this.nativePanelChromeLease;
    this.nativePanelChromeLease = nextLease;
    previousLease?.release();
  }

  private releaseNativePanelChrome(kind: SearchPanelKind, identity: string): void {
    const panel = this.nativePanel;
    if (panel === undefined || panel.kind !== kind || panel.identity !== identity || !panel.chromeClaimed) return;
    panel.chromeClaimed = false;
    const lease = this.nativePanelChromeLease;
    this.nativePanelChromeLease = undefined;
    lease?.release();
  }

  private finishNativePanel(kind: SearchPanelKind, identity: string): void {
    if (this.nativePanel?.kind === kind && this.nativePanel.identity === identity) {
      this.releaseNativePanelChrome(kind, identity);
      this.nativePanel = undefined;
      this.publishSurfacePanelInput();
      this.observePageAction('panel-dismiss', kind);
    }
    this.restoreClosedPanelFocus(kind, identity);
  }

  private panelTriggerFocusId(kind: SearchPanelKind): string {
    return `reader-search-${kind}:${this.pageEpoch}:${this.viewState.revision}`;
  }

  private cancelSearchFocusRestore(): void {
    this.pendingPanelFocus = '';
    this.pendingResultFocus = '';
  }

  private restoreClosedPanelFocus(kind: SearchPanelKind, identity: string): void {
    restoreSearchClosedPanelFocus(this.scrollPort, kind, identity);
  }

  private acceptSearchHeaderHeight(height: number, presentedKey: number): void {
    if (!this.ownsPageQuery() || presentedKey !== this.searchHeaderMeasurementKey() || !Number.isFinite(height) || height <= 0) return;
    const previous = this.measurements.readForGeneration('search:header', presentedKey, this.externalHeaderHeight);
    if (this.measurements.record('search:header', height, presentedKey)) this.measurementRevision += 1;
    if (this.headerAnchorPending) {
      const delta = height - this.headerAnchorInset;
      this.restoreItemY += delta;
      if (this.restoreKey.length === 0 && !this.viewState.anchorAtStart) this.restoreOffset -= delta;
      this.headerAnchorPending = false;
      if (this.viewState.anchorAtStart) this.startPositionedQuery = -1;
      this.scheduleScrollRestore();
    } else if (this.ownsList() && this.viewState.anchorAtStart && Math.abs(height - previous) > .5 &&
      !this.userInteracting && !this.userScrolling) {
      this.startPositionedQuery = -1;
      this.restoreCancelled = false;
      this.scheduleScrollRestore();
    }
  }

  private hasSearchSession(): boolean {
    return searchHasSession(this.presentation);
  }

  private searchSummaryHeight(): number {
    return this.headerSpec.summaryHeight(this.searchSummaryStacked(), this.searchFontScale());
  }

  private searchSummaryStacked(): boolean {
    // Window/font changes may reflow the summary; progress/count updates may
    // not. At large accessibility sizes give both original labels a full row.
    return this.headerSpec.summaryStacked(this.searchResultWidth() - SEARCH_RESULT_GEOMETRY.filterActionSize, this.searchFontScale());
  }

  private searchHeaderMeasurementKey(): number {
    // Keep delayed loading/old-window receipts out of the current header.
    // The window owner advances its revision for width and font changes.
    const structure = this.hasSearchSession() ? 1 : 0;
    return Math.max(0, this.readerWindowMetricsRevision) * 8 + (this.expandedLayout ? 4 : 0) + structure;
  }

  private resolvedHeaderHeight(): number {
    return Number.isFinite(this.externalHeaderHeight) && this.externalHeaderHeight > 0 ? this.externalHeaderHeight : 0;
  }

  private externalHeaderChanged(): void {
    if (this.ownsPageQuery() && Number.isFinite(this.externalHeaderHeight) && this.externalHeaderHeight > 0) {
      this.acceptSearchHeaderHeight(this.externalHeaderHeight, this.searchHeaderMeasurementKey());
    }
  }

  private pageGeometry(): ReaderPageGeometry {
    return resolveSearchPageGeometry(
      ReaderWindowCoordinator.metrics(), this.measurementRevision,
      this.resolvedHeaderHeight(), this.searchBottomInset(),
    );
  }

  private scrollLayout(): ReaderScrollLayout {
    return readerScrollLayout(this.pageGeometry(), { mode: 'contentOffset' });
  }

  private searchContentStartInset(): number {
    return this.scrollLayout().startInset;
  }

  private searchContentEndInset(): number {
    return this.scrollLayout().endInset;
  }

  private searchFontScale(): number {
    const scale = this.readerWindowMetricsRevision < 0 ? 1 : ReaderWindowCoordinator.metrics().systemFontScale;
    return Number.isFinite(scale) && scale > 0 ? scale : 1;
  }

  private searchOuterInset(): number { return SEARCH_RESULT_GEOMETRY.outerInset; }

  private searchResultWidth(): number { return Math.max(0, this.contentFrame().width - 2 * this.searchOuterInset()); }

  private searchControlHeight(): number { return readerSearchControlHeight(this.searchFontScale()); }

  private searchBottomInset(minimum: number = 20): number {
    if (this.readerWindowMetricsRevision < 0) { return minimum; }
    return readerFloatingBarBottomInset(ReaderWindowCoordinator.metrics(), minimum);
  }

  private operation(): SearchOperationFacts | undefined {
    return searchOperationFacts(this.presentation);
  }

  private retryOperation(): void {
    if (!this.pageInputCurrent()) return;
    const operation = this.operation();
    const rerunsEmpty = this.presentation.kind === 'empty' && operation?.fact === 'empty';
    if (operation !== undefined && !operation.canRetry && !rerunsEmpty) return;
    this.observePageAction(this.presentation.kind === 'sourceLoadError' ? 'retry-source-load' : 'retry');
    this.onRetry();
  }

  private isSweeping(): boolean {
    return searchIsSweeping(this.presentation);
  }

  private hasActiveSearchRequest(): boolean {
    return searchHasActiveRequest(this.presentation);
  }

  /** The pill is the stop control while sweeping and always active there. */
  private canSubmit(): boolean {
    if (this.hasActiveSearchRequest()) {
      return true;
    }
    return this.keyword.trim().length > 0;
  }

  /** Reads the presentation directly so minimal-update re-render tracks it. */
  private isStoppedEmpty(): boolean {
    return searchIsStoppedEmpty(this.presentation);
  }

  private submitSearch(value: string = this.keyword): void {
    if (!this.pageInputCurrent() || this.presentation.kind === 'loading') return;
    const keyword = value.trim();
    // A result filter is local to its query. The admitted Host resets it.
    if (keyword.length > 0) this.onSearch(keyword);
  }

  private selectGroup(name: string): void {
    if (!this.pageInputCurrent() || this.selectedGroupName === name) return;
    this.selectedGroupName = name;
    this.viewState.category = name;
    this.resetFilteredResults();
  }

  private resetFilteredResults(): void {
    this.cancelSearchFocusRestore();
    this.userInteracting = false;
    this.userScrolling = false;
    this.resultFlushEpoch += 1;
    this.restoreEpoch += 1;
    this.restoreCancelled = false;
    this.restoreScheduled = false;
    this.viewState.anchorKey = '';
    this.viewState.anchorOffset = 0;
    this.viewState.anchorIndex = 0;
    this.viewState.anchorItemY = 0;
    this.viewState.anchorAtStart = true;
    this.startPositionedQuery = -1;
    this.restoreKey = ''; this.restoreOffset = 0; this.restoreItemY = 0;
    this.viewState.anchorNeighbors = []; this.scrollRestored = false;
    this.retainedViewportPending = false;
    this.resultScroller.scrollEdge(Edge.Top);
    this.refreshVisibleResults();
    this.scheduleScrollRestore();
  }

  private selectContentType(contentType: SearchContentType): void {
    if (!this.pageInputCurrent() || this.selectedContentType === contentType) return;
    this.selectedContentType = contentType;
    this.viewState.contentType = contentType;
    // Reuse scope navigation/anchor handling without changing the query run.
    this.resetFilteredResults();
  }

  private filteredEmptyMessage(): string {
    return searchFilteredEmptyMessage(this.presentation, this.selectedGroupName, this.selectedContentType);
  }

  @Builder
  private stateContent() {
    if (this.hasSearchSession()) {
      Stack() { this.resultsContent(); }
        .width('100%').height('100%')
        .id(this.surfaceModel?.verification === undefined ? '' : `reader-bookshelf-search-${this.resultProjectionState()}`)
        .backgroundColor(this.retainedViewportPending ? readerAppColor('TOK_PAPER', this.appThemeScheme) : Color.Transparent);
    } else if (this.presentation.kind === 'initial') {
      Blank().width('100%').height(0);
    } else if (this.presentation.kind === 'sourceRequired' || this.presentation.kind === 'sourceLoadError') {
      Scroll() {
        Column() {
          Column({ space: 0 }) {
            if (this.presentation.kind === 'sourceRequired') {
              SearchSourceRequiredView({
                appThemeScheme: this.appThemeScheme,
                reason: this.sourceRequiredReason(),
                verificationEnabled: this.surfaceModel?.verification?.enabled() === true,
                onManageSources: (): void => {
                  if (this.pageInputCurrent() && this.presentation.kind === 'sourceRequired') this.onManageSources();
                },
                onBack: (): void => {
                  if (this.pageInputCurrent() && this.sourceRecoveryVisible()) this.onBack();
                },
              });
            } else {
              SearchSourceLoadErrorView({
                appThemeScheme: this.appThemeScheme,
                verificationEnabled: this.surfaceModel?.verification?.enabled() === true,
                onRetry: (): void => {
                  if (this.pageInputCurrent() && this.presentation.kind === 'sourceLoadError') this.retryOperation();
                },
                onBack: (): void => {
                  if (this.pageInputCurrent() && this.sourceRecoveryVisible()) this.onBack();
                },
              });
            }
          }.width(this.searchResultWidth() > 0 ? this.searchResultWidth() : '100%')
            .alignItems(HorizontalAlign.Center)
            .padding({ top: this.presentation.kind === 'sourceLoadError' ? 96 : 50, bottom: 40 })
            .backgroundColor(readerAppColor('TOK_PAPER', this.appThemeScheme));
        }.width('100%').padding({ top: this.searchContentStartInset() }).alignItems(HorizontalAlign.Center);
      }.width('100%').height('100%').align(Alignment.TopStart).scrollBar(BarState.Off)
        .id(this.surfaceModel?.verification?.enabled() === true ? `reader-bookshelf-search-${this.presentation.kind}` : '')
        .hitTestBehavior(HitTestMode.Transparent);
    }
  }

  private sourceRequiredReason(): string {
    return searchSourceRequiredReason(this.presentation);
  }

  @Builder
  private loadingContent() {
    // Waiting feedback already belongs to the progress row and stop actor.
    // Keep the same List without introducing a second loading panel.
    Blank().width('100%').height(0);
  }

  private refreshVisibleResults(): void {
    if (!this.ownsPageQuery()) return;
    this.spinnerRunKey = this.viewState.revision;
    if (this.viewStateRevision !== this.viewState.revision) {
      if (this.viewStateRevision >= 0) this.retainedViewportPending = false;
      this.resultsDeferred = false;
      this.resultFlushEpoch += 1;
      this.userInteracting = false;
      this.userScrolling = false;
      this.viewStateRevision = this.viewState.revision;
      this.selectedGroupName = this.viewState.category;
      this.selectedContentType = this.viewState.contentType;
      this.keyword = this.viewState.keywordDraft;
      this.restoreKey = this.viewState.anchorKey;
      this.restoreOffset = this.viewState.anchorOffset;
      this.restoreItemY = this.viewState.anchorItemY;
      this.scrollRestored = false;
      this.restoreEpoch += 1;
      this.restoreCancelled = false;
      this.resultProjection = undefined;
      this.projectedGroups = new Map();
    }
    // Keep only the latest immutable publication while a finger or an inertial
    // scroll owns the list. Projection's missed-delta path reconstructs it.
    if (this.presentation.kind === 'results' && (this.userInteracting || this.userScrolling)) {
      const membership = this.resultProjection?.updateRetainedMembership(this.shelfBooks);
      membership?.forEach((inBookshelf: boolean, key: string): void => {
        const group = this.projectedGroups.get(key);
        if (group !== undefined) group.inBookshelf = inBookshelf;
        this.resultDataSource.updateShelfMembership(key, inBookshelf);
      });
      this.resultsDeferred = true;
      return;
    }
    this.resultsDeferred = false;
    this.acceptResultNoticeFacts();
    // API 23 can retain Repeat rows after replacement even with a state
    // array. Notify a lazy data source explicitly, as Source Management does.
    if (this.presentation.kind !== 'results') this.changedGroupKeys = new Set();
    const groups = this.presentation.kind === 'results'
      ? this.groupResults(this.presentation.results) : [];
    if (this.acceptedVisibleGroups !== groups || (this.changedGroupKeys?.size ?? 0) > 0) {
      if (this.listMounted && this.scrollRestored) {
        this.saveScrollAnchor();
        if (this.acceptedVisibleGroups !== groups) this.rememberAnchorNeighbors();
        this.restoreKey = this.viewState.anchorKey;
        this.restoreItemY = this.viewState.anchorItemY;
        this.restoreOffset = this.viewState.anchorOffset;
      }
      this.visibleGroups = groups;
      this.acceptedVisibleGroups = groups;
      this.listEpoch = (this.listEpoch ?? 0) + 1;
      this.viewState.listRevision = this.listEpoch;
      this.restoreEpoch = (this.restoreEpoch ?? 0) + 1;
      this.restoreScheduled = false;
      const reordered = this.resultDataSource.replace(groups, this.changedGroupKeys);
      if (this.listMounted && !this.userInteracting && !this.userScrolling) {
        this.restoreCancelled = false;
        // Check actual layout once; non-geometric metadata never scrolls.
        if (reordered || !this.scrollRestored || (this.changedGroupKeys?.size ?? 0) > 0) this.scheduleScrollRestore();
      }
    }
    this.publishVisibleGroups();
  }

  private scheduleDeferredResults(): void {
    scheduleDeferredSearchResults(this.surfacePort);
  }

  private onListTouch(type: TouchType): void {
    handleSearchListTouch(this.surfacePort, type);
  }

  private onListScrollStop(): void {
    handleSearchListScrollStop(this.surfacePort);
  }

  private onListWillScroll(offset: number, source: ScrollSource): void {
    handleSearchListWillScroll(this.surfacePort, offset, source);
  }

  private onCardDisplayFactsChange(): void {
    if (!this.ownsList() || this.userInteracting || this.userScrolling || this.headerAnchorPending) return;
    // This callback precedes the card's next layout. Keep the current native
    // anchor while an offscreen card admits its deferred metadata dimensions.
    this.saveScrollAnchor();
    this.restoreKey = this.viewState.anchorKey;
    this.restoreItemY = this.viewState.anchorItemY;
    this.restoreOffset = this.viewState.anchorOffset;
    this.restoreCancelled = false;
    this.scheduleScrollRestore();
  }

  private searchProgressFraction(): number {
    return searchProgressFraction(this.presentation);
  }

  private searchStatusColor(): string {
    return searchStatusColor(this.presentation, this.appThemeScheme, this.captureSearchNoticeFacts());
  }

  private searchStatusLabel(): string {
    return searchStatusLabel(this.presentation, this.captureSearchNoticeFacts());
  }

  private searchProgressText(): string {
    return searchProgressText(this.presentation);
  }

  private hasDisplayedSearchNotice(kind: string): boolean {
    return searchNoticeFactsMatch(this.displayedSearchNoticeFacts(), kind);
  }

  private captureSearchNoticeFacts(): SearchNoticeFacts {
    return searchCaptureNoticeFacts(this.presentation, this.viewState.revision);
  }

  private displayedSearchNoticeFacts(): SearchNoticeFacts {
    const retained = this.resultNoticeFacts;
    if (this.presentation.kind === 'results' && retained?.queryRevision === this.viewState.revision) return retained;
    return this.captureSearchNoticeFacts();
  }

  private acceptResultNoticeFacts(): void {
    if (this.presentation.kind !== 'results') {
      if (this.resultNoticeFacts !== undefined) this.resultNoticeFacts = undefined;
      return;
    }
    const next = this.captureSearchNoticeFacts();
    const previous = this.resultNoticeFacts;
    const sameQuery = previous?.queryRevision === next.queryRevision;
    const sameText = sameQuery && previous?.progressText === next.progressText && previous?.searching === next.searching &&
      previous?.partial === next.partial && previous?.partialText === next.partialText &&
      previous?.failed === next.failed && previous?.skipped === next.skipped;
    if (sameText && previous?.canRetry === next.canRetry && previous?.operationGeneration === next.operationGeneration) return;
    // This executes only after the list's existing interaction freeze admits
    // the latest publication. Capture geometry before the prefix can reflow.
    if (sameQuery && !sameText) this.onCardDisplayFactsChange();
    this.resultNoticeFacts = next;
  }

  private hasAnySearchNotice(): boolean {
    return this.hasDisplayedSearchNotice('partial') || this.hasDisplayedSearchNotice('failed') || this.hasDisplayedSearchNotice('skipped');
  }

  private searchNoticeText(kind: string): string {
    return searchNoticeMessageText(this.displayedSearchNoticeFacts(), kind);
  }

  private searchNoticeActionEnabled(kind: string): boolean {
    const displayed = this.displayedSearchNoticeFacts();
    const current = this.captureSearchNoticeFacts();
    if (displayed.queryRevision !== current.queryRevision || displayed.operationGeneration !== current.operationGeneration) return false;
    const available = searchNoticeFactsMatch(current, kind);
    return available && !this.hasActiveSearchRequest() && current.canRetry;
  }

  private searchNoticeRetryKind(): string {
    return searchNoticeRetryKindFor(this.displayedSearchNoticeFacts());
  }

  private searchNoticeOffersRetry(kind: string): boolean {
    const facts = this.displayedSearchNoticeFacts();
    return kind.length > 0 && kind === this.searchNoticeRetryKind() && !facts.searching &&
      facts.canRetry && this.searchNoticeActionEnabled(kind);
  }

  private hasSearchNoticeRetry(): boolean {
    return this.searchNoticeOffersRetry(this.searchNoticeRetryKind());
  }

  private retryTaskStatus(identity: string, retryIdentity: string): void {
    if (!this.acceptsTaskStatus(identity)) return;
    const kind = this.searchNoticeRetryKind();
    if (retryIdentity !== this.searchNoticeActionKey(kind) || !this.searchNoticeOffersRetry(kind)) return;
    this.retryOperation();
  }

  private searchNoticeActionKey(kind: string): string {
    const facts = this.displayedSearchNoticeFacts();
    return `${this.pageEpoch}:${facts.queryRevision}:${facts.operationGeneration}:${kind}`;
  }

  // ArkUI does not track mutable @Builder value parameters. Read state at
  // the consuming nodes so category changes and stop both update in place.
  @Builder
  private resultsContent() {
        List({ scroller: this.resultScroller }) {
          // The permanent result header is native index zero in every state.
          ListItem() {
            SearchMainNoticesView({
              appThemeScheme: this.appThemeScheme,
              resultCount: this.presentation.kind === 'results' ? this.visibleGroups.length : 0,
              summaryHeight: this.searchSummaryHeight(),
              summaryStacked: this.searchSummaryStacked(),
              fontScale: this.searchFontScale(),
              progressFraction: this.searchProgressFraction(),
              filtersExpanded: this.filtersExpanded,
              filterIdentity: this.filterPresentationIdentity(),
              filterFocusId: this.panelTriggerFocusId('filter'),
              selectedGroupName: this.selectedGroupName,
              selectedContentType: this.selectedContentType,
              taskStatusExpanded: this.taskStatusExpanded,
              taskIdentity: this.taskStatusIdentity(),
              taskFocusId: this.panelTriggerFocusId('task'),
              triggerWidth: this.searchResultWidth(),
              progressText: this.displayedSearchNoticeFacts().progressText,
              statusLabel: this.searchStatusLabel(),
              partialText: this.displayedSearchNoticeFacts().partialText,
              failed: this.displayedSearchNoticeFacts().failed,
              skipped: this.displayedSearchNoticeFacts().skipped,
              onToggleFilter: (identity: string, expanded: boolean): void => this.toggleSearchFilters(identity, expanded),
              onToggleTask: (identity: string, expanded: boolean): void => this.toggleTaskStatus(identity, expanded),
            });
          }.id('search-main-notices');
          if (this.presentation.kind === 'loading') {
            ListItem() { this.loadingContent(); }
          } else if (this.presentation.kind === 'empty') {
            ListItem() {
              SearchEmptyStateView({
                appThemeScheme: this.appThemeScheme,
                keyword: this.presentation.kind === 'empty' ? this.presentation.keyword : '',
                searchedSourceCount: this.presentation.kind === 'empty' ? this.presentation.searchedSourceCount : 0,
                stoppedEmpty: this.isStoppedEmpty(),
                incomplete: searchHasIncompleteSources(this.presentation),
                incompleteMessage: searchIncompleteMessage(this.presentation),
                bottomInset: this.searchBottomInset(40),
                verificationEnabled: this.surfaceModel?.verification?.enabled() === true,
                showRetry: !this.hasSearchNoticeRetry(),
                onManageSources: (): void => this.onManageSources(),
                onRetry: (): void => this.retryOperation(),
              });
            }
          } else if (this.presentation.kind === 'error') {
            ListItem() {
              SearchErrorStateView({
                appThemeScheme: this.appThemeScheme,
                title: searchFailureTitle(this.presentation),
                message: searchFailureMessage(this.presentation, this.hasAnySearchNotice()),
                bottomInset: this.searchBottomInset(40),
                verificationEnabled: this.surfaceModel?.verification?.enabled() === true,
                showRetry: !this.hasSearchNoticeRetry(),
                canRetry: this.operation()?.canRetry !== false,
                onRetry: (): void => this.retryOperation(),
                onManageSources: (): void => this.onManageSources(),
              });
            }
          } else if (this.visibleGroups.length === 0) {
            ListItem() {
              ReaderPageState({ message: this.filteredEmptyMessage(), actionLabel: this.hasSearchFilters() ? '重置筛选' : '',
                actionEnabled: this.acceptsEmptyFilterReset(), actionGeneration: this.viewState.revision,
                onAction: (revision: number): void => this.resetEmptySearchFilters(revision) }).id('reader-search-filtered-empty');
            }
          }
          LazyForEach(this.resultDataSource, (group: SearchBookGroup) => {
            ListItem() {
              SearchResultCard({ group: group, viewState: this.viewState, queryRevision: this.viewState.revision,
                displayIdleRevision: this.displayIdleRevision, reduceMotion: this.reduceMotion,
                expandedLayout: this.expandedLayout, cardWidth: this.searchResultWidth(),
                focusId: this.resultFocusId(this.resultGroupKey(group.book)),
                canRefreshDisplay: (): boolean => !this.userInteracting && !this.userScrolling,
                onDisplayFactsChange: (): void => this.onCardDisplayFactsChange(),
                onSelectResult: (book: SearchBook, variants: SearchBook[], displayCoverUrl?: string): void => {
                  if (!this.acceptsResultSelection(book)) return;
                  // Save while the result list still owns the route. A route
                  // change can retire it before its disappearance callback.
                  this.saveScrollAnchor();
                  this.rememberAnchorNeighbors();
                  this.observePageAnchor('detail-selection');
                  this.onSelectResult(book, variants, displayCoverUrl, this.resultGroupKey(book));
                } });
            }
          }, (group: SearchBookGroup): string =>
            this.resultGroupKey(group.book));
        }
        .width('100%')
        .height('100%')
        .id(this.resultViewportId())
        .padding({ left: this.contentFrame().left + this.searchOuterInset(),
          right: this.contentFrame().right + this.searchOuterInset() })
        .contentStartOffset(readerScrollStartOffset(this.scrollLayout()))
        .contentEndOffset(readerScrollEndOffset(this.scrollLayout()))
        .scrollBar(BarState.Off)
        .backgroundColor(readerAppColor('TOK_PAPER', this.appThemeScheme))
        .opacity(this.retainedViewportPending ? 0 : 1)
        .enabled(!this.retainedViewportPending)
        .hitTestBehavior(this.presented && !this.retainedViewportPending ? HitTestMode.Default : HitTestMode.None)
        .accessibilityLevel(this.presented && !this.retainedViewportPending ? 'auto' : 'no-hide-descendants')
        .maintainVisibleContentPosition(true)
        .onTouch((event: TouchEvent): void => this.onListTouch(event.type))
        .onKeyEvent((event: KeyEvent): void => {
          if (event.type === KeyType.Down && this.ownsList()) this.cancelSearchFocusRestore();
        })
        .onWillScroll((offset: number, _state: ScrollState, source: ScrollSource): void => this.onListWillScroll(offset, source))
        .onScrollStart((): void => { if (this.ownsList() && this.userInteracting) this.userScrolling = true; })
        .onScrollStop((): void => this.onListScrollStop())
        .onScrollIndex((start: number, end: number): void => this.onResultScrollIndex(start, end))
        .onDidScroll((): void => { if (this.ownsList() && this.scrollRestored) this.saveScrollAnchor(); })
        .onAppear((): void => {
          if (!this.ownsPageQuery()) return;
          this.listMounted = true;
          this.startPositionedQuery = -1;
          this.scheduleScrollRestore();
        })
        .onDisAppear((): void => {
          this.listMounted = false;
          this.retirePanelScope();
          this.scrollRestored = false;
          this.restoreEpoch += 1;
        })
        .onAreaChange((): void => {
          if (this.ownsList() && !this.scrollRestored) this.scheduleScrollRestore();
          this.scheduleMoreResults();
        });
  }

  private acceptsResultSelection(book: SearchBook): boolean {
    if (!this.pageInputCurrent() || !this.ownsList() || this.retainedViewportPending || this.searchPanelOwnsInput()) return false;
    const key = this.viewState.resolveKey(this.resultGroupKey(book));
    return this.visibleGroups.some((group: SearchBookGroup): boolean => this.resultGroupKey(group.book) === key);
  }

  private groupResults(results: SearchBook[]): SearchBookGroup[] {
    const keyword = this.presentation.kind === 'results' ? this.presentation.keyword : '';
    if (this.resultProjection === undefined) this.resultProjection = new SearchResultProjection();
    if (this.projectedGroups === undefined) this.projectedGroups = new Map();
    const delta = this.presentation.kind === 'results' ? this.presentation.delta : undefined;
    const update = this.resultProjection.update(results, this.shelfBooks, keyword, this.viewState, delta,
      this.viewState.anchorAtStart && !this.userInteracting && !this.userScrolling);
    this.changedGroupKeys = update.changedKeys;
    for (const key of update.changedKeys) {
      const row = update.rows.get(key);
      if (row === undefined) { this.projectedGroups.delete(key); continue; }
      const group = new SearchBookGroup(row.variants[0], 1, row.inBookshelf);
      for (let index = 1; index < row.variants.length; index++) group.admit(row.variants[index], row.inBookshelf);
      group.book = row.book;
      this.projectedGroups.set(key, group);
    }
    const contentType = this.selectedContentType ?? '全部类型';
    const categoryChanged = this.groupedCategory !== this.selectedGroupName;
    const typeChanged = this.groupedContentType !== contentType;
    if (update.orderChanged || categoryChanged || typeChanged ||
      (contentType !== '全部类型' && update.changedKeys.size > 0) || this.projectedGroupKeys === undefined) {
      this.projectedGroupKeys = update.orderedKeys.filter((key: string): boolean => {
        const book = (this.projectedGroups.get(key) as SearchBookGroup).book;
        // These are filters on admitted results. A retained or streaming
        // result keeps its origin even when the source registry changes.
        const scopeMatches = this.selectedGroupName === '全部' ||
          (this.selectedGroupName === SEARCH_LOCAL_SCOPE ? book.sourceId === 'local' : book.sourceId !== 'local');
        // Facts admitted by the gateway determine type. Unknown declarations
        // remain visible under All; titles/genres never grant type admission.
        const typeMatches = contentType === '全部类型' || (contentType === '漫画' ? book.category === 'comic' :
          book.category === 'novel' || (book.sourceId === 'local' && book.category === undefined));
        return scopeMatches && typeMatches;
      });
      this.groupedResultsCache = this.projectedGroupKeys.map((key: string): SearchBookGroup => this.projectedGroups.get(key) as SearchBookGroup);
      this.projectedGroupIndexes = new Map();
      for (let index = 0; index < this.projectedGroupKeys.length; index++) this.projectedGroupIndexes.set(this.projectedGroupKeys[index], index);
    } else {
      for (const key of update.changedKeys) {
        const index = this.projectedGroupIndexes.get(key);
        if (index !== undefined) this.groupedResultsCache[index] = this.projectedGroups.get(key) as SearchBookGroup;
      }
    }
    this.groupedCategory = this.selectedGroupName;
    this.groupedContentType = contentType;
    return this.groupedResultsCache;
  }

  private saveScrollAnchor(): void {
    saveSearchScrollAnchor(this.scrollPort);
  }

  private scheduleMoreResults(): void {
    scheduleMoreSearchResults(this.scrollPort);
  }

  private requestMoreResults(): void {
    this.observePageAction('need-more');
    this.onNeedMore();
  }

  private resultNativeIndex(bookIndex: number): number { return searchResultNativeIndex(bookIndex); }

  private onResultScrollIndex(start: number, end: number): void {
    handleResultScrollIndex(this.scrollPort, start, end);
  }

  private rememberAnchorNeighbors(): void {
    rememberSearchAnchorNeighbors(this.scrollPort);
  }

  private cancelScrollRestoreForUser(): void {
    this.restoreCancelled = true;
    this.restoreEpoch += 1;
    this.restoreScheduled = false;
    this.scrollRestored = true;
    this.retainedViewportPending = false;
  }

  private scheduleScrollRestore(attempt: number = 0): void {
    scheduleSearchScrollRestore(this.scrollPort, attempt);
  }

  private resultGroupKey(book: SearchBook): string {
    return book.sourceId === 'local' ? `local:${book.bookId}` :
      `online:${book.groupKey ?? readerMediaIdentity(book.category === 'comic',
        this.normalizedBookKey(book.title, book.author, book.authorIdentity, book.sourceRuleVersion))}`;
  }

  private resultFocusId(key: string): string {
    return 'reader-search-result:' + JSON.stringify([this.pageEpoch, this.viewState.revision, key]);
  }

  private resultViewportId(): string {
    return `reader-search-result-list:${this.pageEpoch}:${this.viewState.revision}`;
  }

  private restoreResultFocus(current: () => boolean): void {
    restoreSearchResultFocus(this.scrollPort, current);
  }

  private normalizedBookKey(title: string, author: string, proof?: BookAuthorIdentityProof, sourceVersion?: string): string {
    return bookTitleAuthorKey(title, author, proof, sourceVersion);
  }

  private contentFrame(): SurfaceHorizontalFrame {
    return resolveSearchContentFrame(this.readerWindowMetricsRevision, ReaderWindowCoordinator.metrics());
  }
}
