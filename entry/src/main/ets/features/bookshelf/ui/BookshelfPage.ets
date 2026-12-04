import { READER_LAYOUT_DEBUG_BUILD } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import type { LayoutInvariantTag } from '../../../ui/layout/LayoutInvariantEvaluator';
import { ReaderDelayedRowPress, readerAnimatePress } from '../../../ui/foundation/ReaderPressMotion';
import { rememberBookCoverFailure, rememberLoadedBookCoverUrl } from '../../../app/library/BookCoverDisplay';
import { BookCoverFailureCache } from '../../../app/library/BookCoverFailureCache';
import { BookshelfListTextBudget, BookshelfListTextFrame, BOOKSHELF_LIST_COVER_WIDTH, prepareBookshelfListTextFonts } from './BookshelfGridSpec';
import { ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import { BookshelfViewModeHost, type BookshelfViewModeSnapshot } from '../application/BookshelfViewModeHost';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import { bookshelfHeaderSpec } from '../../../ui/foundation/ReaderHeaderSpecs';
import { BookshelfSectionHeader } from './BookshelfSectionHeader';
import { type BookshelfFilterDisplayState, hasActiveBookshelfFilters, normalizeBookshelfContentFilter, normalizeBookshelfSourceFilter, resolveBookshelfFilterDisplayState } from '../presentation/BookshelfFilterModel';
import { BookshelfInputAdmission } from '../presentation/BookshelfInputAdmission';
import { BookshelfViewState, type BookshelfDetailReturnFocus } from '../presentation/BookshelfViewState';
import { ReaderSurfaceRect } from '../../../ui/layout/ReaderSurfaceRect';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import type { ShelfBook } from '@reader/foundation-contracts';
import { readerMotionReducedFadeParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { TOK_SPACE_CONTROL_INLINE } from '../../../ui/foundation/ReaderTokens';
import { registerReaderShelfFonts } from '../../../ui/foundation/ReaderFonts';
import { ReaderOverlayChromeLease, ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { readerScrollEndOffset, readerScrollStartOffset } from '../../../ui/layout/ReaderScrollLayout';
import { WebDavCredentialStore } from '../../../app/services/WebDavCredentialStore';
import { BookshelfViewMotionContract, bookshelfViewMotionContract } from '../../../ui/foundation/MotionSpec';
import { DEFAULT_BOOKSHELF_VIEW, type BookshelfViewMode } from '../../../common/BookshelfViewMode';
import { bookshelfFileDropTypes, type BookshelfFileDrop } from '../application/BookshelfFileDrop';
import { dispatchBookshelfFileDrop, showBookshelfFileDropFeedback } from './BookshelfFileDropEvent';
import { BookshelfMotionFrameCallback, BookshelfRowDataSource, BookshelfRowSlot, bookshelfFileDropHint, bookshelfRowRenderKey, bookshelfRowSlotKey } from './BookshelfPageDataSource';
import { BookshelfContinueCard } from './BookshelfContinueCard';
import { projectionListDetailsWidthValue, projectionRowTopMarginForProgress, resolveBookshelfViewSwitchPlan, type BookshelfProjectionMetrics } from './BookshelfProjectionGeometry';
import { BookshelfRowSlotHost, bookshelfCardActionFocusKey } from './BookshelfRowSlotHosts';
import { BookshelfFilterSection, BookshelfFilteredEmptyCard } from './BookshelfPageFilterViews';
import { BookshelfBookActionSheetOverlay, BookshelfBookActionSession, buildBookActionChromeStyle, sameActionSheetBookTarget } from './BookshelfPageActionSheet';
import { type BookshelfViewportEnv, BookshelfProjectionMetricsCache, buildShelfProjectionRows, resolveContinueCardFontScale, resolveCurrentShelfPageGeometry, resolveShelfContentWidth, resolveShelfFirstItemPadding, resolveShelfPaneFrame, resolveShelfScrollLayout, resolveShelfWideViewport, resolveViewModeRecoveryMaxHeight, resolveBookshelfRestoreNeeded } from './BookshelfPageGeometry';
import { BookshelfContinueHeaderTracker, captureShelfViewportOp, collectVisibleReadingBooksOp, restoreShelfViewportOp } from './BookshelfPageViewportOps';
import { BookshelfFilterMotionTracker, emitViewModeFeedback, isViewModePending, loadViewModeOp, reconcileViewModeOp, resolveBookshelfViewModeRecovery, saveViewModeOp, viewModeSaveErrorMessage } from './BookshelfViewModeOps';

export { bookshelfFileDropHint };

/**
 * Figma-backed Bookshelf with the canonical Cover and List projections.
 */
@Component
export struct BookshelfPage {
  private readonly listTextBudget: BookshelfListTextBudget = new BookshelfListTextBudget();
  @State private listTextFontRevision: number = 0;
  private listTextFontGeneration: number = 0;
  private readonly transientFeedback: ReaderTransientFeedback = new ReaderTransientFeedback();
  viewState: BookshelfViewState = new BookshelfViewState();
  private readonly shelfScroller: Scroller = new Scroller();
  @State private paneWidth: number = 0;
  private viewportRestored: boolean = false;
  @State private failedCoverUrls: string[] = BookCoverFailureCache.snapshotUrls();
  private coverFailureGeneration: number = 0;
  private projectedWideLayout: boolean = false;
  private viewportRestoreGeneration: number = 0;
  private firstVisibleItem: number = 0;
  private lastVisibleItem: number = -1;
  private readonly continueTracker: BookshelfContinueHeaderTracker = new BookshelfContinueHeaderTracker();
  private readonly actionSession: BookshelfBookActionSession = new BookshelfBookActionSession();
  private readonly filterMotion: BookshelfFilterMotionTracker = new BookshelfFilterMotionTracker();
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerMangaPresentationRevision') private mangaRevision: number = 0;
  @StorageProp('readerMainViewportRevision') @Watch('onShelfViewportChanged') private mainViewportRevision: number = 0;
  @StorageProp('readerWindowMetricsRevision') @Watch('onShelfViewportChanged') private readerWindowMetricsRevision: number = 0;
  @StorageProp('readerWideNavigationRail') private wideNavigationRail: boolean = false;
  @StorageLink('readerBookshelfViewMode') private storedViewMode: string = DEFAULT_BOOKSHELF_VIEW;
  @StorageLink('readerBookshelfSelectedGroup') private storedSelectedGroup: string = '';
  @StorageLink('readerBookshelfContentFilter') @Watch('onShelfFiltersChanged') private contentFilter: string = 'all';
  @StorageLink('readerBookshelfSourceFilter') @Watch('onShelfFiltersChanged') private sourceFilter: string = 'all';
  @Prop @Watch('onBooksChanged') books: ShelfBook[];
  @Prop @Watch('onProjectionPropsChanged') serverFiltered: boolean = false;
  @Prop @Watch('onProjectionPropsChanged') projectedSourceFilter: string = 'all';
  @Prop @Watch('onProjectionPropsChanged') projectedContentFilter: string = 'all';
  @Prop @Watch('onProjectionPropsChanged') projectedBookCount: number = -1;
  @Prop @Watch('onProjectionPropsChanged') filterRefreshing: boolean = false;
  @Prop @Watch('onProjectionPropsChanged') filterFailed: boolean = false;
  @Prop noticeTopInset: number = 0;
  @State private recoveryViewportHeight: number = -1;
  @State private recoveryOriginY: number = 0;
  @Prop @Watch('onHeaderBottomChanged') headerBottom: number = bookshelfHeaderSpec().frameHeight;
  @Prop @Watch('scheduleContinueCardMeasurement') measuredFooterHeight: number = 0;
  @Prop @Watch('onScrollToTopRequested') scrollToTopToken: number = 0;
  @Prop @Watch('onShelfPresentationChanged') navigationGeneration: number = 0;
  @Prop @Watch('modeFeedback') feedbackEnabled: boolean = true;
  @Prop @Watch('resetFileDropHover') fileDropEnabled: boolean = false;
  @State private fileDropHover: boolean = false;
  @Prop unfilteredOnlineBooks: boolean = false;
  onNextPageRequested: (navigation?: number) => void = (): void => {};
  onPreviousPageRequested: (navigation?: number) => void = (): void => {};
  onFilterRequested: (readingState: string, sourceKind: string, contentKind?: string, navigation?: number) => void = (_r: string, _s: string): void => {};
  onEmptySearch: (navigation: number) => void = (_navigation: number): void => {};
  onEmptyImport: (navigation: number, focusTarget: string) => void = (_n: number, _f: string): void => {};
  onFilesDropped: (drop: BookshelfFileDrop, navigation: number) => boolean = (_d: BookshelfFileDrop, _n: number): boolean => false;
  @Prop @Watch('onContinueReadingChanged') continueReading: ShelfBook | undefined;
  @Prop continueCardSuppressed: boolean = false;
  onContinueCardRect: (rect: ReaderSurfaceRect | undefined, navigation: number, bookKey: string) => void = (_r: ReaderSurfaceRect | undefined, _n: number, _k: string): void => {};
  @Prop @Watch('onReduceMotionChanged') reduceMotion: boolean = false;
  @State private shelfPressKey: string = '';
  private readonly shelfDelayedPress: ReaderDelayedRowPress = new ReaderDelayedRowPress((key: string): void => {
    if (key.length === 0) this.shelfPressKey = '';
    else readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.shelfPressKey = key; });
  });
  onRssRequested: (navigation?: number) => void = (): void => {};
  onSettingsRequested: (navigation?: number) => void = (): void => {};
  onDiscoverRequested: (navigation?: number) => void = (): void => {};
  onBookSelected: (book: ShelfBook, navigation?: number) => void = (_book: ShelfBook): void => {};
  onVisibleBooksChanged: (books: ShelfBook[], navigation?: number) => void = (_books: ShelfBook[]): void => {};
  onHeaderScrolledChanged: (scrolled: boolean, navigation: number) => void = (_s: boolean, _n: number): void => {};
  isCurrentChromeHost: (navigation?: number) => boolean = (_navigation?: number): boolean => true;
  isCurrentShelfInput: (navigation: number) => boolean = (_navigation: number): boolean => false;
  onBookMultiSelectRequested: (book: ShelfBook, navigation?: number) => void = (_book: ShelfBook): void => {};
  onBookGroupRequested: (book: ShelfBook, navigation?: number, focusTarget?: string) => void = (_book: ShelfBook): void => {};
  onBookInfoRequested: (book: ShelfBook, navigation?: number, focus?: BookshelfDetailReturnFocus) => void = (_book: ShelfBook): void => {};
  takeDetailReturnFocus: (navigation: number) => BookshelfDetailReturnFocus | undefined = (_n: number): BookshelfDetailReturnFocus | undefined => undefined;
  onBookRemoveRequested: (book: ShelfBook, navigation?: number) => void = (_book: ShelfBook): void => {};
  @State private viewMode: BookshelfViewMode = DEFAULT_BOOKSHELF_VIEW;
  private viewSwitchRunning: boolean = false;
  @State private visualListProgress: number = DEFAULT_BOOKSHELF_VIEW === 'list' ? 1 : 0;
  @State private viewSwitchHeaderOpacity: number = 1;
  @State private viewSwitchGridContentOpacity: number = 0;
  @State private viewSwitchListContentOpacity: number = 1;
  @State private filterRowVisible: boolean = false;
  @State private filterPanelHeight: number = 0;
  @State private filterContentOpacity: number = 0;
  @State private viewModeError: string = '';
  private mounted: boolean = false;
  private readonly shelfInput: BookshelfInputAdmission = new BookshelfInputAdmission(
    (): number => this.navigationGeneration,
    (navigation: number): boolean => this.mounted && this.isCurrentShelfInput(navigation));
  private projectionQueued: boolean = false;
  private filterPublicationQueued: boolean = false;
  private projectionGeneration: number = 0;
  private visibleBookMap: Map<string, ShelfBook> = new Map();
  private visibleBookMapDirty: boolean = true;
  @State private viewModeSnapshot: BookshelfViewModeSnapshot = { canonical: undefined };
  private readonly viewModeHost: BookshelfViewModeHost = BookshelfViewModeHost.instance;
  private viewModeRevision: number = 0;
  private confirmedViewMode: BookshelfViewMode = DEFAULT_BOOKSHELF_VIEW;
  private requestedViewMode: BookshelfViewMode = DEFAULT_BOOKSHELF_VIEW;
  private viewModeReadFailed: boolean = false;
  @State private actionBook: ShelfBook | undefined = undefined;
  @State private bookActionSheetVisible: boolean = false;
  @State private actionSheetId: string = '';
  private actionSheetChromeLease: ReaderOverlayChromeLease | undefined = undefined;
  @State private visibleBookCount: number = 0;
  @State private rowCount: number = 0;
  private readonly viewMotion: BookshelfViewMotionContract = bookshelfViewMotionContract();
  private pendingViewMode: BookshelfViewMode = DEFAULT_BOOKSHELF_VIEW;
  private viewSwitchToken: number = 0;
  private viewSwitchTimer: number = -1;
  private pendingConfirmedViewModeSnapshot: BookshelfViewModeSnapshot | undefined = undefined;
  private pendingConfirmedViewModeRevision: number = -1;
  private readonly metricsCache: BookshelfProjectionMetricsCache = new BookshelfProjectionMetricsCache();
  private readonly rowDataSource: BookshelfRowDataSource = new BookshelfRowDataSource((row: ShelfBook[]): string => bookshelfRowRenderKey(row, 0));
  private readonly webDavCredentials: WebDavCredentialStore = WebDavCredentialStore.instance;
  private lastModeFeedback: string = '';
  @State private modeReconcileBusy: boolean = false;
  private previousStartInset: number = -1;
  private headerTopAlignGeneration: number = 0;

  aboutToAppear(): void {
    this.mounted = true;
    this.previousStartInset = this.shelfContentStartInset();
    this.failedCoverUrls = BookCoverFailureCache.snapshotUrls();
    this.actionSession.detailReturnFocus = this.takeDetailReturnFocus(this.navigationGeneration);
    registerReaderShelfFonts(this.getUIContext().getFont());
    this.prepareListTextFonts();
    const confirmedMode = this.webDavCredentials.currentBookshelfViewMode();
    const restoredMode: BookshelfViewMode = confirmedMode ?? (this.storedViewMode === 'cover' ? 'cover' : DEFAULT_BOOKSHELF_VIEW);
    this.viewMode = restoredMode;
    this.confirmedViewMode = restoredMode;
    this.requestedViewMode = restoredMode;
    this.viewModeSnapshot = this.viewModeHost.current();
    this.viewModeError = this.viewModeRecovery().message;
    this.storedViewMode = restoredMode;
    this.storedSelectedGroup = '';
    this.filterRowVisible = this.viewState.filterExpanded;
    this.filterContentOpacity = this.filterRowVisible ? 1 : 0;
    this.filterMotion.reset(this.viewState.filterMeasuredHeight);
    this.filterPanelHeight = this.filterRowVisible ? this.filterMotion.naturalHeight : 0;
    this.viewportRestored = false;
    this.visualListProgress = restoredMode === 'list' ? 1 : 0;
    this.setRestingProjectionOpacity(restoredMode);
    this.rebuildShelfProjection();
    if (confirmedMode === undefined) this.loadViewMode();
  }

  aboutToDisappear(): void {
    this.resetFileDropHover();
    this.shelfDelayedPress.cancel();
    this.listTextFontGeneration += 1;
    this.transientFeedback.reset();
    this.actionSession.cancelFocus();
    this.continueTracker.publishContinueCardRect(undefined, this.navigationGeneration, this.continueCardBookKey(), this.onContinueCardRect);
    this.continueTracker.resetQueues();
    this.projectionGeneration += 1;
    this.projectionQueued = false;
    this.filterPublicationQueued = false;
    this.saveShelfViewport();
    this.viewState.filterExpanded = this.filterRowVisible;
    if (this.filterMotion.naturalHeight > 0) this.viewState.filterMeasuredHeight = this.filterMotion.naturalHeight;
    this.filterMotion.dispose();
    this.viewportRestoreGeneration += 1;
    this.headerTopAlignGeneration += 1;
    this.mounted = false;
    this.modeReconcileBusy = false;
    this.bookActionSheetVisible = false;
    this.actionSession.pendingAction = undefined;
    this.releaseBookActionChrome();
    this.actionBook = undefined;
    this.actionSheetId = '';
    this.actionSession.focusTarget = undefined;
    this.actionSession.revision += 1;
    this.viewModeRevision += 1;
    this.coverFailureGeneration += 1;
    this.failedCoverUrls = [];
    this.resetViewSwitchMotion();
  }

  build() {
    this.bookshelfTabContent();
  }

  private viewportEnv(): BookshelfViewportEnv {
    return {
      paneWidth: this.paneWidth, mainViewportRevision: this.mainViewportRevision,
      metricsRevision: this.readerWindowMetricsRevision, wideNavigationRail: this.wideNavigationRail,
      headerBottom: this.headerBottom, measuredFooterHeight: this.measuredFooterHeight,
    };
  }

  private modeFeedback(): void {
    this.lastModeFeedback = emitViewModeFeedback(this.transientFeedback, () => this.getUIContext(),
      this.viewModeSnapshot, this.lastModeFeedback, this.mounted, this.feedbackEnabled, (): boolean => this.mounted && this.feedbackEnabled);
  }

  private viewModeRecovery(): ReaderRecoveryView { return resolveBookshelfViewModeRecovery(this.viewModeSnapshot); }

  private retryViewMode(generation: number = this.viewModeRecovery().generation, navigation: number = this.navigationGeneration): void {
    if (!this.isShelfPresentationCurrent(navigation) || !this.feedbackEnabled || !this.isCurrentShelfInput(navigation) ||
      this.modeReconcileBusy || generation !== this.viewModeRecovery().generation) return;
    this.lastModeFeedback = '';
    const revision = this.viewModeRevision;
    this.modeReconcileBusy = true;
    reconcileViewModeOp(this.viewModeHost, generation,
      (): boolean => this.isShelfPresentationCurrent(navigation) && revision === this.viewModeRevision,
      (snapshot): void => this.applyViewModeSnapshot(snapshot),
      (): void => { if (this.mounted && revision === this.viewModeRevision) this.modeReconcileBusy = false; });
  }

  private applyViewModeSnapshot(snapshot: BookshelfViewModeSnapshot): void {
    this.viewModeSnapshot = snapshot;
    this.viewModeError = this.viewModeRecovery().message;
    this.modeFeedback();
    this.viewModeReadFailed = snapshot.readFacts?.canRetry === true;
    const mode = snapshot.canonical;
    if (mode === undefined) return;
    this.confirmedViewMode = mode;
    this.storedViewMode = mode;
    if (this.viewMode === mode && !this.viewSwitchRunning) return;
    this.resetViewSwitchMotion();
    this.viewMode = mode;
    this.visualListProgress = mode === 'list' ? 1 : 0;
    this.setRestingProjectionOpacity(mode);
    this.rebuildShelfProjection();
  }

  private loadViewMode(): void {
    const revision = ++this.viewModeRevision;
    this.viewModeError = '';
    this.viewModeReadFailed = false;
    loadViewModeOp(this.viewModeHost, (): boolean => this.mounted && revision === this.viewModeRevision,
      (snapshot): void => this.applyViewModeSnapshot(snapshot));
  }

  private resetFileDropHover(): void { this.fileDropHover = false; }

  private fileDropCurrent(): boolean {
    return this.fileDropEnabled && this.actionSheetId.length === 0 && this.isCurrentShelfInput(this.navigationGeneration);
  }

  @Builder
  private bookshelfTabContent() {
    Stack({ alignContent: Alignment.TopStart }) {
      this.shelfPane();
      if (this.fileDropHover && this.fileDropEnabled && this.actionSheetId.length === 0) {
        bookshelfFileDropHint(this.headerBottom, this.appThemeScheme);
      }
      if (isViewModePending(this.viewModeSnapshot) && this.feedbackEnabled && this.actionSheetId.length === 0) {
        Column() {
          ReaderRecoveryNotice({
            maxHeightVp: resolveViewModeRecoveryMaxHeight(this.viewportEnv(), this.recoveryViewportHeight, this.recoveryOriginY, this.noticeTopInset),
            view: this.viewModeRecovery(), tag: '显示方式待确认', actionLabel: '核对显示方式',
            busy: this.modeReconcileBusy || this.viewModeSnapshot.receipt?.facts.fact === 'refreshing' || this.viewModeSnapshot.readFacts?.fact === 'refreshing',
            onReconcile: (generation: number): void => this.retryViewMode(generation, this.navigationGeneration),
          });
        }.width('100%').padding({ left: 17, right: 17, top: this.shelfHeaderClearance() + this.noticeTopInset })
          .hitTestBehavior(HitTestMode.Transparent);
      }
      if (this.actionSheetId.length > 0) {
        ForEach([this.actionSheetId], (id: string): void => {
          BookshelfBookActionSheetOverlay({
            actionSheetId: id, actionBook: this.actionBook, visible: this.bookActionSheetVisible,
            appThemeScheme: this.appThemeScheme, reduceMotion: this.reduceMotion,
            navigationGeneration: this.navigationGeneration, actionSheetNavigation: this.actionSession.navigation,
            isCurrentBookActionSheet: (pid: string, b: ShelfBook | undefined): boolean => this.isCurrentBookActionSheet(pid, b),
            isCurrentShelfInput: this.isCurrentShelfInput,
            onClaimChrome: (pid: string, b: ShelfBook | undefined): void => this.claimBookActionChrome(pid, b),
            onDismiss: (pid: string, b: ShelfBook | undefined): void => this.dismissBookActionSheet(pid, b),
            onFinish: (pid: string, b: ShelfBook | undefined): void => this.finishBookActionSheet(pid, b),
            onPerformAction: (pid: string, b: ShelfBook | undefined, act: (s: ShelfBook, n?: number, t?: string) => void): void =>
              this.performBookAction(pid, b, act),
            onSaveViewport: (): void => this.saveShelfViewport(),
            onMultiSelect: this.onBookMultiSelectRequested, onBookInfo: this.onBookInfoRequested,
            onEditGroup: this.onBookGroupRequested, onRemoveFromBookshelf: this.onBookRemoveRequested,
          });
        }, (id: string): string => id);
      }
    }
    .width('100%').height('100%')
    .allowDrop(this.fileDropEnabled ? bookshelfFileDropTypes() : null)
    .onDragEnter((event: DragEvent): void => { this.fileDropHover = showBookshelfFileDropFeedback(event, this.fileDropCurrent()); })
    .onDragMove((event: DragEvent): void => { this.fileDropHover = showBookshelfFileDropFeedback(event, this.fileDropCurrent()); })
    .onDragLeave((): void => this.resetFileDropHover())
    .onDrop((event: DragEvent): void => {
      this.resetFileDropHover();
      dispatchBookshelfFileDrop(event, this.fileDropCurrent(), this.reduceMotion,
        (drop: BookshelfFileDrop): boolean => this.onFilesDropped(drop, this.navigationGeneration));
    })
    .onAreaChange((_old: Area, area: Area): void => this.recordShelfPane(area));
  }

  private recordShelfPane(area: Area): void {
    const width = readerPageAreaLength(area.width);
    const height = readerPageAreaLength(area.height);
    const originY = readerPageAreaLength(area.globalPosition?.y ?? 0);
    if (Number.isFinite(width) && width > 0 && Math.abs(width - this.paneWidth) >= 0.01) {
      this.paneWidth = width;
      this.onShelfViewportChanged();
    }
    if (Number.isFinite(height) && height >= 0) this.recoveryViewportHeight = height;
    if (Number.isFinite(originY)) this.recoveryOriginY = originY;
  }

  private onShelfViewportChanged(): void {
    if (!this.mounted) return;
    if (this.projectedWideLayout !== this.isWideViewport()) this.queueShelfProjection();
    this.scheduleContinueCardMeasurement();
  }

  private claimBookActionChrome(presentationId: string, book: ShelfBook | undefined): void {
    if (!this.isCurrentChromeHost(this.actionSession.navigation) || !this.isCurrentBookActionSheet(presentationId, book)) return;
    this.actionSession.chromeId = presentationId;
    const nextLease = ReaderWindowCoordinator.acquireAppOverlayChrome(
      `bookshelf-book-action:${presentationId}`,
      buildBookActionChromeStyle(this.appThemeScheme),
      {
        owner: 'bookshelf-book-action', routeGeneration: this.navigationGeneration, mountId: presentationId,
        accepts: (): boolean => this.isCurrentBookActionSheet(presentationId, book),
      },
    );
    const previousLease = this.actionSheetChromeLease;
    this.actionSheetChromeLease = nextLease;
    previousLease?.release();
  }

  private releaseBookActionChrome(): void {
    const lease = this.actionSheetChromeLease;
    this.actionSheetChromeLease = undefined;
    this.actionSession.chromeId = '';
    lease?.release();
  }

  @Builder
  private shelfPane() {
    Column() {
      this.bookshelfList();
    }.width('100%').height('100%')
      .padding({ left: resolveShelfPaneFrame(this.viewportEnv()).left, right: resolveShelfPaneFrame(this.viewportEnv()).right });
  }

  private observeShelfPress(event: TouchEvent, key: string, enabled: boolean = true): void {
    this.shelfDelayedPress.observe(event, key, enabled && this.isShelfPresentationCurrent(this.navigationGeneration) &&
      this.isCurrentShelfInput(this.navigationGeneration));
  }

  @Builder
  private bookshelfList() {
    List({ space: 0, scroller: this.shelfScroller }) {
      if (this.continueReading !== undefined) {
        ListItem() {
          BookshelfContinueCard({
            continueReading: this.continueReading, expandedLayout: this.isWideViewport(),
            continueCardSuppressed: this.continueCardSuppressed, headerScrolled: this.continueTracker.headerScrolled,
            mangaRevision: this.mangaRevision, reduceMotion: this.reduceMotion,
            shelfPressKey: this.shelfPressKey, failedCoverUrls: this.failedCoverUrls,
            contentWidth: this.shelfContentWidth(this.isWideViewport()), rectId: this.continueCardRectId(),
            onCoverError: (url: string | undefined): void => this.coverErrorHandler(url)(),
            onAreaMeasured: (): void => this.scheduleContinueCardMeasurement(),
            onPressTouch: (event: TouchEvent): void => this.observeShelfPress(event, 'continue', !this.continueCardSuppressed),
            onSelect: this.bookSelectionHandler((): ShelfBook | undefined => this.continueReading, true),
          });
        }.padding({ top: resolveShelfFirstItemPadding() }).margin({ bottom: TOK_SPACE_CONTROL_INLINE });
      }
      ListItem() {
        Column() {
          BookshelfSectionHeader({
            contentWidth: this.shelfContentWidth(this.isWideViewport()), titleOpacity: this.viewSwitchHeaderOpacity,
            viewMode: this.viewMode, filterExpanded: this.filterRowVisible, hasActiveFilters: this.hasActiveFilters(),
            contentFilter: this.contentFilter, sourceFilter: this.sourceFilter, bookCount: this.filterDisplayState().displayedBookCount,
            onCover: (): void => this.setViewMode('cover', this.navigationGeneration),
            onList: (): void => this.setViewMode('list', this.navigationGeneration),
            onFilter: (): void => this.setFilterExpanded(!this.filterRowVisible, this.navigationGeneration),
          }).customProperty('readerLayoutInvariant', typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' &&
            READER_LAYOUT_DEBUG_BUILD && this.continueReading === undefined
            ? { role: 'scroll-content', id: 'shelf-section', scope: 'bookshelf', active: !this.continueTracker.headerScrolled,
              expectedContentGapVp: bookshelfHeaderSpec().contentGap } as LayoutInvariantTag : undefined);

          BookshelfFilterSection({
            contentFilter: this.contentFilter, sourceFilter: this.sourceFilter,
            contentWidth: this.shelfContentWidth(this.isWideViewport()), appThemeScheme: this.appThemeScheme,
            filterRowVisible: this.filterRowVisible, hasActiveFilters: this.hasActiveFilters(),
            filterPanelHeight: this.filterPanelHeight, filterContentOpacity: this.filterContentOpacity,
            filterMotionRunning: this.filterMotion.running, filterPendingExpandAnimation: this.filterMotion.pendingExpandAnimation,
            navigationGeneration: this.navigationGeneration,
            onSetFilterExpanded: (expanded: boolean, navigation: number): void => this.setFilterExpanded(expanded, navigation),
            onClearFilters: (navigation: number): void => this.clearFilters(navigation),
            onSelectFilter: (dimension: string, value: string, navigation: number): void => this.selectFilter(dimension, value, navigation),
            onFilterContentMeasured: (height: number): void => this.onFilterContentMeasured(height),
          });
        }.width(this.shelfContentWidth(this.isWideViewport()))
          .padding({ top: this.continueReading === undefined ? resolveShelfFirstItemPadding() : 0 });
      }.margin({ bottom: TOK_SPACE_CONTROL_INLINE });

      if (this.filterDisplayState().showFilteredEmpty) {
        ListItem() {
          Column() {
            BookshelfFilteredEmptyCard({
              appThemeScheme: this.appThemeScheme, navigationGeneration: this.navigationGeneration,
              isShelfPresentationCurrent: (navigation: number): boolean => this.isShelfPresentationCurrent(navigation),
              onClearAndCollapse: (navigation: number): void => { this.clearFilters(navigation); this.setFilterExpanded(false, navigation); },
              onEmptySearch: (navigation: number): void => this.onEmptySearch(navigation),
              onEmptyImport: (navigation: number, focusTarget: string): void => this.onEmptyImport(navigation, focusTarget),
            });
          }.width('100%');
        }.margin({ bottom: TOK_SPACE_CONTROL_INLINE });
      }

      // One stable row/card tree owns both projections. Keep LazyForEach row
      // slots keyed by index and mutate changed books in-place via @Observed slots.
      LazyForEach(this.rowDataSource, (slot: BookshelfRowSlot) => {
        ListItem() {
          BookshelfRowSlotHost({
            slot: slot, expandedLayout: this.isWideViewport(), rowCount: this.rowCount,
            metrics: this.projectionMetrics(this.isWideViewport()), listTextFrame: this.listTextFrame(this.isWideViewport()),
            continueCardFontScale: resolveContinueCardFontScale(this.readerWindowMetricsRevision),
            viewMode: this.viewMode, visualListProgress: this.visualListProgress,
            viewSwitchGridContentOpacity: this.viewSwitchGridContentOpacity, viewSwitchListContentOpacity: this.viewSwitchListContentOpacity,
            visibleBookCount: this.visibleBookCount, shelfPressKey: this.shelfPressKey, reduceMotion: this.reduceMotion,
            appThemeScheme: this.appThemeScheme, failedCoverUrls: this.failedCoverUrls, navigationGeneration: this.navigationGeneration,
            onObservePress: (event: TouchEvent, key: string): void => this.observeShelfPress(event, key),
            onSelectBook: (book: ShelfBook): void => this.selectShelfBook(book),
            onOpenBookActions: (book: ShelfBook, listMore: boolean): void => this.openShelfBookActions(book, listMore),
            onCoverError: (url: string | undefined): void => this.handleCoverError(url),
            onCoverLoaded: (url: string | undefined): void => rememberLoadedBookCoverUrl(url),
          });
        }.margin({ top: projectionRowTopMarginForProgress(this.isWideViewport(), slot.rowIndex, TOK_SPACE_CONTROL_INLINE, this.visualListProgress) })
          .opacity(this.filterDisplayState().listDimmed ? 0.72 : 1);
      }, (slot: BookshelfRowSlot): string => bookshelfRowSlotKey(slot.rowIndex));
    }
    .width(this.shelfContentWidth(this.isWideViewport())).height('100%')
    .id(`reader.bookshelf.viewport:${this.navigationGeneration}`)
    .contentStartOffset(readerScrollStartOffset(resolveShelfScrollLayout(this.viewportEnv())))
    .contentEndOffset(readerScrollEndOffset(resolveShelfScrollLayout(this.viewportEnv())))
    .scrollBar(BarState.Off).maintainVisibleContentPosition(true)
    .onScrollIndex(this.shelfScrollHandler())
    .onReachStart(this.shelfPageHandler(true)).onReachEnd(this.shelfPageHandler(false))
    .onScrollStart((): void => { this.shelfDelayedPress.cancel(); })
    .onDidScroll(this.shelfViewportScrollHandler())
    .onTouch((event: TouchEvent): void => { if (event.type === TouchType.Down) this.actionSession.cancelFocus(); })
    .onKeyEvent((): void => this.actionSession.cancelFocus())
    .onAppear((): void => this.restoreShelfViewport());
  }

  private shelfHeaderItems(): number { return 1 + (this.continueReading === undefined ? 0 : 1); }

  private saveShelfViewport(): void {
    if (!this.viewportRestored) return;
    captureShelfViewportOp(this.shelfScroller, this.viewState, this.firstVisibleItem, this.shelfHeaderItems(), this.rowDataSource);
  }

  private restoreShelfViewport(): void {
    const navigation = this.navigationGeneration;
    const generation = ++this.viewportRestoreGeneration;
    restoreShelfViewportOp({
      context: this.getUIContext(), scroller: this.shelfScroller, viewState: this.viewState, rowDataSource: this.rowDataSource,
      navigation, generation, shelfHeaderItems: this.shelfHeaderItems(), startInset: this.shelfContentStartInset(),
      isCurrent: (): boolean => this.isShelfPresentationCurrent(navigation) && generation === this.viewportRestoreGeneration,
      onPublishHeaderScrolled: (scrolled: boolean): void => this.publishHeaderScrolled(scrolled),
      onSetFirstVisibleItem: (item: number): void => { this.firstVisibleItem = item; },
      onSetViewportRestored: (restored: boolean): void => { this.viewportRestored = restored; },
      onRestored: (): void => { this.publishVisibleReadingBooks(); this.restoreDetailReturnFocus(generation); },
    });
  }

  private onScrollToTopRequested(): void {
    if (!this.mounted || this.scrollToTopToken <= 0) return;
    this.viewState.anchorKey = ''; this.viewState.anchorCaptured = false; this.viewState.anchorOffset = 0;
    try { this.shelfScroller.scrollEdge(Edge.Top); } catch (_error) { /* Shelf scroller may be detached; scroll-to-top is cosmetic. */ }
  }

  private onFilterContentMeasured(height: number): void {
    if (!this.mounted || !Number.isFinite(height) || height <= 0 || Math.abs(height - this.filterMotion.naturalHeight) < 0.01) return;
    this.filterMotion.naturalHeight = height;
    this.viewState.filterMeasuredHeight = height;
    if (!this.filterRowVisible) return;
    if (this.filterMotion.pendingExpandAnimation) {
      this.filterMotion.pendingExpandAnimation = false;
      if (this.reduceMotion) this.settleFilterPanel(); else this.animateFilterPanel();
    } else if (this.filterMotion.running && !this.reduceMotion) this.animateFilterPanel();
    else this.filterPanelHeight = height;
  }

  private setFilterExpanded(expanded: boolean, navigation: number): void {
    if (!this.isShelfPresentationCurrent(navigation) || !this.feedbackEnabled ||
      !this.isCurrentShelfInput(navigation) || expanded === this.filterRowVisible) return;
    this.filterRowVisible = expanded;
    this.viewState.filterExpanded = expanded;
    if (expanded && this.filterMotion.naturalHeight <= 0) {
      this.filterMotion.pendingExpandAnimation = true;
      this.filterPanelHeight = 0; this.filterContentOpacity = 0;
      return;
    }
    this.filterMotion.pendingExpandAnimation = false;
    if (this.reduceMotion) this.settleFilterPanel(); else this.animateFilterPanel();
  }

  private animateFilterPanel(): void {
    this.filterMotion.animate(this.getUIContext(), this.filterRowVisible,
      (gen: number): boolean => this.mounted && gen === this.filterMotion.generation,
      (height: number): void => { this.filterPanelHeight = height; },
      (opacity: number): void => { this.filterContentOpacity = opacity; });
  }

  private settleFilterPanel(): void {
    this.filterMotion.settle(this.getUIContext(), this.filterRowVisible,
      (gen: number): boolean => this.mounted && gen === this.filterMotion.generation,
      (height: number): void => { this.filterPanelHeight = height; },
      (opacity: number): void => { this.filterContentOpacity = opacity; });
  }

  private onProjectionPropsChanged(): void {
    this.visibleBookMapDirty = true;
    if (this.mounted) this.queueShelfProjection();
  }
  private hasActiveFilters(): boolean { return hasActiveBookshelfFilters(this.contentFilter, this.sourceFilter); }

  private filterDisplayState(): BookshelfFilterDisplayState {
    return resolveBookshelfFilterDisplayState({
      serverFiltered: this.serverFiltered, contentFilter: this.contentFilter, sourceFilter: this.sourceFilter,
      projectedContentFilter: this.projectedContentFilter, projectedSourceFilter: this.projectedSourceFilter,
      projectedBookCount: this.projectedBookCount, visibleBookCount: this.visibleBookCount,
      filterRefreshing: this.filterRefreshing, filterFailed: this.filterFailed,
    });
  }

  private selectFilter(dimension: string, value: string, navigation: number): void {
    if (!this.isShelfPresentationCurrent(navigation) || !this.feedbackEnabled || !this.isCurrentShelfInput(navigation)) return;
    if (dimension === 'content') {
      const next = normalizeBookshelfContentFilter(value);
      if (normalizeBookshelfContentFilter(this.contentFilter) !== next) this.contentFilter = next;
    } else {
      const next = normalizeBookshelfSourceFilter(value);
      if (normalizeBookshelfSourceFilter(this.sourceFilter) !== next) this.sourceFilter = next;
    }
  }

  private clearFilters(navigation: number): void {
    if (!this.isShelfPresentationCurrent(navigation) || !this.feedbackEnabled || !this.isCurrentShelfInput(navigation)) return;
    if (!this.hasActiveFilters()) return;
    this.contentFilter = 'all'; this.sourceFilter = 'all';
  }

  private onShelfFiltersChanged(): void {
    this.visibleBookMapDirty = true;
    const display = this.filterDisplayState();
    if (this.actionBook !== undefined && (display.pendingServerFilter || this.currentVisibleBook(this.actionBook) === undefined))
      this.dismissBookActionSheet(this.actionSheetId, this.actionBook);
    if (!display.pendingServerFilter) this.queueShelfProjection();
    if (!this.mounted || !this.serverFiltered || this.filterPublicationQueued) return;
    this.filterPublicationQueued = true;
    const generation = this.projectionGeneration;
    const navigation = this.navigationGeneration;
    void Promise.resolve().then((): void => {
      if (generation !== this.projectionGeneration) return;
      this.filterPublicationQueued = false;
      if (this.isShelfPresentationCurrent(navigation))
        this.onFilterRequested('all', this.sourceFilter, this.contentFilter, navigation);
    });
  }

  private queueShelfProjection(): void {
    if (!this.mounted || this.projectionQueued) return;
    this.projectionQueued = true;
    const generation = this.projectionGeneration;
    void Promise.resolve().then((): void => {
      if (!this.mounted || generation !== this.projectionGeneration) return;
      this.projectionQueued = false;
      this.rebuildShelfProjection();
    });
  }

  private selectShelfBook(book: ShelfBook): void {
    const navigation = this.shelfInput.begin();
    if (navigation === undefined || this.actionBook !== undefined) return;
    const current = this.currentVisibleBook(book);
    if (current === undefined) return;
    this.saveShelfViewport();
    this.onBookSelected(current, navigation);
  }

  private openShelfBookActions(book: ShelfBook, listMore: boolean): void {
    const navigation = this.shelfInput.begin();
    if (navigation === undefined || (listMore && this.viewMode !== 'list')) return;
    const current = this.currentVisibleBook(book);
    if (current !== undefined) this.presentBookActionSheet(current, navigation, bookshelfCardActionFocusKey(current, listMore, navigation));
  }

  private handleCoverError(url: string | undefined): void {
    if (!this.mounted || url === undefined) return;
    BookCoverFailureCache.recordFailure(url);
    const next = rememberBookCoverFailure(this.failedCoverUrls, url);
    if (next !== this.failedCoverUrls) this.failedCoverUrls = next;
  }

  private presentBookActionSheet(book: ShelfBook, navigation: number, focusTarget: string): void {
    if (!this.shelfInput.isCurrent(navigation) || this.actionBook !== undefined || this.currentVisibleBook(book) === undefined) return;
    this.actionSheetId = `bookshelf-action:${++this.actionSession.revision}`;
    this.actionSession.navigation = navigation;
    this.actionSession.focusTarget = focusTarget;
    this.actionSession.pendingAction = undefined;
    this.actionBook = book;
    this.bookActionSheetVisible = true;
  }

  private isCurrentBookActionSheet(presentationId: string, book: ShelfBook | undefined): boolean {
    return this.mounted && this.bookActionSheetVisible && this.actionSession.navigation === this.navigationGeneration &&
      sameActionSheetBookTarget(presentationId, this.actionSheetId, book, this.actionBook) &&
      this.currentVisibleBook(book as ShelfBook) !== undefined;
  }

  private dismissBookActionSheet(presentationId: string, book: ShelfBook | undefined): void {
    if (!this.mounted || !sameActionSheetBookTarget(presentationId, this.actionSheetId, book, this.actionBook)) return;
    this.actionSession.pendingAction = undefined;
    this.bookActionSheetVisible = false;
  }

  private finishBookActionSheet(presentationId: string, book: ShelfBook | undefined): void {
    if (!this.mounted || !sameActionSheetBookTarget(presentationId, this.actionSheetId, book, this.actionBook)) return;
    const action = this.actionSession.pendingAction;
    const navigation = this.actionSession.navigation;
    const focusTarget = this.actionSession.focusTarget;
    const revision = this.actionSession.revision;
    this.actionSession.pendingAction = undefined;
    this.bookActionSheetVisible = false;
    this.actionBook = undefined;
    this.actionSheetId = '';
    this.actionSession.navigation = 0;
    this.actionSession.focusTarget = undefined;
    if (this.actionSession.chromeId === presentationId) this.releaseBookActionChrome();
    if (navigation !== this.navigationGeneration) return;
    if (action !== undefined) action();
    else if (focusTarget !== undefined) this.restoreBookActionFocus(book, focusTarget, navigation, revision);
  }

  private restoreDetailReturnFocus(viewport: number): void {
    this.actionSession.restoreDetailFocus(this.getUIContext(), this.books, this.navigationGeneration, this.viewMode,
      (rev: number, focusRev: number): boolean => this.shelfInput.isCurrent(this.navigationGeneration) &&
        this.actionSession.revision === rev && this.actionSession.focusRevision === focusRev &&
        this.actionBook === undefined && this.viewportRestored && viewport === this.viewportRestoreGeneration);
  }

  private restoreBookActionFocus(book: ShelfBook | undefined, target: string, navigation: number, revision: number): void {
    this.actionSession.restoreFocus(this.getUIContext(), book, this.books, target, navigation, revision, this.viewMode,
      (rev: number, focusRev: number): boolean => this.shelfInput.isCurrent(navigation) &&
        this.actionSession.revision === rev && this.actionSession.focusRevision === focusRev && this.actionBook === undefined);
  }

  private performBookAction(presentationId: string, book: ShelfBook | undefined,
    action: (book: ShelfBook, navigation?: number, focusTarget?: string) => void): void {
    if (!this.isCurrentBookActionSheet(presentationId, book) || !this.isCurrentShelfInput(this.actionSession.navigation) || book === undefined) return;
    const navigation = this.actionSession.navigation;
    const focusTarget = this.actionSession.focusTarget;
    this.actionSession.pendingAction = (): void => {
      const current = this.currentVisibleBook(book);
      if (current !== undefined && this.shelfInput.isCurrent(navigation)) action(current, navigation, focusTarget);
    };
    this.bookActionSheetVisible = false;
  }

  private shelfContentWidth(expandedLayout: boolean): number { return resolveShelfContentWidth(this.viewportEnv(), expandedLayout); }
  private shelfContentStartInset(): number { return resolveShelfScrollLayout(this.viewportEnv()).startInset; }
  private shelfHeaderClearance(): number { return resolveCurrentShelfPageGeometry(this.viewportEnv()).header.clearance; }
  private isWideViewport(): boolean { return resolveShelfWideViewport(this.viewportEnv()); }

  private prepareListTextFonts(): void {
    const generation = ++this.listTextFontGeneration;
    void prepareBookshelfListTextFonts().then((): void => {
      if (this.mounted && generation === this.listTextFontGeneration) this.listTextFontRevision += 1;
    }).catch((): void => {});
  }

  private listTextFrame(expandedLayout: boolean): BookshelfListTextFrame {
    const scale = this.readerWindowMetricsRevision < 0 ? 1 : ReaderWindowCoordinator.metrics().systemFontScale;
    return this.listTextBudget.resolve(this.getUIContext(), this.projectionListDetailsWidth(expandedLayout), scale, this.listTextFontRevision);
  }

  private onShelfPresentationChanged(): void {
    if (!this.mounted) return;
    this.resetFileDropHover();
    this.shelfDelayedPress.cancel();
    this.dismissBookActionSheet(this.actionSheetId, this.actionBook);
    this.actionSession.cancelFocus();
    this.actionSession.detailReturnFocus = this.takeDetailReturnFocus(this.navigationGeneration);
    this.continueTracker.invalidateHeaderScroll();
    if (!this.viewportRestored) { this.restoreShelfViewport(); return; }
    this.publishVisibleReadingBooks();
    this.scheduleContinueCardMeasurement();
    this.restoreDetailReturnFocus(this.viewportRestoreGeneration);
  }

  private continueCardBookKey(): string {
    return this.continueReading === undefined ? '' : JSON.stringify([this.continueReading.sourceId, this.continueReading.bookId]);
  }

  private continueCardRectId(): string { return `reader.bookshelf.continue-card:${this.navigationGeneration}:${this.continueCardBookKey()}`; }

  private onContinueReadingChanged(): void {
    if (!this.mounted) return;
    this.continueTracker.clearContinueCardForChangedBook(this.continueCardBookKey(), this.navigationGeneration, this.onContinueCardRect);
    this.scheduleContinueCardMeasurement();
  }

  private onHeaderBottomChanged(): void {
    const prevInset = this.previousStartInset;
    const nextInset = this.shelfContentStartInset();
    this.previousStartInset = nextInset;
    const atTop = !this.viewState.anchorCaptured ||
      (this.viewState.anchorKey.length === 0 && Math.abs(this.viewState.anchorOffset) <= bookshelfHeaderSpec().scrollThreshold);
    if (this.mounted && prevInset >= 0 && Math.abs(nextInset - prevInset) > 0.5 && this.firstVisibleItem === 0 && atTop) {
      const navigation = this.navigationGeneration;
      const alignGen = ++this.headerTopAlignGeneration;
      this.getUIContext().postFrameCallback(new BookshelfMotionFrameCallback((): void => {
        if (!this.mounted || !this.isShelfPresentationCurrent(navigation) ||
          alignGen !== this.headerTopAlignGeneration || this.firstVisibleItem !== 0 || !this.viewportRestored) return;
        try {
          const first = this.shelfScroller.getItemRect(0);
          if (Number.isFinite(first.y) && Math.abs(first.y - prevInset) <= bookshelfHeaderSpec().scrollThreshold + 2) {
            this.shelfScroller.scrollEdge(Edge.Top);
            this.scheduleContinueCardMeasurement();
          }
        } catch (_error) { /* Shelf scroller may be detached during route transition. */ }
      }));
    }
    this.scheduleContinueCardMeasurement();
  }

  private scheduleContinueCardMeasurement(): void {
    if (!this.mounted || !this.viewportRestored) return;
    this.scheduleHeaderScrollMeasurement();
    const navigation = this.navigationGeneration;
    const key = this.continueCardBookKey();
    this.continueTracker.scheduleContinueCardMeasurement({
      context: this.getUIContext(), viewportId: `reader.bookshelf.viewport:${navigation}`, navigation, bookKey: key,
      rectId: this.continueCardRectId(), headerClearance: this.shelfHeaderClearance(),
      contentEndInset: resolveShelfScrollLayout(this.viewportEnv()).endInset,
      isCurrent: (): boolean => this.isShelfPresentationCurrent(navigation) && key === this.continueCardBookKey() && this.viewportRestored,
      onContinueCardRect: this.onContinueCardRect,
    });
  }

  private isShelfPresentationCurrent(navigation: number): boolean { return this.mounted && navigation === this.navigationGeneration; }

  private bookSelectionHandler(provider: () => ShelfBook | undefined, continuing: boolean = false): () => void {
    return (): void => {
      const navigation = this.shelfInput.begin();
      if (navigation === undefined || this.actionBook !== undefined) return;
      const snapshot = provider();
      const book = snapshot === undefined || continuing ? snapshot : this.currentVisibleBook(snapshot);
      if (book === undefined) return;
      this.saveShelfViewport();
      this.onBookSelected(book, navigation);
    };
  }

  private shelfPageHandler(previous: boolean): () => void {
    return (): void => {
      const navigation = this.shelfInput.begin();
      if (navigation === undefined) return;
      if (previous) this.onPreviousPageRequested(navigation); else this.onNextPageRequested(navigation);
    };
  }

  private shelfScrollHandler(): (start: number, end: number) => void {
    return (start: number, end: number): void => {
      if (!this.mounted) return;
      if (Number.isFinite(end)) this.lastVisibleItem = end;
      const navigation = this.shelfInput.begin();
      if (!this.viewportRestored || navigation === undefined) return;
      this.firstVisibleItem = start;
      this.saveShelfViewport(); this.publishVisibleReadingBooks();
      if (start <= this.shelfHeaderItems() + 4) this.onPreviousPageRequested(navigation);
      if (start + 8 >= this.shelfHeaderItems() + this.rowDataSource.totalCount()) this.onNextPageRequested(navigation);
    };
  }

  private shelfViewportScrollHandler(): () => void {
    return (): void => {
      if (!this.viewportRestored || this.shelfInput.begin() === undefined) return;
      this.saveShelfViewport();
      this.scheduleContinueCardMeasurement();
    };
  }

  private publishHeaderScrolled(scrolled: boolean): void {
    this.continueTracker.publishHeaderScrolled(scrolled, this.mounted, this.navigationGeneration, this.onHeaderScrolledChanged);
  }

  private scheduleHeaderScrollMeasurement(): void {
    if (!this.mounted || !this.viewportRestored) return;
    const navigation = this.navigationGeneration;
    const restoration = this.viewportRestoreGeneration;
    this.continueTracker.scheduleHeaderScrollMeasurement({
      context: this.getUIContext(), scroller: this.shelfScroller, navigation, restoration,
      firstVisibleItem: this.firstVisibleItem, startInset: this.shelfContentStartInset(),
      isCurrent: (): boolean => this.isShelfPresentationCurrent(navigation) && this.viewportRestored &&
        restoration === this.viewportRestoreGeneration,
      onHeaderScrolledChanged: this.onHeaderScrolledChanged,
    });
  }

  private onBooksChanged(): void {
    this.visibleBookMapDirty = true;
    if (this.books.length === 0 && this.continueReading === undefined && this.failedCoverUrls.length > 0) {
      this.coverFailureGeneration++;
      this.failedCoverUrls = [];
    }
    if (this.actionBook !== undefined && this.currentVisibleBook(this.actionBook) === undefined) {
      this.dismissBookActionSheet(this.actionSheetId, this.actionBook);
    }
    this.queueShelfProjection();
  }

  private visibleBookMapKey(book: ShelfBook): string {
    return `${book.sourceId}\0${book.bookId}\0${book.addedAt}`;
  }

  private syncVisibleBookMap(visible: ShelfBook[]): void {
    this.visibleBookMap.clear();
    for (let i = 0; i < visible.length; i += 1) {
      const candidate = visible[i];
      this.visibleBookMap.set(this.visibleBookMapKey(candidate), candidate);
    }
    this.visibleBookMapDirty = false;
  }

  private rebuildShelfProjection(): void {
    if (this.filterDisplayState().pendingServerFilter) {
      this.visibleBookMap.clear();
      this.visibleBookMapDirty = true;
      return;
    }
    const result = buildShelfProjectionRows(this.books, this.sourceFilter, this.contentFilter, this.viewportEnv());
    this.syncVisibleBookMap(result.visible);
    this.visibleBookCount = result.visible.length;
    const restore = resolveBookshelfRestoreNeeded(this.rowDataSource.booksAt(0)[0],
      result.rows.length > 0 ? result.rows[0][0] : undefined, result.wide, this.projectedWideLayout,
      this.viewState.anchorKey, this.mounted, this.viewportRestored);
    this.projectedWideLayout = result.wide;
    if (restore) this.viewportRestored = false;
    this.rowCount = result.rows.length;
    this.rowDataSource.replace(result.rows);
    if (restore) this.restoreShelfViewport();
    else this.publishVisibleReadingBooks();
  }

  private currentVisibleBook(book: ShelfBook): ShelfBook | undefined {
    if (this.filterDisplayState().pendingServerFilter) return undefined;
    if (this.visibleBookMapDirty) {
      const result = buildShelfProjectionRows(this.books, this.sourceFilter, this.contentFilter, this.viewportEnv());
      this.syncVisibleBookMap(result.visible);
    }
    return this.visibleBookMap.get(this.visibleBookMapKey(book));
  }

  private publishVisibleReadingBooks(): void {
    if (!this.mounted || !this.viewportRestored) return;
    this.scheduleContinueCardMeasurement();
    this.onVisibleBooksChanged(
      collectVisibleReadingBooksOp(this.firstVisibleItem, this.shelfHeaderItems(), this.continueReading, this.rowDataSource),
      this.navigationGeneration,
    );
  }

  private revertViewModeToConfirmed(): void {
    this.storedViewMode = this.confirmedViewMode;
    this.resetViewSwitchMotion();
    this.viewMode = this.confirmedViewMode;
    this.visualListProgress = this.confirmedViewMode === 'list' ? 1 : 0;
    this.setRestingProjectionOpacity(this.confirmedViewMode);
  }

  private setViewMode(mode: BookshelfViewMode, navigation: number = this.navigationGeneration): void {
    if (!this.isShelfPresentationCurrent(navigation) || !this.feedbackEnabled ||
      !this.isCurrentShelfInput(navigation) || !this.viewModeHost.canSave()) return;
    this.modeReconcileBusy = false;
    this.pendingConfirmedViewModeSnapshot = undefined;
    this.pendingConfirmedViewModeRevision = -1;
    const revision = ++this.viewModeRevision;
    this.requestedViewMode = mode;
    this.viewModeReadFailed = false;
    this.storedViewMode = mode;
    this.viewModeError = '';
    void saveViewModeOp(
      this.viewModeHost, mode,
      (): boolean => this.isShelfPresentationCurrent(navigation) && this.feedbackEnabled &&
        this.isCurrentShelfInput(navigation) && revision === this.viewModeRevision,
      (): boolean => this.isShelfPresentationCurrent(navigation) && revision === this.viewModeRevision,
      (): void => this.revertViewModeToConfirmed(),
      (canonical): void => { this.confirmedViewMode = canonical; },
      (snapshot): void => {
        if (this.viewSwitchRunning && snapshot.receipt?.receipt.confirmation === 'confirmed' && snapshot.receipt?.facts.blocked !== true) {
          this.pendingConfirmedViewModeSnapshot = snapshot;
          this.pendingConfirmedViewModeRevision = revision;
        } else {
          this.viewModeSnapshot = snapshot;
          this.viewModeError = this.viewModeRecovery().message;
          this.modeFeedback();
          if (snapshot.receipt?.receipt.confirmation !== 'confirmed') this.applyViewModeSnapshot(snapshot);
        }
      },
    ).catch((error: Error): void => {
      if (!this.isShelfPresentationCurrent(navigation) || revision !== this.viewModeRevision) return;
      this.revertViewModeToConfirmed();
      this.viewModeError = viewModeSaveErrorMessage(error);
    });
    if (this.reduceMotion) { this.fadeViewSwitch(mode); return; }
    if (this.viewSwitchRunning) { if (mode !== this.pendingViewMode) this.startViewSwitch(mode); return; }
    if (this.viewMode !== mode) this.startViewSwitch(mode);
  }

  private onReduceMotionChanged(): void {
    if (!this.mounted || !this.reduceMotion) return;
    if (this.filterMotion.running || this.filterMotion.pendingExpandAnimation) {
      this.filterMotion.pendingExpandAnimation = false;
      if (this.filterMotion.naturalHeight > 0 || !this.filterRowVisible) this.settleFilterPanel();
    }
    if (this.viewSwitchRunning) this.fadeViewSwitch(this.pendingViewMode);
  }

  private fadeViewSwitch(mode: BookshelfViewMode): void {
    this.resetViewSwitchMotion();
    this.viewMode = mode;
    this.visualListProgress = mode === 'list' ? 1 : 0;
    this.viewSwitchHeaderOpacity = 0.65;
    this.viewSwitchGridContentOpacity = mode === 'cover' ? 0.65 : 0;
    this.viewSwitchListContentOpacity = mode === 'list' ? 0.65 : 0;
    this.getUIContext().animateTo(readerMotionReducedFadeParam(), (): void => {
      this.viewSwitchHeaderOpacity = 1;
      this.setRestingProjectionOpacity(mode);
    });
  }

  private clearViewSwitchTimer(): void { if (this.viewSwitchTimer >= 0) { clearTimeout(this.viewSwitchTimer); this.viewSwitchTimer = -1; } }

  private startViewSwitch(mode: BookshelfViewMode): void {
    const token = ++this.viewSwitchToken;
    this.clearViewSwitchTimer();
    this.pendingViewMode = mode;
    this.viewSwitchRunning = true;
    this.viewMode = mode;
    this.viewSwitchHeaderOpacity = 1;
    const plan = resolveBookshelfViewSwitchPlan(
      mode, false, this.viewMotion.totalMs, this.viewMotion.outgoingDurationMs, this.viewMotion.contentIncomingDurationMs,
    );
    this.viewSwitchTimer = setTimeout((): void => { this.finishViewSwitch(token); }, plan.safetyTimeoutMs);
    const context = this.getUIContext();
    context.animateTo({ duration: plan.outgoingDurationMs, curve: this.viewMotion.contentCurve }, (): void => {
      if (plan.outgoingTarget === 'grid') this.viewSwitchGridContentOpacity = plan.targetGridOpacity;
      else this.viewSwitchListContentOpacity = plan.targetListOpacity;
    });
    context.animateTo({ delay: plan.incomingDelayMs, duration: plan.incomingDurationMs, curve: this.viewMotion.contentCurve }, (): void => {
      if (plan.outgoingTarget === 'grid') this.viewSwitchListContentOpacity = plan.targetListOpacity;
      else this.viewSwitchGridContentOpacity = plan.targetGridOpacity;
    });
    context.animateTo({ duration: plan.reflowDurationMs, curve: this.viewMotion.coverMoveCurve, onFinish: (): void => { this.finishViewSwitch(token); } }, (): void => {
      this.visualListProgress = plan.targetListProgress;
    });
  }

  private finishViewSwitch(token: number): void {
    if (token !== this.viewSwitchToken) return;
    this.clearViewSwitchTimer();
    this.viewSwitchRunning = false;
    const pending = this.pendingConfirmedViewModeSnapshot;
    const pendingRevision = this.pendingConfirmedViewModeRevision;
    this.pendingConfirmedViewModeSnapshot = undefined;
    this.pendingConfirmedViewModeRevision = -1;
    if (pending !== undefined && this.mounted && pendingRevision === this.viewModeRevision) {
      this.viewModeSnapshot = pending;
      this.viewModeError = this.viewModeRecovery().message;
      this.modeFeedback();
    }
  }

  private resetViewSwitchMotion(): void {
    this.viewSwitchToken += 1;
    this.clearViewSwitchTimer();
    this.viewSwitchRunning = false;
    this.pendingConfirmedViewModeSnapshot = undefined;
    this.pendingConfirmedViewModeRevision = -1;
    this.viewSwitchHeaderOpacity = 1;
    this.setRestingProjectionOpacity(this.viewMode);
  }

  private setRestingProjectionOpacity(mode: BookshelfViewMode): void {
    this.viewSwitchGridContentOpacity = mode === 'cover' ? 1 : 0;
    this.viewSwitchListContentOpacity = mode === 'list' ? 1 : 0;
  }

  private projectionMetrics(expandedLayout: boolean): BookshelfProjectionMetrics {
    return this.metricsCache.resolve(this.viewportEnv(), expandedLayout, this.listTextFrame(expandedLayout).height, this.listTextFontRevision);
  }

  private projectionListDetailsWidth(expandedLayout: boolean): number {
    return projectionListDetailsWidthValue(this.shelfContentWidth(expandedLayout), expandedLayout, BOOKSHELF_LIST_COVER_WIDTH);
  }

  private coverErrorHandler(url: string | undefined): () => void {
    const generation = this.coverFailureGeneration;
    return (): void => { if (generation === this.coverFailureGeneration) this.handleCoverError(url); };
  }
}
