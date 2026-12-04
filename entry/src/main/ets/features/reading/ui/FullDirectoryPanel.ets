import { ReaderDirectoryDataPublication, sameReaderDirectoryData } from '../../../common/reading/ReaderDirectoryDataSnapshot';
import { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import { ReaderEditingScrollBinding } from '../../../ui/layout/ReaderEditingScrollBinding';
import { type ReaderFullDirectoryHeights } from '../presentation/ReaderFullDirectoryBudget';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import type { ReaderDirectoryNavigationPortFactory } from '../application/ReaderDirectoryNavigation';
import type { ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import { TYPE_SEARCH_DIRECTORY_INPUT } from '../../../ui/foundation/ReaderTypography';
import { readerDirectoryScopeKey } from '../application/ReaderDirectoryNavigation';
import type { RemoteReadingPositionScope } from '../../../common/reading/RemoteReadingPositionMigration';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { ReaderDirectoryChapterStartBookmarkRequest } from '../presentation/ReaderDirectoryMarkerState';
import {
  TOK_SPACE_CONTROL_INLINE,
  TOK_SPACE_XS,
} from '../../../ui/foundation/ReaderTokens';

import { registerReaderFonts, readerFontFamilyReady } from '../../../ui/foundation/ReaderFonts';
import { measureReaderControlText } from './ReaderControlTextMeasurement';
import { FullDirectoryBookmarkBody, FullDirectoryPanelHeader, FullDirectoryPanelTabs } from './FullDirectoryPanelChrome';
import {
  buildOpenListViewport,
  computeBookmarkListHeight,
  computeBookmarkRowWidth,
  computeChapterListHeight,
  computeCollapseHeight,
  computeDirectoryHeights,
  computeDirectoryRowHeight,
  computeInnerWidth,
  computeListRowHeight,
  computePanelHeaderHeight,
  computePanelHeight,
  computePanelWidth,
  computeQueryHeight,
  computeSearchControlsHeight,
  computeStandaloneAvailableHeight,
  computeStandaloneEditorHeight,
  computeStandaloneEditorNaturalHeight,
  computeTabHeight,
  directoryFontScale,
    resolveFullDirectoryGeometrySpec,
  type FullDirectoryBaseGeometrySpec,
  type FullDirectoryGeometrySpec,
} from './FullDirectoryPanelModel';
import { ReaderDirectoryQuickActions, readerDirectoryQuickActionsHeight } from './ReaderDirectoryQuickActions';
import { ReaderActionAccessibility, readerActionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { ReaderPostLayoutFrame } from '../../../ui/layout/ReaderPostLayoutFrame';
import { ReaderPanelFrame } from '../../../ui/surfaces/ReaderPanelFrame';
import type { ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import { defaultNavigationPreferences, readerCustomSurfacePaint } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import {
  projectReaderBookmarkRows, readerBookmarkEmptyCopy, readerBookmarkLoadState,
  type ReaderBookIdentity,
  type ReaderBookmarkRowModel,
} from '../presentation/ReaderBookmarkProjection';

import { projectReaderDirectoryEntries, readerDirectoryChapterTitle, ReaderDirectoryMangaContext } from '../presentation/ReaderDirectoryProjection';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderDirectoryToolbar } from './ReaderDirectoryToolbar';
import { ReaderDirectoryList } from '../../../ui/patterns/ReaderDirectoryList';
import { ReaderDirectoryChapterRow } from './ReaderDirectoryChapterRow';
import { ReaderDirectoryNavigationSurface } from './ReaderDirectoryNavigationSurface';
import { readerDirectorySignalScrollCommand, readerDirectorySignalScrollIntent } from '../presentation/ReaderDirectoryViewport';
import { measureReaderStandaloneBookmark, type ReaderStandaloneBookmarkSize } from './ReaderBookmarkRow';
import {
  beginReaderControlListOpen,
  commitReaderControlListPosition,
  createReaderControlListPositioning,
  endReaderControlListOpen,
  markReaderControlListUserScrolled,
  prepareReaderControlListPosition,
  readerControlListPositionIsCurrent,
  type ReaderControlListPositioningState,
} from './ReaderControlListPositioning';

/**
 * Source-backed presentation layer for the expanded reader directory panel:
 * - Phone: Figma `943:11617`, Section `I943:11617;927:66`, at x=12, y=88, 364px wide.
 * - Tablet: Figma `943:11949`, Section `I943:11949;929:62`, at x=26, y=88, 720px wide.
 *
 * The panel deliberately consumes already materialized page state only. It
 * does not call Core, select chapters, commit reading progress, or infer
 * downloaded/bookmark facts that are not part of `LocalReadingTocEntry`.
 *
 * Icons derive from the current Phone instance `I1995:60568;927:*`. Sort
 * directions intentionally remain two explicit SVG resources instead of a
 * runtime rotation, so each visual state has its own source asset.
 */
@Component
export struct FullDirectoryPanel {
  private readonly directoryPublication: ReaderDirectoryDataPublication = new ReaderDirectoryDataPublication();
  private catalogOrdinals: Map<number, number> = new Map();
  private projectedByIndex: Map<number, LocalReadingTocEntry> = new Map();
  private readonly mangaContext: ReaderDirectoryMangaContext = new ReaderDirectoryMangaContext();
  @State private directoryDataRevision: number = 0;
  private readonly editingHost: ReaderEditingVisibility = new ReaderEditingVisibility();
  private readonly editingScroll: ReaderEditingScrollBinding = new ReaderEditingScrollBinding();
  private readonly editingScroller: Scroller = new Scroller();
  private baseGeometrySpec(): FullDirectoryBaseGeometrySpec {
    this.readerWindowMetricsRevision;
    return {
      detailPage: this.detailPage,
      expandedLayout: this.expandedLayout,
      activeTab: this.activeTab,
      panelWidthOverride: this.panelWidthOverride,
      panelHeightOverride: this.panelHeightOverride,
      systemFontScale: readerWindowMetrics().systemFontScale,
      standaloneFooterHeight: this.standaloneFooterHeight(),
    };
  }
  private geometrySpec(): FullDirectoryGeometrySpec {
    const base = this.baseGeometrySpec();
    const innerWidth = computeInnerWidth(base);
    const bookmarkWidth = computeBookmarkRowWidth(base);
    return resolveFullDirectoryGeometrySpec(
      base,
      this.toolbarInputMinimumWidth(innerWidth),
      this.standaloneBookmarkSize(bookmarkWidth)?.rowHeight,
    );
  }
  private standaloneAvailableHeight(): number { return computeStandaloneAvailableHeight(this.geometrySpec()); }
  private standaloneEditorNaturalHeight(): number { return computeStandaloneEditorNaturalHeight(this.geometrySpec()); }
  private standaloneEditorHeight(): number { return computeStandaloneEditorHeight(this.geometrySpec()); }
  @StorageProp('readerWindowMetricsRevision') @Watch('onStandaloneLayoutChanged') private readerWindowMetricsRevision: number = 0;
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences') private navigationPreferences: ReaderNavigationPreferences =
    defaultNavigationPreferences();
  private toolbarInputWidthKey: string = '';
  private toolbarInputWidthCached: number = 0;

  @Prop @Watch('onEntriesChanged') entries: LocalReadingTocEntry[] = [];
  navigationPortFactory: ReaderDirectoryNavigationPortFactory | undefined = undefined;
  @Prop catalogMessage: string = '';
  @Prop catalogBusy: boolean = false;
  onRetryCatalog: () => void = (): void => {};
  @Prop @Watch('onReadingAnchorChanged') currentChapterIndex: number = -1;
  // Detail catalogs can be browsed before a reading position exists.
  @Prop prepareLocalTxt: boolean = false;
  @Prop allowUnanchoredBrowse: boolean = false;
  @Prop chapterDownloadEnabled: boolean = false;
  @Prop mangaSearch: boolean = false;
  @Prop @Watch('onStandaloneLayoutChanged') expandedLayout: boolean = false;
  // The owner supplies the measured viewport-constrained width. Zero keeps
  // the source-exact standalone Figma endpoint.
  @Prop @Watch('onStandaloneLayoutChanged') panelWidthOverride: number = 0;
  // ReaderShell lays out below the status bar. Phone full-sheet geometry is
  // therefore capped by the real host viewport while retaining the Figma
  // 20vp bottom anchor; zero keeps the source-exact standalone endpoint.
  @Prop @Watch('onStandaloneLayoutChanged') panelHeightOverride: number = -1;
  @Prop @Watch('onStandaloneLayoutChanged') detailPage: boolean = false;
  @Prop directoryRulesRevision: number = 0;
  @Prop chapterActionsEnabled: boolean = true;
  inputCurrent: (() => boolean) | undefined = undefined;
  @State private activeTab: string = 'directory';
  @State private searchDraft: string = '';
  @State private searchQuery: string = '';
  @State private ascending: boolean = true;
  @State private projectedEntries: LocalReadingTocEntry[] = [];
  @State private navigationInteracted: boolean = false;
  @State private navigationActive: boolean = false;
  @State private locateCurrentRevision: number = 0;
  @State private projectedBookmarks: ReaderBookmarkRowModel[] = [];
  @State private bookmarkTabLoading: boolean = false;
  // Optional stable book identity supplied by the owner. Undefined keeps the
  // session-scoped bookmark ids until the host wires full identity hand-off.
  bookmarkIdentity: ReaderBookIdentity | undefined = undefined;
  // Exact-offset bookmark selection. Undefined until the owner wires it; the
  // row tap then degrades to opening the chapter start (legacy behavior).
  onSelectBookmark: ((bookmarkId: string, chapterIndex: number, chapterOffset: number, positionScope?: RemoteReadingPositionScope) => void) | undefined =
    undefined;
  // Error is owner-driven: the data contract has no bookmark error channel.
  @Prop bookmarkLoadFailed: boolean = false;
  @Prop bookmarkLoadMessage: string = '';
  onRetryBookmarkLoad: () => void = (): void => {};
  @State private initialListPositionReady: boolean = false;
  private readonly listScroller: Scroller = new Scroller();
  // Projection changes update the keyed virtual List in place. Defer the
  // matching top scroll until the current native layout is usable, and let a
  // newer projection invalidate an older queued scroll during rapid sort taps.
  private projectionScrollGeneration: number = 0;
  private listPositioning: ReaderControlListPositioningState = createReaderControlListPositioning();
  private positioningTab: string = 'directory';
  private awaitingReadingAnchor: boolean = false;
  private listViewportHeight: number = 0;
  private positioningMounted: boolean = false;
  // Commit @Watch changes on the next turn so native List extents never
  // change during rendering.
  private pendingEntries: LocalReadingTocEntry[] | undefined = undefined;
  private deferredReadingAnchor: boolean = false;
  private deferredMutationGeneration: number = 0;
  private deferredLifecycleGeneration: number = 0;
  private deferredFlushScheduled: boolean = false;
  private deferredFlushLifecycleGeneration: number = -1;
  private standaloneLayoutKey: string = '';
  private standaloneLayoutPrefix: number = 0;
  private standaloneLayoutRowHeight: number = 74;
  private standaloneRestoreAnchor: number | undefined = undefined;
  private standaloneRestoreGeneration: number = 0;
  private projectionRestoreOffset: number | undefined = undefined;
  @State private admittedEntries: LocalReadingTocEntry[] = [];
  // R-LOCAL-TOC-01: allow the owning flow to react to a chapter tap so the
  // full-directory can be wired back into the actual reading flow.
  onSelectChapter: (index: number) => void = (_index: number): void => {};
  onSelectNavigationTarget: (chapterIndex: number, chapterOffsetScalar: number, positionScope?: RemoteReadingPositionScope, directoryTargetProof?: ReaderDirectoryTargetProof) => void =
    (_chapterIndex: number, _chapterOffsetScalar: number, _positionScope?: RemoteReadingPositionScope, _directoryTargetProof?: ReaderDirectoryTargetProof): void => {};
  onDownloadChapter: (index: number) => void = (_index: number): void => {};
  onOpenCacheManagement: () => void = (): void => {};
  // The marker is chapter-level while Core identities are bookmark-level.
  // Forward every existing identity represented by the marker so the owner
  // can perform explicit deletes and reload the projection without guessing.
  onDeleteBookmarks: (bookmarkTimes: number[]) => void = (_bookmarkTimes: number[]): void => {};
  // Creation stays disabled until an owner supplies the full book identity
  // required by bookmark.create and reloads the Core-backed projection.
  @Prop chapterStartBookmarkCreationEnabled: boolean = false;
  @Prop bookmarkActionsEnabled: boolean = true;
  onCreateChapterStartBookmark: (request: ReaderDirectoryChapterStartBookmarkRequest) => void =
    (_request: ReaderDirectoryChapterStartBookmarkRequest): void => {};
  // R-LOCAL-TOC-01: the owner resolves the correct return target. This panel
  // only emits the explicit collapse intent.
  onExit: () => void = (): void => {};

  aboutToAppear(): void {
    this.navigationInteracted = false;
    this.navigationActive = false;
    // Invalidate callbacks left by a previous retained instance before
    // admitting the new session's source snapshot.
    this.deferredLifecycleGeneration += 1;
    this.deferredFlushScheduled = false;
    this.deferredFlushLifecycleGeneration = -1;
    this.deferredReadingAnchor = false;
    this.pendingEntries = undefined;
    this.admitCatalogEntries(this.entries);
    registerReaderFonts(this.getUIContext().getFont());
    this.positioningMounted = true;
    this.rebuildProjection(this.activeTab, this.ascending, this.searchQuery);
    this.beginListPositioning(this.activeTab);
  }

  aboutToDisappear(): void {
    this.deferredLifecycleGeneration += 1;
    this.deferredMutationGeneration += 1;
    this.deferredFlushScheduled = false;
    this.deferredFlushLifecycleGeneration = -1;
    this.deferredReadingAnchor = false;
    this.pendingEntries = undefined;
    this.projectionScrollGeneration += 1;
    this.positioningMounted = false;
    this.listPositioning = endReaderControlListOpen(this.listPositioning);
  }

  build() {
    if (this.detailPage) {
      this.standaloneBody();
    } else {
      this.standalonePanel();
    }
  }

  @Builder
  private standalonePanel() {
    Stack({ alignContent: Alignment.TopStart }) {
      Text('').width(42).height(4).backgroundColor(readerAppColor('TOK_READ_HANDLE', this.appThemeScheme))
        .borderRadius(2).margin({ left: this.gripLeft(), top: 9 });
      Stack().width(this.innerWidth()).height(this.standaloneShort() ? this.standaloneAvailableHeight() : this.bodyContentHeight())
        .position({ x: 13, y: this.standaloneShort() ? 6 : 6 + this.panelHeaderHeight() + TOK_SPACE_XS })
        .attributeModifier(new ReaderPanelFrame('reader-full-card', this.appThemeScheme)).hitTestBehavior(HitTestMode.None);
      this.standaloneBody();
    }.width(this.panelWidth()).height(this.panelHeight())
      .attributeModifier(new ReaderPanelFrame('reader', this.appThemeScheme, false, undefined,
        readerCustomSurfacePaint('controlPanel', this.navigationPreferences)))
      .clip(true);
  }

  @Builder
  private standaloneBody() {
    Column({ space: 0 }) {
      Scroll(this.editingScroller) {
        Column({ space: 0 }) {
          if (!this.detailPage) {
            FullDirectoryPanelHeader({
              activeTab: this.activeTab,
              appThemeScheme: this.appThemeScheme,
              panelHeaderHeightValue: this.panelHeaderHeight(),
              collapseHeightValue: this.collapseHeight(),
              innerWidthValue: this.innerWidth(),
              expandedLayout: this.expandedLayout,
              inputEnabled: this.panelInputCurrent(),
              onExit: (): void => { if (this.panelInputCurrent()) this.onExit(); },
            });
            Blank().height(TOK_SPACE_XS);
          }
          if (!this.detailPage) {
            FullDirectoryPanelTabs({
              activeTab: this.activeTab,
              appThemeScheme: this.appThemeScheme,
              tabStripHeightValue: this.tabStripHeight(),
              tabHeightValue: this.tabHeight(),
              activeTabLineWidthValue: this.activeTabLineWidth(),
              inputEnabled: this.panelInputCurrent(),
              onChooseTab: (tab: string): void => { this.choosePanelTab(tab); },
            });
          }
          this.searchControls();
        }.width(this.innerWidth()).height(this.standaloneEditorNaturalHeight());
      }.width(this.innerWidth()).height(this.standaloneEditorHeight()).clip(true).scrollBar(BarState.Off)
        .id(this.editingScroll.id)
        .onAppear((): void => this.editingScroll.mount(this.getUIContext(), this.editingHost, this.editingScroller))
        .onDisAppear((): void => this.editingScroll.unmount())
        .onAreaChange((): void => this.editingHost.refresh());
      if (this.activeTab === 'bookmarks') this.bookmarkBody();
      else {
        Stack() {
          this.chapterList();
          if (this.projectedEntries.length === 0 && !this.navigationActive && !this.flowCatalogFooter()) this.standaloneCatalogState();
        }.width(this.innerWidth()).height(this.chapterListHeight());
        if (!this.standaloneShort()) this.catalogFooter();
      }
    }.width(this.innerWidth()).height(this.standaloneAvailableHeight())
      .margin({ left: this.detailPage ? 0 : 13, top: this.detailPage ? 0 : 6 });
  }

  private standaloneShort(): boolean {
    return this.geometrySpec().standaloneShort;
  }

  private standalonePrefixHeight(): number {
    return 0;
  }

  private standaloneFooterHeight(): number {
    return readerDirectoryQuickActionsHeight(this.fontScale(), false);
  }

  private flowCatalogFooter(): boolean { return this.standaloneShort(); }

  @Builder
  private standalonePrefix() { Column() {}.width('100%').height(0); }

  @Builder
  private standaloneCatalogState() {
    ReaderPageState({
      loading: this.catalogBusy && this.entries.length === 0,
      message: this.catalogBusy && this.entries.length === 0 ? '正在加载目录' : this.catalogEmptyMessage(),
      actionLabel: this.catalogClearSearchVisible() ? '清除搜索' : this.catalogRetryVisible() ? '重试加载目录' : '',
      mutedColor: readerAppColor('TOK_READ_MUTED', this.appThemeScheme),
      onAction: (): void => {
        if (!this.panelInputCurrent()) return;
        if (this.catalogClearSearchVisible()) this.clearCatalogSearch();
        else if (this.catalogRetryVisible()) this.onRetryCatalog();
      },
    });
  }

  private catalogEmptyMessage(): string {
    if (this.entries.length > 0) return '没有匹配的章节';
    if (this.catalogMessage.trim().length > 0) return this.catalogMessage;
    return this.allowUnanchoredBrowse ? '暂无可用章节，可返回书籍详情重试或更换书源' :
      '暂无可用章节，可返回阅读页重试或更换书源';
  }

  private catalogRetryVisible(): boolean {
    if (this.entries.length > 0 || this.navigationActive) return false;
    return !this.catalogBusy;
  }

  private catalogClearSearchVisible(): boolean {
    return !this.navigationActive && this.entries.length > 0 && this.projectedEntries.length === 0 &&
      this.searchQuery.length > 0;
  }

  private choosePanelTab(tab: string): void {
    if (!this.panelInputCurrent()) return;
    if (this.activeTab === tab) {
      this.cancelProjectionTopScroll();
      this.listScroller.scrollEdge(Edge.Top);
      return;
    }
    this.switchTab(tab);
  }

  @Builder
  private searchControls() {
    Column({ space: 0 }) {
      ReaderDirectoryToolbar({
        editingHost: this.editingHost,
        editingCurrent: (): boolean => this.panelInputCurrent(),
        variant: this.catalogToolbar() ? 'standalone-catalog' : 'full-directory',
        readingPalette: false,
        text: this.searchDraft,
        placeholder: this.searchPlaceholder(),
        ascending: this.ascending,
        showChapterTools: this.activeTab === 'directory',
        showCacheTool: this.chapterDownloadEnabled,
        availableWidthVp: this.innerWidth(),
        inputMinimumWidthVp: this.toolbarInputMinimumWidth(),
        naturalFieldHeightVp: this.queryHeight(),
        naturalToolbarHeightVp: this.searchControlsHeight() - 1,
        onTextChange: (value: string): void => {
          if (!this.panelInputCurrent()) return;
          this.searchDraft = value;
          this.applySearch(value);
        },
        onSearch: (): void => this.handleControl('search'),
        onTop: (): void => this.handleControl('top'),
        onBottom: (): void => this.handleControl('bottom'),
        onToggleSort: (): void => this.handleControl('sort'),
        onOpenCacheManagement: (): void => { if (this.panelInputCurrent()) this.onOpenCacheManagement(); },
      });
      Text('').width('100%').height(1).backgroundColor(readerAppColor('TOK_LINE', this.appThemeScheme));
    }.width('100%').height(this.searchControlsHeight());
  }

  @Builder
  private chapterList() {
    // The outer actor keeps the Full mount height. Centering its shorter
    // Quick viewport moves every row below the Stage's Quick clip.
    Stack({ alignContent: Alignment.TopStart }) {
      Column() {
        if (this.bookmarkIdentity !== undefined) {
          ReaderDirectoryNavigationSurface({ navigationPortFactory: this.navigationPortFactory,
            inputCurrent: (): boolean => this.panelInputCurrent(),
            sourceId: this.bookmarkIdentity.sourceId, bookId: this.bookmarkIdentity.bookId, query: this.searchQuery, ascending: this.ascending,
            currentChapterIndex: this.currentChapterIndex, openRevision: '', prepareLocalTxt: this.prepareLocalTxt,
            locateCurrentRevision: this.locateCurrentRevision,
            refreshRevision: this.directoryRulesRevision,
            showLoadStatus: this.projectedEntries.length > 0 || this.navigationActive,
            expandedLayout: this.expandedLayout && this.detailPage,
            interacted: this.navigationInteracted, rowHeight: this.directoryRowHeight(),
            interactionEnabled: this.chapterActionsEnabled,
            listPaddingX: TOK_SPACE_CONTROL_INLINE, listPaddingY: 5,
            edgeEffectMode: EdgeEffect.Spring, scroller: this.listScroller,
            directoryPublication: this.directoryPublication,
          directoryEntriesRevision: this.directoryDataRevision,
            chapterDownloadEnabled: this.chapterDownloadEnabled,
            chapterStartBookmarkCreationEnabled: this.chapterStartBookmarkCreationEnabled,
            bookmarkActionsEnabled: this.bookmarkActionsEnabled,
            headerCount: 0,
            prefixHeight: this.standalonePrefixHeight(), prefixIdentity: `${this.activeTab}:${this.fontScale()}:${this.innerWidth()}`,
            prefixBuilder: (): void => { this.standalonePrefix(); },
            tailHeight: this.flowCatalogFooter() ? this.standaloneFooterHeight() : 0,
            tailBuilder: (): void => { this.catalogFooter(); },
            fallbackBuilder: (): void => { this.flatChapterList(); },
            onSelectTarget: (chapterIndex: number, chapterOffsetScalar: number, positionScope?: RemoteReadingPositionScope, directoryTargetProof?: ReaderDirectoryTargetProof): void => {
              this.onSelectNavigationTarget(chapterIndex, chapterOffsetScalar, positionScope, directoryTargetProof);
            },
            onFirstLayout: (): void => this.onListFirstLayout(),
            onUserScrollIntent: (): void => this.onListUserScroll(),
            onClearSearch: (): void => { if (this.navigationActive) this.clearCatalogSearch(); },
            onTreeStateChange: (active: boolean): void => {
              if (active === this.navigationActive) return;
              this.navigationActive = active;
              this.projectionScrollGeneration += 1;
              if (active) this.initialListPositionReady = true;
              else {
                this.rebuildProjection(this.activeTab, this.ascending, this.searchQuery, false);
                if (this.positioningMounted) this.scheduleOpenPositioning();
              }
            },
            onDeleteBookmarks: (times: number[]): void => { if (this.bookmarkActionsEnabled) this.onDeleteBookmarks(times); },
            onDownloadChapter: (chapterIndex: number): void => this.onDownloadChapter(chapterIndex),
            onCreateChapterStartBookmark: (request: ReaderDirectoryChapterStartBookmarkRequest): void =>
              { if (this.bookmarkActionsEnabled) this.onCreateChapterStartBookmark(request); },
          });
        } else {
          this.flatChapterList();
        }
      }
      .width(this.innerWidth())
      .height(this.chapterListHeight())
    }
    .width('100%')
    .height(this.chapterListHeight())
    .clip(true)
    .opacity(this.standaloneShort() || this.projectedEntries.length > 0 || this.navigationActive ? 1 : 0)
    .accessibilityLevel(this.standaloneShort() || this.initialListPositionReady ? 'auto' : 'no-hide-descendants')
    .hitTestBehavior((this.standaloneShort() ? this.chapterActionsEnabled : this.initialListPositionReady) ? HitTestMode.Default : HitTestMode.None);
  }

  @Builder
  private flatChapterList() {
    ReaderDirectoryList({
      entries: this.projectedEntries,
      prefixHeight: this.standalonePrefixHeight(),
      prefixBuilder: (): void => { this.standalonePrefix(); },
      emptyBuilder: (): void => { if (this.flowCatalogFooter()) this.standaloneCatalogState(); },
      tailHeight: this.flowCatalogFooter() ? this.standaloneFooterHeight() : 0,
      tailBuilder: (): void => { this.catalogFooter(); },
      rowHeight: this.directoryRowHeight(),
      expandedLayout: this.expandedLayout && this.detailPage,
      listPaddingX: TOK_SPACE_CONTROL_INLINE,
      listPaddingY: 5,
      edgeEffectMode: EdgeEffect.Spring,
      scroller: this.listScroller,
      onViewportChanged: (_width: number, height: number): void => this.onListViewportChanged(height),
      onFirstLayout: (): void => this.onListFirstLayout(),
      onUserScrollIntent: (): void => this.onListUserScroll(),
      rowBuilder: (item: RepeatItem<LocalReadingTocEntry>): void => { this.chapterRow(item.item); },
    });
  }

  @Builder
  private chapterRow(entry: LocalReadingTocEntry) {
    ReaderDirectoryChapterRow({
      variant: 'standalone',
      entry: entry,
      rowHeight: this.directoryRowHeight(),
      expandedLayout: this.expandedLayout && this.detailPage,
      currentChapterIndex: this.currentChapterIndex,
      chapterDownloadEnabled: this.chapterDownloadEnabled,
      chapterStartBookmarkCreationEnabled: this.chapterStartBookmarkCreationEnabled,
      bookmarkActionsEnabled: this.bookmarkActionsEnabled,
      canActOnEntry: (current: LocalReadingTocEntry): boolean =>
        sameReaderDirectoryData([current], [entry]) && this.flatChapterIsCurrent(entry),
      onSelectChapter: this.onSelectChapter,
      onDownloadChapter: this.onDownloadChapter,
      onDeleteBookmarks: (times: number[]): void => { if (this.bookmarkActionsEnabled) this.onDeleteBookmarks(times); },
      onCreateChapterStartBookmark: (request: ReaderDirectoryChapterStartBookmarkRequest): void => {
        if (this.bookmarkActionsEnabled) this.onCreateChapterStartBookmark(request);
      },
    });
  }

  private flatChapterIsCurrent(entry: LocalReadingTocEntry): boolean {
    if (!this.panelInputCurrent() || !this.initialListPositionReady ||
      this.navigationActive || entry.navigable === false) {
      return false;
    }
    const current = this.projectedByIndex.get(entry.index);
    return current !== undefined && sameReaderDirectoryData([entry], [current]);
  }

  private panelInputCurrent(): boolean {
    return this.positioningMounted && this.chapterActionsEnabled && (this.inputCurrent?.() ?? true);
  }

  /**
   * Explicit tab switch: the projection always receives the next tab value.
   * Never reads the freshly written `activeTab` back — on the device runtime
   * that read can still expose the previous value, keeping the old projection.
   */
  private switchTab(nextTab: string): void {
    if (!this.panelInputCurrent()) return;
    this.activeTab = nextTab;
    this.rebuildProjection(nextTab, this.ascending, this.searchQuery);
    this.beginListPositioning(nextTab);
    if (nextTab === 'bookmarks') this.navigationActive = false;
  }

  private selectBookmark(bookmarkId: string, chapterIndex: number, chapterOffset: number, positionScope?: RemoteReadingPositionScope): void {
    if (!this.panelInputCurrent()) return;
    if (this.onSelectBookmark !== undefined) {
      this.onSelectBookmark(bookmarkId, chapterIndex, chapterOffset, positionScope);
      return;
    }
    // Legacy fallback until the owner wires exact-offset selection.
    this.onSelectChapter(chapterIndex);
  }

  @Builder
  private bookmarkBody() {
    FullDirectoryBookmarkBody({
      standaloneShort: this.standaloneShort(),
      bookmarkLoadFailed: this.bookmarkLoadFailed,
      bookmarkTabLoading: this.bookmarkTabLoading,
      bookmarkLoadMessage: this.bookmarkLoadMessage,
      searchQuery: this.searchQuery,
      projectedBookmarks: this.projectedBookmarks,
      shortActionKey: this.shortBookmarkStateActionKey(),
      listOpenRevision: this.listPositioning.listOpenRevision,
      rowWidth: this.bookmarkRowWidth(),
      standaloneSize: this.standaloneBookmarkSize(),
      prefixHeight: this.standalonePrefixHeight(),
      listPaddingX: TOK_SPACE_CONTROL_INLINE,
      listPaddingY: 4,
      initialListPositionReady: this.initialListPositionReady,
      chapterActionsEnabled: this.chapterActionsEnabled,
      bodyViewportHeight: this.bookmarkListHeight(),
      listScroller: this.listScroller,
      prefixBuilder: (): void => { this.standalonePrefix(); },
      onShortAction: (generation: number): void => this.shortBookmarkStateAction(generation),
      onRetryBookmarkLoad: (): void => { if (this.panelInputCurrent()) this.onRetryBookmarkLoad(); },
      onEmptyAction: (generation: number, filtered: boolean): void => this.bookmarkEmptyAction(generation, filtered),
      onViewportChanged: (height: number): void => this.onListViewportChanged(height),
      onFirstLayout: (): void => this.onListFirstLayout(),
      onUserScrollIntent: (): void => this.onListUserScroll(),
      onSelectBookmark: (bookmarkId: string, chapterIndex: number, chapterOffset: number, positionScope?: RemoteReadingPositionScope): void => {
        this.selectBookmark(bookmarkId, chapterIndex, chapterOffset, positionScope);
      },
    });
  }

  @Builder
  private catalogFooter() {
    Stack({ alignContent: Alignment.Top }) {
      ReaderDirectoryQuickActions({
        title: this.currentTitle(),
        scheme: this.appThemeScheme,
        fontScale: this.fontScale(),
        locateEnabled: this.panelInputCurrent() && this.currentEntry() !== undefined,
        edgeEnabled: this.panelInputCurrent() && (this.projectedEntries.length > 0 || this.navigationActive),
        onLocateCurrent: (): void => this.locateCurrent(),
        onTop: (): void => this.handleControl('top'),
        onBottom: (): void => this.handleControl('bottom'),
      }).width(Math.min(540, this.innerWidth()));
    }.width('100%').height(this.standaloneFooterHeight()).clip(false);
  }

  private locateCurrent(): void {
    if (!this.panelInputCurrent() || this.activeTab !== 'directory' || this.currentEntry() === undefined) return;
    this.searchDraft = '';
    this.searchQuery = '';
    this.rebuildProjection('directory', this.ascending, '');
    this.locateCurrentRevision += 1;
    this.beginListPositioning('directory', false);
  }

  private applySearch(value: string = this.searchDraft): void {
    const nextQuery = value.trim();
    if (nextQuery === this.searchQuery) return;
    this.searchQuery = nextQuery;
    if (this.activeTab === 'directory' && nextQuery.length === 0) {
      this.navigationInteracted = false;
      if (this.navigationActive && this.currentChapterIndex >= 0) {
        this.locateCurrentRevision += 1;
        return;
      }
      this.rebuildProjection(this.activeTab, this.ascending, nextQuery);
      this.beginListPositioning('directory');
      return;
    }
    this.rebuildProjection(this.activeTab, this.ascending, nextQuery);
    this.scheduleProjectionTopScroll();
  }

  private clearCatalogSearch(): void {
    if (!this.panelInputCurrent() || this.activeTab !== 'directory' || this.searchQuery.length === 0) return;
    this.searchDraft = '';
    this.applySearch('');
  }

  private shortBookmarkStateActionKey(): number {
    return this.listPositioning.listOpenRevision * 3 + (this.bookmarkLoadFailed ? 2 : this.searchQuery.length > 0 ? 1 : 0);
  }

  private shortBookmarkStateAction(generation: number): void {
    if (!this.panelInputCurrent() || this.activeTab !== 'bookmarks' || generation !== this.shortBookmarkStateActionKey()) return;
    if (this.bookmarkLoadFailed) this.onRetryBookmarkLoad();
    else this.bookmarkEmptyAction(this.listPositioning.listOpenRevision, this.searchQuery.length > 0);
  }

  private bookmarkEmptyAction(generation: number, filtered: boolean): void {
    if (!this.panelInputCurrent() || this.activeTab !== 'bookmarks' || generation !== this.listPositioning.listOpenRevision ||
      this.bookmarkLoadFailed || this.bookmarkTabLoading || this.projectedBookmarks.length !== 0 ||
      filtered !== (this.searchQuery.length > 0)) return;
    if (!filtered) {
      this.switchTab('directory');
      return;
    }
    this.searchDraft = '';
    this.searchQuery = '';
    this.rebuildProjection('bookmarks', this.ascending, '');
    this.scheduleProjectionTopScroll();
  }

  private handleControl(kind: string): void {
    if (!this.panelInputCurrent()) return;
    if (kind === 'search') {
      this.applySearch();
      return;
    }
    if (kind === 'top' || kind === 'bottom') {
      const localBookId = this.activeTab === 'directory' && this.bookmarkIdentity !== undefined ?
        readerDirectoryScopeKey(this.bookmarkIdentity.sourceId, this.bookmarkIdentity.bookId) : undefined;
      if (localBookId !== undefined) readerDirectorySignalScrollIntent(localBookId);
      this.cancelProjectionTopScroll();
      this.listScroller.scrollEdge(kind === 'top' ? Edge.Top : Edge.Bottom);
      if (localBookId !== undefined) readerDirectorySignalScrollCommand(localBookId);
      return;
    }
    // Do not read @State back in the same event after assigning it. On the
    // current device runtime that read can still expose the previous value,
    // making the arrow update while the projected data keeps the old order.
    const nextAscending = !this.ascending;
    this.ascending = nextAscending;
    this.rebuildProjection(this.activeTab, nextAscending, this.searchQuery);
    this.scheduleProjectionTopScroll();
  }

  private onEntriesChanged(): void {
    if (!this.positioningMounted) return;
    this.pendingEntries = this.entries;
    this.scheduleDeferredMutationFlush();
  }

  private onReadingAnchorChanged(): void {
    if (!this.positioningMounted) return;
    this.deferredReadingAnchor = true;
    this.scheduleDeferredMutationFlush();
  }

  /**
   * Coalesce all @Watch notifications into one next-turn transaction. ArkUI
   * can invoke these callbacks while a Repeat/List subtree is being rendered;
   * writing @State there makes the native virtual extent change mid-render.
   * The mutation generation notices writes that arrive while a flush is
   * running and drains one more turn; the lifecycle generation prevents a
   * retained panel from applying work after it disappeared and reappeared.
   */
  private scheduleDeferredMutationFlush(): void {
    this.deferredMutationGeneration += 1;
    const lifecycleGeneration = this.deferredLifecycleGeneration;
    if (this.deferredFlushScheduled && this.deferredFlushLifecycleGeneration === lifecycleGeneration) return;
    this.deferredFlushScheduled = true;
    this.deferredFlushLifecycleGeneration = lifecycleGeneration;
    setTimeout((): void => {
      if (!this.positioningMounted || lifecycleGeneration !== this.deferredLifecycleGeneration ||
        this.deferredFlushLifecycleGeneration !== lifecycleGeneration) return;
      this.deferredFlushScheduled = false;
      this.deferredFlushLifecycleGeneration = -1;
      const generation = this.deferredMutationGeneration;
      this.flushDeferredMutations();
      if (generation !== this.deferredMutationGeneration && !this.deferredFlushScheduled &&
        this.positioningMounted) {
        this.scheduleDeferredMutationFlush();
      }
    }, 0);
  }

  private flushDeferredMutations(): void {
    const entries = this.pendingEntries;
    this.pendingEntries = undefined;
    const anchorChanged = this.deferredReadingAnchor;
    this.deferredReadingAnchor = false;
    if (entries !== undefined && !sameReaderDirectoryData(this.admittedEntries, entries)) {
      const previousOffset = this.projectionRestoreOffset ?? this.readListOffset();
      this.admitCatalogEntries(entries);
      this.projectionScrollGeneration += 1;
      this.rebuildProjection(this.activeTab, this.ascending, this.searchQuery);
      if (this.awaitingReadingAnchor) this.beginListPositioning(this.positioningTab, false);
      if (this.listPositioning.status === 'pending') {
        this.scheduleOpenPositioning();
      } else if (previousOffset !== undefined) {
        this.projectionRestoreOffset = previousOffset;
        this.scheduleRetainedOffset(previousOffset);
      }
    } else if (anchorChanged && this.awaitingReadingAnchor) {
      this.beginListPositioning(this.positioningTab, false);
    }
  }

  private admitCatalogEntries(entries: LocalReadingTocEntry[]): void {
    const revision = this.directoryPublication.publish(entries);
    const admitted = this.directoryPublication.entriesAt(revision);
    this.directoryDataRevision = revision;
    this.admittedEntries = admitted;
    this.catalogOrdinals.clear();
    admitted.forEach((entry: LocalReadingTocEntry, index: number): void => { this.catalogOrdinals.set(entry.index, index); });
  }

  private canonicalOrdinal(chapterIndex: number): number {
    return this.catalogOrdinals.get(chapterIndex) ?? -1;
  }

  private beginListPositioning(tab: string, resetViewport: boolean = true): void {
    this.standaloneRestoreGeneration += 1;
    this.standaloneRestoreAnchor = undefined;
    this.admitStandaloneLayout();
    const previousTab = this.positioningTab;
    this.positioningTab = tab;
    this.projectionScrollGeneration += 1;
    this.projectionRestoreOffset = undefined;
    // A retained native List often keeps the same measured viewport across a
    // close/reopen. Do not erase that measurement: doing so leaves positioning
    // pending forever because ArkUI does not necessarily emit a second
    // onAreaChange for an unchanged retained node. A tab switch mounts a
    // different List and intentionally waits for its first layout.
    if (resetViewport && previousTab !== tab) this.listViewportHeight = 0;
    this.initialListPositionReady = false;
    const ordinal = this.canonicalOrdinal(this.currentChapterIndex);
    if (!this.positioningMounted || ordinal < 0) {
      const browseWithoutAnchor = this.positioningMounted && ordinal < 0 &&
        this.allowUnanchoredBrowse;
      this.awaitingReadingAnchor = !browseWithoutAnchor;
      this.listPositioning = endReaderControlListOpen(this.listPositioning);
      this.initialListPositionReady = browseWithoutAnchor;
      return;
    }
    this.awaitingReadingAnchor = false;
    this.listPositioning = beginReaderControlListOpen(this.listPositioning, `mounted-directory:${tab}`, ordinal);
    this.scheduleOpenPositioning();
  }

  private onListViewportChanged(height: number): void {
    this.listViewportHeight = height;
    this.restoreStandaloneLayout();
    this.scheduleOpenPositioning();
  }

  /**
   * ReaderDirectoryList reports its first native layout independently of
   * area-change delivery.  HarmonyOS can suppress an onAreaChange callback
   * when an ancestor is clipped during a morph; without this second signal the
   * list remained permanently pending/transparent in the Quick endpoint.
   */
  private onListFirstLayout(): void {
    if (!this.positioningMounted) return;
    if (this.listViewportHeight <= 0 && this.positioningTab === 'directory') {
      this.listViewportHeight = this.chapterListHeight();
    }
    this.scheduleOpenPositioning();
    this.restoreStandaloneLayout();
  }

  private onListUserScroll(): void {
    this.standaloneRestoreGeneration += 1;
    this.standaloneRestoreAnchor = undefined;
    this.listPositioning = markReaderControlListUserScrolled(
      this.listPositioning, this.listPositioning.listOpenRevision);
    this.navigationInteracted = true;
    this.projectionRestoreOffset = undefined;
    this.awaitingReadingAnchor = false;
    this.initialListPositionReady = true;
    this.projectionScrollGeneration += 1;
  }

  private scheduleOpenPositioning(): void {
    if (!this.positioningMounted || this.navigationActive || this.listPositioning.status !== 'pending') return;
    const openRevision = this.listPositioning.listOpenRevision;
    const generation = this.projectionScrollGeneration;
    const context = this.getUIContext();
    context.postFrameCallback(new ReaderPostLayoutFrame(context, (): void => {
      if (!this.positioningMounted || generation !== this.projectionScrollGeneration ||
        openRevision !== this.listPositioning.listOpenRevision || this.listViewportHeight <= 0 ||
        this.navigationActive || this.listPositioning.status !== 'pending') return;
      const tab = this.positioningTab;
      const viewport = buildOpenListViewport(
        tab, this.flowCatalogFooter(), this.standalonePrefixHeight(),
        this.standaloneFooterHeight(), this.listRowHeight(tab), this.listViewportHeight,
        this.listPositioning.currentChapterOrdinal, this.catalogOrdinals,
        this.projectedEntries, this.projectedBookmarks,
      );
      const prepared = prepareReaderControlListPosition(this.listPositioning, openRevision,
        tab !== 'bookmarks' || (!this.bookmarkTabLoading && !this.bookmarkLoadFailed), viewport);
      this.listPositioning = prepared.state;
      const command = prepared.command;
      if (command === undefined || !readerControlListPositionIsCurrent(this.listPositioning, command)) return;
      try {
        this.listScroller.scrollTo({ xOffset: 0, yOffset: command.yOffset,
          animation: { duration: 0, curve: Curve.Linear } });
        this.listPositioning = commitReaderControlListPosition(this.listPositioning, command);
        this.initialListPositionReady = true;
      } catch (_error) {
        // Keep this opening pending until the real list has a usable layout.
      }
    }));
  }

  private readListOffset(): number | undefined {
    try {
      const offset = this.listScroller.currentOffset().yOffset;
      return Number.isFinite(offset) ? Math.max(0, offset) : undefined;
    } catch (_error) {
      return undefined;
    }
  }

  private scheduleRetainedOffset(offset: number): void {
    const generation = this.projectionScrollGeneration;
    const openRevision = this.listPositioning.listOpenRevision;
    setTimeout((): void => {
      if (!this.positioningMounted || generation !== this.projectionScrollGeneration ||
        openRevision !== this.listPositioning.listOpenRevision || this.listPositioning.status === 'pending') return;
      try {
        this.listScroller.scrollTo({ xOffset: 0, yOffset: offset,
          animation: { duration: 0, curve: Curve.Linear } });
        this.projectionRestoreOffset = undefined;
      } catch (_error) { /* Scroller unbound after panel close; pending restore offset is retained. */ }
    }, 0);
  }

  private currentStandaloneLayoutKey(): string {
    return `${this.activeTab}:${this.standaloneShort()}:${this.panelWidth()}:${this.panelHeight()}:${this.fontScale()}`;
  }

  private admitStandaloneLayout(): void {
    this.standaloneLayoutKey = this.currentStandaloneLayoutKey();
    this.standaloneLayoutPrefix = this.standalonePrefixHeight();
    this.standaloneLayoutRowHeight = this.listRowHeight(this.activeTab);
  }

  private onStandaloneLayoutChanged(): void {
    if (!this.positioningMounted || this.standaloneLayoutKey.length === 0 ||
      this.currentStandaloneLayoutKey() === this.standaloneLayoutKey || this.listPositioning.status === 'pending') return;
    if (this.standaloneRestoreAnchor === undefined) {
      const offset = this.readListOffset();
      if (offset === undefined) return;
      this.standaloneRestoreAnchor = offset < this.standaloneLayoutPrefix ? -1 :
        Math.max(0, offset - this.standaloneLayoutPrefix) / Math.max(1, this.standaloneLayoutRowHeight);
    }
  }

  private restoreStandaloneLayout(): void {
    const anchor = this.standaloneRestoreAnchor;
    if (anchor === undefined || !this.positioningMounted) return;
    const generation = ++this.standaloneRestoreGeneration, lifecycle = this.deferredLifecycleGeneration;
    const key = this.currentStandaloneLayoutKey(), opening = this.listPositioning.listOpenRevision;
    const offset = anchor < 0 ? 0 : this.standalonePrefixHeight() + anchor * this.listRowHeight(this.activeTab);
    setTimeout((): void => {
      if (!this.positioningMounted || lifecycle !== this.deferredLifecycleGeneration || generation !== this.standaloneRestoreGeneration ||
        key !== this.currentStandaloneLayoutKey() || opening !== this.listPositioning.listOpenRevision ||
        this.listPositioning.status === 'pending') return;
      try {
        this.listScroller.scrollTo({ xOffset: 0, yOffset: offset, animation: { duration: 0, curve: Curve.Linear } });
        this.standaloneRestoreAnchor = undefined;
        this.admitStandaloneLayout();
      } catch (_) { /* A later native layout may complete this same bounded transfer. */ }
    }, 0);
  }

  /**
   * Pure parameterized projection: tab, sort direction and search query are
   * always explicit arguments. Never reads a @State written in the same event
   * — the device runtime can still expose the previous value there.
   */
  private rebuildProjection(tab: string, ascending: boolean, query: string,
    treeActive: boolean = this.navigationActive): void {
    if (tab === 'directory' && treeActive) return;
    const entries = this.mangaSearch ? this.mangaContext.resolve(this.admittedEntries) : this.admittedEntries;
    this.projectedByIndex.clear();
    if (tab === 'bookmarks') {
      this.projectedEntries = [];
      this.projectedBookmarks = projectReaderBookmarkRows(entries, query, this.bookmarkIdentity);
      this.bookmarkTabLoading = readerBookmarkLoadState(entries) === 'loading';
      return;
    }
    const chapters = projectReaderDirectoryEntries(entries, query, ascending, this.mangaSearch);
    for (const entry of chapters) this.projectedByIndex.set(entry.index, entry);
    this.projectedEntries = chapters;
    this.projectedBookmarks = [];
    this.bookmarkTabLoading = false;
  }

  private scheduleProjectionTopScroll(): void {
    if (this.navigationActive) return;
    this.onListUserScroll();
    this.projectionScrollGeneration += 1;
    const generation = this.projectionScrollGeneration;
    setTimeout((): void => {
      if (generation !== this.projectionScrollGeneration || this.navigationActive) return;
      this.listScroller.scrollEdge(Edge.Top);
    }, 0);
  }

  private cancelProjectionTopScroll(): void {
    this.onListUserScroll();
    this.projectionScrollGeneration += 1;
  }

  private searchPlaceholder(): string {
    if (this.activeTab === 'bookmarks') return '搜索书签内容';
    return '搜索章节名称…';
  }

  private panelWidth(): number { return computePanelWidth(this.baseGeometrySpec()); }
  private innerWidth(): number { return computeInnerWidth(this.baseGeometrySpec()); }
  private panelHeight(): number { return computePanelHeight(this.baseGeometrySpec()); }
  private fontScale(): number { this.readerWindowMetricsRevision; return directoryFontScale(readerWindowMetrics().systemFontScale); }
  private panelHeaderHeight(): number { return computePanelHeaderHeight(this.fontScale()); }
  private collapseHeight(): number { return computeCollapseHeight(this.fontScale()); }
  private catalogToolbar(): boolean { return this.activeTab === 'directory'; }
  private queryHeight(): number { return computeQueryHeight(this.fontScale()); }
  private tabStripHeight(): number { return this.tabHeight() + 6; }
  private toolbarInputMinimumWidth(innerWidth?: number): number {
    const scale = this.fontScale();
    const ready = readerFontFamilyReady(TYPE_SEARCH_DIRECTORY_INPUT.fontFamily);
    const key = `${this.searchPlaceholder()}:${this.readerWindowMetricsRevision}:${ready}`;
    if (key === this.toolbarInputWidthKey) return this.toolbarInputWidthCached;
    const fallback = Math.max(44, TYPE_SEARCH_DIRECTORY_INPUT.fontSizeFp * 6 * scale);
    if (!ready) return fallback;
    const context = this.getUIContext();
    const maxWidth = innerWidth ?? this.innerWidth();
    const placeholder = measureReaderControlText(context, this.searchPlaceholder(), TYPE_SEARCH_DIRECTORY_INPUT, maxWidth);
    const glyph = measureReaderControlText(context, '字', TYPE_SEARCH_DIRECTORY_INPUT, maxWidth);
    if (placeholder === undefined || glyph === undefined) return fallback;
    const width = Math.max(fallback, Math.min(placeholder.singleLineWidthVp, glyph.singleLineWidthVp * 6));
    this.toolbarInputWidthKey = key;
    this.toolbarInputWidthCached = width;
    return width;
  }
  private searchControlsHeight(): number { return computeSearchControlsHeight(this.geometrySpec()); }
  private heights(): ReaderFullDirectoryHeights { return computeDirectoryHeights(this.geometrySpec()); }
  private bodyContentHeight(): number { return this.heights().body; }
  private chapterListHeight(): number { return computeChapterListHeight(this.geometrySpec()); }
  private bookmarkListHeight(): number { return computeBookmarkListHeight(this.geometrySpec()); }
  private bookmarkBodyViewportHeight(): number { return computeBookmarkBodyViewportHeight(this.geometrySpec()); }
  private gripLeft(): number { return Math.min(this.expandedLayout ? 489 : 134, Math.max(0, this.panelWidth() - 42)); }
  private directoryRowHeight(): number { return computeDirectoryRowHeight(this.baseGeometrySpec()); }
  private bookmarkRowWidth(): number { return computeBookmarkRowWidth(this.baseGeometrySpec()); }
  private standaloneBookmarkSize(rowWidth?: number): ReaderStandaloneBookmarkSize | undefined {
    if (this.readerWindowMetricsRevision < 0) return undefined;
    return measureReaderStandaloneBookmark(this.getUIContext(), rowWidth ?? this.bookmarkRowWidth(), this.fontScale());
  }
  private listRowHeight(tab: string): number { return computeListRowHeight(this.geometrySpec(), tab); }
  private tabHeight(): number { return computeTabHeight(this.fontScale()); }
  private activeTabLineWidth(): number { return Math.min(this.expandedLayout ? 176 : 83, Math.max(0, (this.innerWidth() - TOK_SPACE_XS * 2) / 2)); }
  private isCurrent(entry: LocalReadingTocEntry): boolean { return entry.index === this.currentChapterIndex; }
  private currentEntry(): LocalReadingTocEntry | undefined { return this.directoryPublication.entryAt(this.directoryDataRevision, this.currentChapterIndex); }
  private currentTitle(): string {
    const entry = this.currentEntry();
    return entry === undefined ? '尚未开始阅读' : readerDirectoryChapterTitle(entry);
  }
}
