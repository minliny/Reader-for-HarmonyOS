import { sameDirectoryView } from '../application/ReaderDirectoryPageCache';
import { readerMotionAnimateParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerPressOpacity, readerPressScale, readerAnimatePress, ReaderDelayedRowPress }
  from '../../../ui/foundation/ReaderPressMotion';
import { type ReaderDirectoryDataPublication, sameReaderDirectoryData } from '../../../common/reading/ReaderDirectoryDataSnapshot';
import type { ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { RemoteReadingPositionScope } from '../../../common/reading/RemoteReadingPositionMigration';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderRecoveryAction } from '../../../ui/feedback/ReaderRecoveryAction';
import { ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { ReaderActionAccessibility } from '../../../ui/controls/ReaderActionAccessibility';
import { ReaderScrollLayout, readerScrollDistanceFromTop, readerScrollEndOffset, readerScrollStartOffset } from '../../../ui/layout/ReaderScrollLayout';
import { mangaSheetFontsReady, prepareMangaSheetFonts } from '../../../ui/foundation/ReaderFonts';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import {
  ReaderDirectoryLocalPreparation,
  ReaderDirectoryNavigationGateway,
  allocateReaderDirectorySurfaceId,
  backfillRetainedReaderDirectoryNavigation,
  isReaderDirectoryTargetRetryable,
  isReaderDirectoryViewStale,
  withReaderDirectoryViewId,
  openReaderDirectoryNavigation,
  readerDirectoryDeleteViewportAnchor,
  readerDirectoryNoteMissingNavigation,
  readerDirectoryObserveScrollCommand,
  readerDirectoryObserveScrollIntent,
  readerDirectorySaveViewportAnchor,
  readerDirectoryScopeKey,
  readerDirectoryToggleCollapsed,
  readerDirectoryViewportAnchor,
  type ReaderDirectoryBackfillResult,
  type ReaderDirectoryNavigationNode,
  type ReaderDirectoryNavigationPort,
  type ReaderDirectoryNavigationPortFactory,
  type ReaderDirectoryNavigationQuery,
  type ReaderDirectoryNavigationReady,
  type ReaderDirectorySurfaceScope,
  type ReaderDirectoryViewportAnchor,
} from '../application/ReaderDirectoryNavigation';
import { readerDirectoryNavigationRowKey, resolveReaderDirectoryNavigationRowMetrics, type ReaderDirectoryNavigationRowMetrics } from '../presentation/ReaderDirectoryProjection';
import { readerDirectoryBookmarkMarkerState, type ReaderDirectoryChapterStartBookmarkRequest } from '../presentation/ReaderBookmarkProjection';
import {
  DIRECTORY_PAGE_SIZE,
  ReaderDirectoryMangaEmptyState,
  ReaderDirectoryNavigationDataSource,
  cacheReaderDirectoryNavigationPage,
  cachedDirectoryPage,
  collectChapterEntriesDiff,
  computeMangaAccessoryWidth,
  createMangaGridProjectionState,
  createMangaNodeDisplayCache,
  formatMangaRowAccessibility,
  formatMangaStatusText,
  isDownloadStateVisualAllowed,
  isMangaGridRowPlacement,
  mangaGridPlacementForNode,
  resetMangaGridProjectionState,
  resolveDirectoryPositionPlan,
  resolveMangaCellBottom,
  resolveMangaCellLabelNumber,
  resolveMangaCellPartText,
  resolveMangaCellTop,
  resolveMangaContextTitle,
  resolveMangaDisplayProjection,
  resolveMangaGridIrregularIndexes,
  resolveMangaGridSpanAt,
  resolvePositionStartExtraOffset,
  updateMangaGridProjection,
  type DirectoryPositionPlanSpec,
  type MangaGridProjectionState,
  type MangaNodeDisplayCache,
  type ReaderDirectoryNavigationItem,
  type ReaderDirectoryNavigationPendingPage,
} from './ReaderDirectoryNavigationDataSource';
import { READER_FONT_NOTO_SANS_SC_UI_REGULAR } from '../../../ui/foundation/ReaderFontFamilies';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { MANGA_DIRECTORY_VISUAL, mangaDirectoryColor, mangaDirectoryScale } from '../../../ui/patterns/MangaDirectoryVisual';
import { ReaderDirectoryChapterRow } from './ReaderDirectoryChapterRow';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import type { MangaDirectoryNodePlacement } from '../../../ui/patterns/MangaDirectoryLayout';
import { LengthMetrics } from '@kit.ArkUI';

export function shouldStartDirectoryFilterAtTop(
  mangaFullCatalog: boolean,
  locate: boolean,
  query: string,
  consumedFilter: string,
  filter: string,
): boolean {
  if (locate || consumedFilter === filter) return false;
  return mangaFullCatalog || query.trim().length > 0;
}

interface ReaderDirectoryReadResult {
  readonly view: ReaderDirectoryNavigationReady;
  readonly filter: string;
}

interface MangaCatalogRowPaint {
  readonly node: ReaderDirectoryNavigationNode;
  readonly key: string;
  readonly grid: boolean;
  readonly current: boolean;
  readonly label: string;
  readonly context: string;
  readonly status: string;
  readonly accessibility: string;
  readonly foldVisible: boolean;
  readonly downloadVisible: boolean;
  readonly downloadLabel: string;
  readonly top: number;
  readonly bottom: number;
  readonly inset: number;
}

@Component
export struct ReaderDirectoryNavigationSurface {
  inputCurrent: (() => boolean) | undefined = undefined;
  chapterInputCurrent: ((chapter: LocalReadingTocEntry) => boolean) | undefined = undefined;
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @Prop @Watch('onIdentityChanged') bookId: string = '';
  @Prop @Watch('onIdentityChanged') sourceId: string = 'local';
  @Prop @Watch('onQueryChanged') query: string = '';
  @Prop @Watch('onViewInputsChanged') ascending: boolean = true;
  @Prop @Watch('onViewInputsChanged') currentChapterIndex: number = -1;
  @Prop @Watch('onViewInputsChanged') currentChapterOffsetScalar: number = 0;
  @Prop @Watch('onPendingChapterChanged') pendingChapterIndex: number = -1;
  @Prop @Watch('onLocateCurrent') locateCurrentRevision: number = 0;
  @Prop @Watch('onIdentityChanged') openRevision: string = '';
  @Prop @Watch('onRefreshRevisionChanged') refreshRevision: number = 0;
  @Prop prepareLocalTxt: boolean = false;
  @Prop interacted: boolean = false;
  @Prop @Watch('relayout') rowHeight: number = 44;
  @Prop compactSheet: boolean = false;
  @Prop expandedLayout: boolean = false;
  @Prop mangaDisplay: boolean = false;
  @Prop mangaFullCatalog: boolean = false;
  @Prop mangaRowMinHeight: number = 58;
  @Prop mangaCatalogDisplay: boolean = false;
  @Prop @Watch('relayout') mangaQuickDisplay: boolean = false;
  @Prop mangaCatalogNarrow: boolean | undefined = undefined;
  @Prop mangaInitialViewportWidth: number = 0;
  @Prop mangaVisibleTopInset: number = 0;
  @Prop mangaCurrentOpenInset: number = 50;
  @Prop mangaScheme: string = '';
  @Prop listPaddingX: number = 10;
  @Prop listPaddingRight: number = -1;
  @Prop listPaddingY: number = 5;
  @Prop scrollLayout: ReaderScrollLayout = new ReaderScrollLayout(0, 0, 'contentOffset');
  @Prop listPaddingTop: number = -1;
  @Prop listPaddingBottom: number = -1;
  @Prop edgeEffectMode: EdgeEffect = EdgeEffect.None;
  @Prop @Watch('onInteractionChanged') interactionEnabled: boolean = true;
  chapterEntries: LocalReadingTocEntry[] = [];
  directoryPublication: ReaderDirectoryDataPublication | undefined = undefined;
  @Prop @Watch('onChapterEntriesChanged') directoryEntriesRevision: number = 0;
  @Prop showLoadStatus: boolean = true;
  @Prop chapterDownloadEnabled: boolean = false;
  @Prop chapterDownloadActionsEnabled: boolean = false;
  @Prop chapterStartBookmarkCreationEnabled: boolean = false;
  @Prop bookmarkActionsEnabled: boolean = true;
  @Prop @Watch('relayout') headerCount: number = 0;
  @Prop @Watch('relayout') prefixHeight: number = 0;
  @Prop tailHeight: number = 0;
  @Prop @Watch('relayout') prefixIdentity: string = '';
  @Prop @Watch('onPrefixReveal') prefixRevealRevision: number = 0;
  @Prop verificationChapterActions: boolean = false;
  @BuilderParam prefixBuilder: () => void = this.emptyPrefix;
  @BuilderParam mangaTailBuilder: () => void = this.emptyPrefix;
  @BuilderParam tailBuilder: () => void = this.emptyPrefix;
  scroller: Scroller | undefined = undefined;
  private readonly ownedScroller: Scroller = new Scroller();
  onSelectTarget: (chapterIndex: number, chapterOffsetScalar: number, positionScope?: RemoteReadingPositionScope, directoryTargetProof?: ReaderDirectoryTargetProof) => void =
    (_chapterIndex: number, _chapterOffsetScalar: number, _positionScope?: RemoteReadingPositionScope, _directoryTargetProof?: ReaderDirectoryTargetProof): void => {};
  onUserScrollIntent: () => void = (): void => {};
  onObservedScrollSettled: (() => void) | undefined = undefined;
  onFirstLayout: () => void = (): void => {};
  onScrollOffset: (offset: number) => void = (_offset: number): void => {};
  onTreeStateChange: (active: boolean) => void = (_active: boolean): void => {};
  onClearSearch: () => void = (): void => {};
  onDeleteBookmarks: (times: number[]) => void = (_times: number[]): void => {};
  onDownloadChapter: (chapterIndex: number) => void = (_chapterIndex: number): void => {};
  onCreateChapterStartBookmark: (request: ReaderDirectoryChapterStartBookmarkRequest) => void =
    (_request: ReaderDirectoryChapterStartBookmarkRequest): void => {};
  navigationPortFactory: ReaderDirectoryNavigationPortFactory | undefined = undefined;

  @BuilderParam fallbackBuilder: () => void = this.emptyPrefix;
  @State private view: ReaderDirectoryNavigationReady | undefined = undefined;
  @State private pending: boolean = false;
  @State private failed: boolean = false;
  @State private fontReady: boolean = false;
  @State private rulesPending: boolean = false;
  private readonly localPreparation = new ReaderDirectoryLocalPreparation();
  private readonly feedback = new ReaderTransientFeedback();
  private gateway: ReaderDirectoryNavigationPort | undefined = undefined;
  private runtime: ReaderRuntimeOwner | undefined = undefined;
  private surfaceInstanceId: string = allocateReaderDirectorySurfaceId();
  private windowId: string = '';
  private mounted: boolean = false;
  private generation: number = 0;
  private timer: number = -1;
  private deferred: boolean = false;
  private flat: boolean = false;
  private locate: boolean = false;
  private locateTicket: number = 0;
  private consumedLocateTicket: number = 0;
  private retriedStale: boolean = false;
  private previousQuery: string = '';
  private previousSort: boolean = true;
  private consumedFilter: string = '';
  private removeScrollObserver?: () => void;

  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @StorageProp('readerWindowMetricsRevision') private windowMetricsRevision: number = 0;
  @State private rowPresentationRevision: number = 0;
  @State private mangaViewportWidth: number = 0;
  private removeScrollCommand?: () => void;
  private treeScope: string = '';

  private dataSource: ReaderDirectoryNavigationDataSource =
    new ReaderDirectoryNavigationDataSource((offset: number): void => this.loadPage(offset));

  @State private chapterPressKey: string = '';
  private readonly chapterDelayedPress: ReaderDelayedRowPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.chapterPressKey = key; });
  });

  private treeGeneration: number = 0;
  private positionGeneration: number = 0;
  private layoutReady: boolean = false;
  private mangaViewportHeight: number = 0;
  private chapterByIndex: Map<number, LocalReadingTocEntry> = new Map<number, LocalReadingTocEntry>();
  private loadedChapters: Map<number, LocalReadingTocEntry> = new Map<number, LocalReadingTocEntry>();
  private chapterSource: LocalReadingTocEntry[] | undefined = undefined;
  private initialPositionPending: boolean = true;
  private positionPlan: DirectoryPositionPlanSpec | undefined = undefined;
  private firstVisibleIndex: number = 0;
  private selectionGeneration: number = 0;
  @State private resolvingNodeId: string = '';
  @State private pendingNodeId: string = '';
  @State private pendingNodeChapterIndex: number = -1;
  private pendingPages: ReaderDirectoryNavigationPendingPage[] = [];

  private readonly mangaGrid: MangaGridProjectionState = createMangaGridProjectionState();
  private mangaDisplayCache: MangaNodeDisplayCache = createMangaNodeDisplayCache();
  private gridOptions: GridLayoutOptions = { regularSize: [1, 1] };
  private mangaDragging: boolean = false;

  @Builder private emptyPrefix() {}

  aboutToAppear(): void {
    this.runtime = this.navigationPortFactory === undefined ? ReaderRuntimeOwner.current() : ReaderRuntimeOwner.directoryStateOwner();
    this.windowId = this.resolveWindowId();
    this.mounted = true;
    this.onIdentityChanged();
  }

  aboutToDisappear(): void {
    const anchorBookScope = this.treeScope.length > 0 ? this.treeScope : this.scope();
    this.resetTree(false);
    readerDirectoryDeleteViewportAnchor(anchorBookScope, this.anchorScope());
    this.mounted = false;
    this.invalidateRead();
    this.removeScrollObserver?.();
    this.removeScrollObserver = undefined;
    this.removeScrollCommand?.();
    this.removeScrollCommand = undefined;
    this.runtime = undefined;
    this.gateway = undefined;
    this.feedback.reset();
  }

  private scope(): string { return readerDirectoryScopeKey(this.sourceId, this.bookId); }

  private resolveWindowId(): string {
    try {
      const id = this.getUIContext().getWindowId();
      return Number.isFinite(id) ? String(id) : '';
    } catch (_error) {
      return '';
    }
  }

  private anchorScope(): ReaderDirectorySurfaceScope {
    const surfaceId = this.openRevision.length > 0
      ? `${this.openRevision}:${this.surfaceInstanceId}`
      : this.surfaceInstanceId;
    return { runtime: this.runtime, surfaceId, windowId: this.windowId };
  }

  private scrollScope(): ReaderDirectorySurfaceScope {
    return { runtime: this.runtime, surfaceId: this.openRevision, windowId: this.windowId };
  }

  private readonly directoryStateCurrent = (): boolean =>
    this.mounted && (this.runtime === undefined ? this.navigationPortFactory !== undefined : this.runtime.admitsDirectoryState());

  private inputEnabled(): boolean {
    return this.directoryStateCurrent() && this.interactionEnabled && (this.inputCurrent?.() ?? true);
  }

  private rowInput(): boolean {
    return this.inputEnabled() && !this.rulesPending && !this.failed;
  }

  private invalidateRead(): void {
    this.generation += 1;
    if (this.timer >= 0) clearTimeout(this.timer);
    this.timer = -1;
    this.pending = false;
  }

  private onIdentityChanged(): void {
    if (!this.directoryStateCurrent()) return;
    this.invalidateRead();
    this.removeScrollObserver?.();
    const scrollScope = this.scrollScope();
    this.removeScrollObserver = readerDirectoryObserveScrollIntent(this.scope(), (): void => this.userScroll(), scrollScope);
    this.removeScrollCommand?.();
    const scope = this.scope();
    this.removeScrollCommand = readerDirectoryObserveScrollCommand(scope, (): void => {
      setTimeout((): void => {
        if (this.mounted && this.scope() === scope) {
          if (this.view !== undefined) this.captureViewportAnchor();
          this.onScrollSettled();
        }
      }, 0);
    }, scrollScope);
    this.resetTree();
    this.onTreeStateChange(false);
    this.failed = false;
    this.flat = false;
    this.deferred = false;
    this.locate = false;
    this.locateTicket = 0;
    this.consumedLocateTicket = 0;
    this.rulesPending = false;
    this.retriedStale = false;
    this.consumedFilter = '';
    this.previousQuery = this.query;
    this.previousSort = this.ascending;
    this.fontReady = !this.mangaDisplay || mangaSheetFontsReady();
    this.gateway = this.navigationPortFactory !== undefined ? this.navigationPortFactory() :
      this.runtime === undefined ? undefined : new ReaderDirectoryNavigationGateway(this.runtime);
    this.open();
  }

  private hasPendingLocate(): boolean {
    return this.locate && this.locateTicket !== this.consumedLocateTicket;
  }

  private consumeLocate(): void {
    this.consumedLocateTicket = this.locateTicket;
    this.locate = false;
  }

  private onQueryChanged(): void {
    // User typing cancels any in-flight locate so the new query is never discarded.
    if (this.hasPendingLocate()) this.consumeLocate();
    this.relayout();
    this.onViewInputsChanged();
  }

  private onViewInputsChanged(): void {
    if (!this.mounted || this.flat) return;
    if (this.previousSort !== this.ascending && this.hasPendingLocate()) this.consumeLocate();
    const debounce = this.previousQuery !== this.query && this.previousSort === this.ascending && !this.hasPendingLocate();
    this.previousQuery = this.query;
    this.previousSort = this.ascending;
    this.retriedStale = false;
    if (!debounce) { this.open(); return; }
    this.invalidateRead();
    const revision = this.generation;
    this.timer = setTimeout((): void => {
      if (!this.mounted || revision !== this.generation) return;
      this.timer = -1;
      this.open();
    }, 150);
  }

  private onLocateCurrent(): void {
    if (!this.mounted || this.currentChapterIndex < 0) return;
    this.flat = false;
    this.locate = true;
    this.locateTicket += 1;
    this.retriedStale = false;
    this.open();
  }

  private onRefreshRevisionChanged(): void {
    if (!this.mounted) return;
    this.flat = false;
    this.rulesPending = true;
    this.relayout();
    this.retriedStale = false;
    this.open();
  }

  private onInteractionChanged(): void {
    this.relayout();
    if (!this.mounted || this.flat) return;
    if (!this.interactionEnabled && (this.pending || this.timer >= 0)) {
      this.invalidateRead();
      this.deferred = true;
    } else if (this.interactionEnabled && this.deferred) this.open();
  }

  private userScroll(): void {
    if (this.hasPendingLocate()) this.consumeLocate();
    this.positionGeneration += 1;
    this.initialPositionPending = false;
    this.positionPlan = undefined;
    if (this.pending || this.timer >= 0) {
      this.invalidateRead();
      // Keep the flat fallback visible while scrolling without permanently locking
      // out the volume tree; settle/query/sort/refresh retries the tree open.
      this.deferred = true;
      if (this.view === undefined) {
        const revision = this.generation;
        this.timer = setTimeout((): void => {
          if (!this.mounted || revision !== this.generation || this.flat || !this.deferred) return;
          this.timer = -1;
          this.open();
        }, 300);
      }
    }
    this.onUserScrollIntent();
  }

  private onScrollSettled(): void {
    this.onObservedScrollSettled?.();
    if (this.deferred && !this.flat) this.open();
  }

  private toggle(node: ReaderDirectoryNavigationNode): void {
    if (!this.rowInput() || this.view === undefined || !node.hasChildren) return;
    if (this.hasPendingLocate()) this.consumeLocate();
    this.captureViewportAnchor();
    readerDirectoryToggleCollapsed(this.scope(), this.view.navigationRevision, node.nodeId, this.directoryStateCurrent, this.runtime);
    this.retriedStale = false;
    this.open();
  }

  private async read(gateway: ReaderDirectoryNavigationPort, bookId: string, sourceId: string,
    current: () => boolean, retry: boolean): Promise<ReaderDirectoryReadResult | undefined> {
    const locateActive = this.hasPendingLocate();
    const query = locateActive ? '' : this.query;
    const filter = JSON.stringify([query.trim(), this.ascending]);
    const startAtCatalogTop = shouldStartDirectoryFilterAtTop(this.mangaFullCatalog, locateActive, query, this.consumedFilter, filter);
    const locate = locateActive || this.mangaQuickDisplay && this.view === undefined && this.currentChapterIndex >= 0 && query.trim() === '';
    const anchor = locate || startAtCatalogTop ? undefined : readerDirectoryViewportAnchor(this.scope(), this.directoryStateCurrent, this.anchorScope());
    const inputs: ReaderDirectoryNavigationQuery = { sourceId, bookId, query, descending: !this.ascending,
      chapterIndex: this.currentChapterIndex < 0 ? undefined : this.currentChapterIndex,
      chapterOffsetScalar: this.currentChapterIndex < 0 ? undefined : Math.max(0, Math.floor(this.currentChapterOffsetScalar)),
      anchorNodeId: anchor?.nodeId, limit: DIRECTORY_PAGE_SIZE, locateCurrent: locate,
      collapsedNodeIds: this.mangaDisplay && this.mangaQuickDisplay && query.trim().length === 0 ? [] : undefined };
    let reason: string = '';
    const unavailable = (failure: string): void => { reason = failure; };
    let opened = await openReaderDirectoryNavigation(gateway, inputs, current, unavailable, this.runtime);
    if (opened === undefined && current() && sourceId === 'local' && reason === 'navigationMissingOrStale') {
      const runtime = this.runtime, revision = this.openRevision;
      const result: ReaderDirectoryBackfillResult | undefined = this.prepareLocalTxt && runtime !== undefined ?
        await this.localPreparation.run(bookId, revision, (): Promise<ReaderDirectoryBackfillResult> =>
          backfillRetainedReaderDirectoryNavigation(runtime, bookId, (): boolean =>
            this.mounted && this.bookId === bookId && this.sourceId === sourceId && this.openRevision === revision &&
            ReaderRuntimeOwner.isCurrent(runtime), 'txt')) :
        await readerDirectoryNoteMissingNavigation(bookId, reason, retry, sourceId, runtime);
      if (!current()) return undefined;
      if (result?.status === 'ready') opened = await openReaderDirectoryNavigation(gateway, inputs, current, unavailable, runtime);
      else if (result?.reason === 'NoStructure') reason = 'NoStructure';
    }
    if (!current()) return undefined;
    if (opened === undefined) {
      if (reason !== 'unsupported' && !(reason === 'NoStructure' && this.entries().length > 0)) {
        throw new Error('目录加载失败');
      }
      return undefined;
    }
    const nodes = opened.nodes;
    if (nodes.length !== Math.min(DIRECTORY_PAGE_SIZE, opened.visibleTotal)) throw new Error('目录首批数据不完整');
    if (nodes.length > 0) {
      cacheReaderDirectoryNavigationPage(opened, 0, { nodes, viewId: opened.viewId,
        visibleTotal: opened.visibleTotal, nextOffset: opened.nextOffset });
      opened.nodes = [];
      const target = startAtCatalogTop ? 0 :
        (anchor?.navigationRevision === opened.navigationRevision ? opened.anchorVisibleIndex : undefined) ?? opened.currentVisibleIndex ?? 0;
      const offset = Math.floor(target / DIRECTORY_PAGE_SIZE) * DIRECTORY_PAGE_SIZE;
      if (offset > 0) {
        const page = await gateway.page(bookId, opened.viewId, offset, current);
        if (!current()) return undefined;
        if (page.visibleTotal !== opened.visibleTotal ||
          page.nodes.length !== Math.min(DIRECTORY_PAGE_SIZE, opened.visibleTotal - offset)) {
          throw new Error('目录定位数据失效');
        }
        if (page.viewId !== opened.viewId) {
          opened = withReaderDirectoryViewId(opened, page.viewId);
          cacheReaderDirectoryNavigationPage(opened, 0, { nodes, viewId: opened.viewId,
            visibleTotal: opened.visibleTotal, nextOffset: opened.nextOffset });
        }
        opened.preparedPages = [{ offset, page: cacheReaderDirectoryNavigationPage(opened, offset, page) }];
      }
    }
    opened.startAtCatalogTop = startAtCatalogTop;
    if (this.mangaDisplay) {
      opened.currentDisplayInset = locateActive ? 12 : this.mangaCurrentOpenInset;
      opened.currentDisplaySmooth = locateActive;
      opened.currentDisplayCentered = locateActive && this.mangaFullCatalog;
    }
    return { view: opened, filter };
  }

  private open(retry: boolean = false): void {
    const gateway = this.gateway;
    if (!this.directoryStateCurrent() || gateway === undefined || this.bookId.length === 0) return;
    this.invalidateRead();
    this.failed = false;
    this.deferred = !this.interactionEnabled;
    if (this.deferred) return;
    const generation = this.generation, bookId = this.bookId, sourceId = this.sourceId;
    const current = (): boolean => this.directoryStateCurrent() && this.interactionEnabled && generation === this.generation &&
      bookId === this.bookId && sourceId === this.sourceId;
    this.pending = true;
    const font = this.fontReady ? Promise.resolve(true) : prepareMangaSheetFonts();
    void font.then(async (ready: boolean): Promise<void> => {
      if (!current()) return;
      if (!ready) throw new Error('目录字体暂不可用');
      this.fontReady = true;
      const result = await this.read(gateway, bookId, sourceId, current, retry);
      if (!current()) return;
      this.pending = false;
      const rulesWerePending = this.rulesPending;
      this.rulesPending = false;
      this.consumeLocate();
      this.retriedStale = false;
      if (result === undefined) {
        this.flat = true;
        this.resetTree();
      } else if (this.view === undefined && this.interacted) {
        this.flat = false;
        this.deferred = true;
        this.resetTree();
      } else {
        this.flat = false;
        this.consumedFilter = result.filter;
        this.adoptView(result.view);
      }
      if (rulesWerePending) this.relayout();
      this.onTreeStateChange(this.view !== undefined && !this.flat);
    }).catch((error: Error): void => {
      if (current()) this.onInvalidated(isReaderDirectoryViewStale(error));
    });
  }

  private entries(): LocalReadingTocEntry[] {
    return this.directoryPublication?.entriesAt(this.directoryEntriesRevision) ?? this.chapterEntries;
  }

  private retained(): boolean {
    return this.view !== undefined && this.view.visibleTotal > 0 || this.entries().length > 0 && this.fontReady;
  }

  private onInvalidated(stale: boolean): void {
    if (stale && !this.retriedStale) { this.retriedStale = true; this.open(true); return; }
    // One-shot locateTicket: always clear sticky locate on failure/cancel so later searches are not poisoned.
    if (this.hasPendingLocate()) this.consumeLocate();
    this.pending = false;
    this.failed = true;
    const generation = this.generation;
    if (this.retained() && this.showLoadStatus && this.runtime !== undefined) {
      this.feedback.show(() => this.getUIContext(), { message: '目录刷新失败，已保留当前条目，可重试加载目录',
        key: this.scope() + ':directory-read-failed' },
        (): boolean => this.inputEnabled() && this.failed && generation === this.generation);
    }
  }

  private retry(): void {
    if (!this.inputEnabled() || !this.failed || this.pending) return;
    this.retriedStale = false;
    this.flat = false;
    this.open(true);
  }

  @Builder
  private pageState() {
    ReaderPageState({ loading: this.pending,
      message: this.failed ? '目录加载失败' : this.pending ? '正在加载目录' : '没有匹配的目录项',
      padded: false, actionLabel: this.failed ? '重试加载目录' : !this.pending && this.query.trim() ? '清除搜索' : '',
      actionEnabled: this.inputEnabled(), mutedColor: readerAppColor('TOK_READ_MUTED', this.appThemeScheme),
      onAction: (): void => { if (this.failed) this.retry(); else if (this.inputEnabled() && !this.pending) this.onClearSearch(); } });
  }

  // Standalone states have a finite slot. States inside the native list or
  // manga grid already scroll with their parent and keep their natural height.
  @Builder
  private stateViewport() {
    Scroll() {
      this.pageState();
    }.width('100%').constraintSize({ maxHeight: '100%' }).align(Alignment.TopStart).scrollBar(BarState.Off)
      .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST });
  }

  private resetTree(captureAnchor: boolean = true): void {
    if (this.view === undefined) return;
    if (captureAnchor) this.captureViewportAnchor();
    this.clearChapterPress();
    this.view = undefined;
    this.treeGeneration += 1;
    this.positionGeneration += 1;
    this.retireSelection();
    this.pendingPages = [];
    this.positionPlan = undefined;
    this.initialPositionPending = false;
    this.firstVisibleIndex = 0;
    this.layoutReady = false;
    this.mangaDragging = false;
    this.dataSource.clear(false);
    this.dataSource = new ReaderDirectoryNavigationDataSource((offset: number): void => this.loadPage(offset));
    this.loadedChapters.clear();
    this.chapterSource = undefined;
    resetMangaGridProjectionState(this.mangaGrid);
  }

  private treeInteractive(): boolean { return this.interactionEnabled && !this.rulesPending; }

  private mangaSearchActive(): boolean { return this.mangaDisplay && this.query.trim().length > 0; }

  private rowMetrics(): ReaderDirectoryNavigationRowMetrics {
    return resolveReaderDirectoryNavigationRowMetrics(this.rowHeight, this.mangaDisplay, this.compactSheet);
  }

  private onTreeInvalidated(stale: boolean): void { if (!this.pending) this.onInvalidated(stale); }

  private adoptView(view: ReaderDirectoryNavigationReady): void {
    this.clearChapterPress();
    if (sameDirectoryView(this.view, view)) {
      const prev = this.view;
      const explicitLocate = view.locateCurrent === true || view.startAtCatalogTop === true;
      const displayChanged = prev !== undefined && (
        prev.currentDisplayInset !== view.currentDisplayInset ||
        prev.currentDisplaySmooth !== view.currentDisplaySmooth ||
        prev.currentDisplayCentered !== view.currentDisplayCentered
      );
      if (prev === undefined || (!explicitLocate && !displayChanged &&
        prev.anchorVisibleIndex === view.anchorVisibleIndex &&
        prev.currentVisibleIndex === view.currentVisibleIndex &&
        prev.locateCurrent === view.locateCurrent &&
        prev.startAtCatalogTop === view.startAtCatalogTop &&
        prev.visibleTotal === view.visibleTotal)) {
        return;
      }
      // Same viewId/querySignature: reuse cached pages, but apply updated positioning metadata.
      this.view = view;
      this.positionGeneration += 1;
      this.positionPlan = this.planPosition(true);
      this.initialPositionPending = this.positionPlan !== undefined;
      this.schedulePosition();
      return;
    }
    this.captureViewportAnchor();
    this.view = view;
    this.treeScope = this.scope();
    this.treeGeneration += 1;
    this.positionGeneration += 1;
    this.retireSelection();
    this.pendingPages = [];
    this.positionPlan = this.planPosition(true);
    this.initialPositionPending = this.positionPlan !== undefined;
    this.dataSource.replace(view);
    this.rowPresentationRevision += 1;
    this.onChapterEntriesChanged();
    this.schedulePosition();
  }

  private relayout(): void {
    if (!this.mounted || this.view === undefined) return;
    this.clearChapterPress();
    this.retireSelection();
    const generation = this.treeGeneration;
    const positionGeneration = ++this.positionGeneration;
    this.captureViewportAnchor();
    if (!this.treeInteractive()) return;
    setTimeout((): void => {
      if (!this.mounted || generation !== this.treeGeneration || positionGeneration !== this.positionGeneration ||
        !this.treeInteractive()) return;
      const pages = this.takePendingViewportPages();
      for (const item of pages) this.dataSource.admit(item.offset, item.page);
      if (pages.length > 0) this.rowPresentationRevision += 1;
      this.positionPlan = this.planPosition();
      this.initialPositionPending = this.positionPlan !== undefined;
      this.positionInitialCurrent();
    }, 0);
  }

  private onPrefixReveal(): void {
    if (!this.mounted || this.view === undefined || this.prefixRevealRevision <= 0) return;
    this.positionGeneration += 1;
    this.initialPositionPending = false;
    this.positionPlan = undefined;
    if (!this.layoutReady) return;
    try {
      (this.scroller ?? this.ownedScroller).scrollEdge(Edge.Top);
    } catch (_error) {
      // Scroller may be detached while prefix reveal updates.
    }
  }

  private observeDirectoryViewport(area: Area): void {
    if (!this.mounted) return;
    const width = Number(area.width);
    const height = Number(area.height);
    if (this.mangaDisplay && width > 0) this.mangaViewportWidth = width;
    if (!(height > 0)) return;
    this.mangaViewportHeight = height;
    if (!this.layoutReady) { this.layoutReady = true; this.onFirstLayout(); }
    this.positionInitialCurrent();
  }

  private drag(): void {
    this.clearChapterPress();
    this.mangaDragging = this.mangaDisplay;
    this.userScroll();
  }

  private observeScroll(start: number, end: number): void {
    if (!this.mounted) return;
    this.observeViewport(start, end);
    if (!this.initialPositionPending) this.captureViewportAnchor();
  }

  private currentPaintNode(node: ReaderDirectoryNavigationNode): ReaderDirectoryNavigationNode {
    return this.dataSource.loadedItemById(node.nodeId)?.node ?? node;
  }

  // Lazy rows keep their native identity across a fold. Re-read the admitted node
  // on publication so both the arrow and its accessible label use the same state.
  private expanded(node: ReaderDirectoryNavigationNode, _revision: number): boolean {
    return this.currentPaintNode(node).expanded;
  }

  private textEntry(node: ReaderDirectoryNavigationNode): LocalReadingTocEntry {
    const chapter = node.chapterIndex === undefined ? undefined : this.chapterEntry(node.chapterIndex);
    return { index: node.chapterIndex ?? -1, title: node.title, displayTitle: node.displayTitle, level: node.depth,
      navigable: node.kind === 'target', downloadState: chapter?.downloadState ?? 'unknown', bookmarks: chapter?.bookmarks };
  }

  @Builder
  private row(item: ReaderDirectoryNavigationItem) {
    if (item.node !== undefined) this.textRow(item.node, item);
    else Blank().height(this.rowMetrics().rowHeight).width('100%');
  }

  private treeIndentVp(node: ReaderDirectoryNavigationNode): number {
    return Math.min(3, Math.max(0, node.depth - 1)) * 12;
  }

  private treeGuideLeftVp(node: ReaderDirectoryNavigationNode): number {
    const depth = Math.min(3, Math.max(0, node.depth - 1));
    return 10 + Math.max(0, depth - 1) * 12 + 4;
  }

  @Builder
  private textRow(node: ReaderDirectoryNavigationNode, item: ReaderDirectoryNavigationItem) {
    Row({ space: 6 }) {
      if (node.kind === 'target') {
        Stack({ alignContent: Alignment.TopStart }) {
          if (node.depth > 1 && !this.isCurrentNode(item)) {
            Row()
              .width(1)
              .height(this.rowMetrics().rowHeight - 12)
              .opacity(0.55)
              .backgroundColor(readerAppColor('TOK_LINE_STRONG', this.appThemeScheme))
              .position({ x: this.treeGuideLeftVp(node), y: 6 })
              .accessibilityLevel('no');
          }
          ReaderDirectoryChapterRow({ entry: this.textEntry(node), treeIndent: this.treeIndentVp(node),
            chapterIdentity: (this.view?.viewId ?? '') + ':' + node.nodeId,
            resolving: this.isResolvingNode(node),
            rowHeight: this.rowMetrics().rowHeight, compactSheet: this.compactSheet,
            expandedLayout: this.expandedLayout, variant: this.compactSheet ? 'control' : 'standalone',
            currentChapterIndex: this.isCurrentNode(item) ? this.currentChapterIndex : -1,
            selectionFocusId: this.verificationChapterSelectionId(node, this.isCurrentNode(item)),
            chapterDownloadEnabled: this.chapterDownloadEnabled, bookmarkActionsEnabled: this.bookmarkActionsEnabled,
            chapterStartBookmarkCreationEnabled: this.chapterStartBookmarkCreationEnabled,
            canActOnEntry: (): boolean => this.rowInput() && this.dataSource.loadedItemById(node.nodeId)?.node?.chapterIndex === node.chapterIndex,
            onSelectChapter: (): void => this.useTarget(this.currentPaintNode(node)),
            onDownloadChapter: (): void => this.useTarget(this.currentPaintNode(node), true),
            onDeleteBookmarks: (): void => { const chapter = this.chapterEntry(node.chapterIndex ?? -1); if (chapter !== undefined) this.marker(chapter); },
            onCreateChapterStartBookmark: (): void => { const chapter = this.chapterEntry(node.chapterIndex ?? -1); if (chapter !== undefined) this.marker(chapter); },
          }).width('100%');
        }.layoutWeight(1).height(this.rowMetrics().rowHeight);
      } else {
        Row({ space: 8 }) {
          Text(node.displayTitle ?? node.title)
            .layoutWeight(1)
            .fontSize(node.hasChildren ? 13.5 : 13)
            .lineHeight('19fp')
            .fontWeight(node.hasChildren && this.isCurrentNode(item) ? FontWeight.Bold : (node.hasChildren ? FontWeight.Medium : FontWeight.Regular))
            .fontColor(readerAppColor(this.isCurrentNode(item) ? 'TOK_READ_PRIMARY' : (node.hasChildren ? 'TOK_READ_INK' : 'TOK_READ_MUTED'), this.appThemeScheme))
            .maxLines(this.rowMetrics().titleMaxLines).textOverflow({ overflow: TextOverflow.Ellipsis });
          if (!node.hasChildren) {
            Text('不可达')
              .fontSize(11).lineHeight('14fp')
              .fontColor(readerAppColor('TOK_READ_MUTED', this.appThemeScheme));
          } else {
            ReaderSymbolIcon({
              symbol: readerUiSymbol('chevronRight'),
              iconSize: 14,
              iconColor: readerAppColor('TOK_READ_MUTED', this.appThemeScheme),
            }).rotate({ angle: this.expanded(node, this.rowPresentationRevision) ? 90 : 0 })
              .animation(this.reduceMotion ? null : readerMotionAnimateParam('manga.directory.fold', false));
          }
        }
        .layoutWeight(1)
        .height(this.rowMetrics().rowHeight)
        .padding({ left: 10 + this.treeIndentVp(node), right: 10 })
        .attributeModifier(new ReaderActionAccessibility(
          node.hasChildren ? `${this.expanded(node, this.rowPresentationRevision) ? '折叠' : '展开'} ${node.displayTitle ?? node.title}` :
            `${node.displayTitle ?? node.title}，不可达`,
          node.hasChildren,
          this.expanded(node, this.rowPresentationRevision),
          node.hasChildren,
          new ReaderPressFeedback(node.hasChildren ?
            readerAppColor('TOK_SURFACE_FIELD', this.appThemeScheme) : Color.Transparent,
            this.appThemeScheme, 10, 10, node.hasChildren && this.rowInput(), this.chapterPressKey === 'group:' + item.key, false),
        ))
        .scale(readerPressScale(this.chapterPressKey === 'group:' + item.key, this.reduceMotion))
        .opacity(readerPressOpacity(this.chapterPressKey === 'group:' + item.key, this.reduceMotion, node.hasChildren ? 1 : 0.6))
        .onTouch((event: TouchEvent): void =>
          this.observeChapterPress(event, 'group:' + item.key, node.hasChildren && this.rowInput()))
        .alignItems(VerticalAlign.Center)
        .accessibilityText(node.hasChildren ? `${this.expanded(node, this.rowPresentationRevision) ? '折叠' : '展开'} ${node.displayTitle ?? node.title}` :
          `${node.displayTitle ?? node.title}，不可达`)
        .onClick((): void => { if (node.hasChildren && this.rowInput()) this.toggle(this.currentPaintNode(node)); });
      }
      if (node.hasChildren && node.kind === 'target') {
        Button({ type: ButtonType.Circle, stateEffect: false }) {
          ReaderSymbolIcon({
            symbol: readerUiSymbol('chevronRight'),
            iconSize: 14,
            iconColor: readerAppColor('TOK_READ_MUTED', this.appThemeScheme),
          }).rotate({ angle: this.expanded(node, this.rowPresentationRevision) ? 90 : 0 })
            .animation(this.reduceMotion ? null : readerMotionAnimateParam('manga.directory.fold', false));
        }
        .width(44).height(44).padding(0)
        .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.appThemeScheme, 22, 22,
          this.rowInput(), this.chapterPressKey === 'fold:' + item.key, false))
        .scale(readerPressScale(this.chapterPressKey === 'fold:' + item.key, this.reduceMotion))
        .opacity(readerPressOpacity(this.chapterPressKey === 'fold:' + item.key, this.reduceMotion))
        .onTouch((event: TouchEvent): void => this.observeChapterPress(event, 'fold:' + item.key, this.rowInput()))
        .enabled(this.rowInput())
        .accessibilityText(`${this.expanded(node, this.rowPresentationRevision) ? '折叠' : '展开'} ${node.displayTitle ?? node.title}`)
        .onClick((): void => { if (this.rowInput()) this.toggle(this.currentPaintNode(node)); });
      }
    }.width('100%').height(this.rowMetrics().rowHeight);
  }

  private nativeHeaderCount(): number { return this.headerCount === 1 ? 1 : 0; }

  private nativeDisplayIndex(index: number, headerCount: number = this.nativeHeaderCount()): number | undefined {
    return this.dataSource.containsIndex(index) ? index + headerCount : undefined;
  }

  private dataIndex(nativeIndex: number): number {
    const index = nativeIndex - this.nativeHeaderCount();
    return this.dataSource.containsIndex(index) ? index : -1;
  }

  private captureViewportAnchor(headerCount: number = this.nativeHeaderCount()): void {
    if (!this.directoryStateCurrent()) return;
    const view = this.dataSource.currentView();
    const index = this.firstVisibleIndex;
    const node = this.dataSource.loadedNode(index);
    const scroller = this.scroller ?? this.ownedScroller;
    if (view === undefined || node === undefined) return;
    try {
      const displayIndex = this.nativeDisplayIndex(index, headerCount);
      if (displayIndex === undefined) return;
      const rect = scroller.getItemRect(displayIndex);
      if (!Number.isFinite(rect.y) || !Number.isFinite(rect.height) || rect.height <= 0) return;
      const anchor: ReaderDirectoryViewportAnchor = { bookId: this.treeScope,
        navigationRevision: view.navigationRevision, viewId: view.viewId,
        nodeId: node.nodeId, visibleIndex: index, rowFraction: -rect.y / rect.height };
      if (this.mangaDisplay && !this.mangaQuickDisplay && headerCount === 0 && index === 0 && rect.y > 0) {
        const inset = this.mangaContentStartOffset();
        // Space before the first row is measured chrome. Saving only the
        // clamped row fraction would move that row under the fixed header.
        if (inset > 0) anchor.leadingInsetProgress = Math.max(0, 1 - rect.y / inset);
      }
      readerDirectorySaveViewportAnchor(anchor, this.directoryStateCurrent, this.anchorScope());
    } catch (_error) { /* The native List may be between layout frames. */ }
  }

  private planPosition(adoptingView: boolean = false): DirectoryPositionPlanSpec | undefined {
    const view = this.view;
    if (view === undefined) return undefined;
    const anchor = readerDirectoryViewportAnchor(this.scope(), this.directoryStateCurrent, this.anchorScope());
    return resolveDirectoryPositionPlan(adoptingView, this.mangaDisplay, this.mangaQuickDisplay, this.nativeHeaderCount(), view, anchor);
  }

  private schedulePosition(): void {
    const generation = this.treeGeneration;
    const positionGeneration = this.positionGeneration;
    setTimeout((): void => {
      if (this.mounted && generation === this.treeGeneration && positionGeneration === this.positionGeneration) {
        this.positionInitialCurrent();
      }
    }, 0);
  }

  private chapterEntry(index: number): LocalReadingTocEntry | undefined {
    if (this.directoryPublication !== undefined) return this.directoryPublication.entryAt(this.directoryEntriesRevision, index);
    return this.chapterByIndex.get(index);
  }

  private onChapterEntriesChanged(): void {
    const source = this.entries();
    if (this.chapterSource === source) return;
    this.chapterSource = source;
    if (this.directoryPublication === undefined) {
      this.chapterByIndex.clear();
      for (const chapter of source) this.chapterByIndex.set(chapter.index, chapter);
    }
    const diff = collectChapterEntriesDiff(
      this.dataSource.loadedPages(),
      this.loadedChapters,
      (index: number): LocalReadingTocEntry | undefined => this.chapterEntry(index),
      sameReaderDirectoryData,
    );
    this.loadedChapters = diff.next;
    this.dataSource.changedChapters(diff.changed);
    if (diff.changed.size > 0) this.rowPresentationRevision += 1;
  }

  private bookmarkActionVisual(chapter: LocalReadingTocEntry | undefined): boolean {
    return this.bookmarkActionsEnabled && chapter !== undefined &&
      chapter.navigable !== false && chapter.bookmarks !== undefined &&
      (chapter.bookmarks.length > 0 || this.chapterStartBookmarkCreationEnabled);
  }

  private bookmarkActionEnabled(chapter: LocalReadingTocEntry | undefined): boolean {
    return chapter !== undefined && this.rowInput() && this.bookmarkActionVisual(chapter) &&
      (this.chapterInputCurrent?.(chapter) ?? true);
  }

  private marker(chapter: LocalReadingTocEntry): void {
    if (!this.bookmarkActionEnabled(chapter)) return;
    const state = readerDirectoryBookmarkMarkerState(chapter);
    if (state.kind === 'bookmarked') this.onDeleteBookmarks(state.bookmarkTimes);
    else if (state.kind === 'empty' && this.chapterStartBookmarkCreationEnabled)
      this.onCreateChapterStartBookmark(state.createRequest);
  }

  private canDownloadTargetVisual(node: ReaderDirectoryNavigationNode, admitted?: LocalReadingTocEntry): boolean {
    const chapter = admitted ?? (node.chapterIndex === undefined ? undefined : this.chapterEntry(node.chapterIndex));
    return isDownloadStateVisualAllowed(this.chapterDownloadEnabled, this.chapterDownloadActionsEnabled, node, chapter);
  }

  private canDownloadTarget(node: ReaderDirectoryNavigationNode, admitted?: LocalReadingTocEntry): boolean {
    if (!this.rowInput() || !this.chapterDownloadEnabled || node.kind !== 'target' || node.chapterIndex === undefined) return false;
    if (this.mangaDisplay) {
      const revision = this.rowPresentationRevision;
      const current = this.dataSource.loadedItemById(node.nodeId)?.node;
      if (revision < 0 || this.dataSource.currentView()?.viewId !== this.view?.viewId ||
        current?.kind !== 'target' || current.chapterIndex !== node.chapterIndex) return false;
    }
    if (this.mangaQuickDisplay && !this.mangaSearchActive()) {
      const index = this.dataSource.loadedItemById(node.nodeId)?.index;
      if (index === undefined || !this.dataSource.containsIndex(index)) return false;
    }
    const chapter = admitted ?? this.chapterEntry(node.chapterIndex);
    return chapter !== undefined && (this.chapterInputCurrent?.(chapter) ?? true) &&
      this.canDownloadTargetVisual(node, chapter);
  }

  private clearPendingNode(): void {
    this.pendingNodeId = '';
    this.pendingNodeChapterIndex = -1;
  }

  private onPendingChapterChanged(): void {
    if (this.pendingChapterIndex < 0 || this.pendingChapterIndex !== this.pendingNodeChapterIndex) {
      this.clearPendingNode();
    }
  }

  private isResolvingNode(node: ReaderDirectoryNavigationNode): boolean {
    if (this.resolvingNodeId === node.nodeId) return true;
    if (node.chapterIndex === undefined || this.pendingChapterIndex !== node.chapterIndex) return false;
    return this.pendingNodeChapterIndex !== node.chapterIndex ||
      this.pendingNodeId.length === 0 || this.pendingNodeId === node.nodeId;
  }

  private retireSelection(): void {
    this.selectionGeneration += 1;
    this.resolvingNodeId = '';
    this.clearPendingNode();
  }

  private useTarget(node: ReaderDirectoryNavigationNode, download: boolean = false): void {
    const view = this.view, gateway = this.gateway;
    if (view === undefined || gateway === undefined || !this.rowInput() ||
      node.kind !== 'target' || node.chapterIndex === undefined ||
      (download ? !this.canDownloadTarget(node) : this.resolvingNodeId === node.nodeId)) return;
    const scope = this.scope(), bookId = this.bookId;
    const generation = this.treeGeneration;
    const selection = download ? this.selectionGeneration : ++this.selectionGeneration;
    if (!download) {
      this.feedback.reset();
      this.resolvingNodeId = node.nodeId;
      this.pendingNodeId = node.nodeId;
      this.pendingNodeChapterIndex = node.chapterIndex;
    }
    const current = (): boolean => this.rowInput() && this.scope() === scope && generation === this.treeGeneration &&
      (download || selection === this.selectionGeneration) &&
      (!this.mangaQuickDisplay || this.mangaSearchActive() ||
        this.dataSource.loadedItemById(node.nodeId) !== undefined);
    // A chapter action always resolves against the same Core view and its canonical target.
    void gateway.resolveTarget(bookId, view.viewId, node.nodeId, current).then((target): void => {
      if (!current()) return;
      if (target.chapterIndex !== node.chapterIndex) {
        this.onTreeInvalidated(true);
        return;
      }
      if (download) {
        if (this.canDownloadTarget(node)) this.onDownloadChapter(target.chapterIndex);
      } else this.onSelectTarget(target.chapterIndex, target.chapterOffsetScalar, target.positionScope, target.directoryTargetProof);
    }).catch((error: Error): void => {
      if (!current()) return;
      if (!download) this.clearPendingNode();
      if (isReaderDirectoryViewStale(error)) {
        this.onTreeInvalidated(true);
        return;
      }
      const retryable = isReaderDirectoryTargetRetryable(error);
      this.feedback.show(() => this.getUIContext(), {
        message: retryable ? '暂时无法定位该章节，请重试' : '无法定位该章节，请选择其他章节',
        tone: 'error',
        action: retryable ? { label: '重试', onAction: (): void => {
          if (current()) this.useTarget(this.currentPaintNode(node), download);
        } } : undefined,
      }, current);
    }).finally((): void => {
      if (!download && selection === this.selectionGeneration) this.resolvingNodeId = '';
    });
  }

  private positionInitialCurrent(): void {
    if (!this.initialPositionPending) return;
    const scroller = this.scroller ?? this.ownedScroller;
    const plan = this.positionPlan ?? this.planPosition();
    if (plan === undefined || plan.viewId !== this.view?.viewId) return;
    if (plan.startAtCatalogTop) {
      if (!this.layoutReady) return;
      try {
        if (this.mangaDisplay && this.nativeHeaderCount() === 0 && this.mangaContentStartOffset() > 0) {
          scroller.scrollEdge(Edge.Top);
        } else {
          scroller.scrollToIndex(0, false, ScrollAlign.START);
        }
        this.initialPositionPending = false;
        this.positionPlan = undefined;
      } catch (_detached) { /* The first native layout can still admit this plan. */ }
      return;
    }
    const displayIndex = this.nativeDisplayIndex(plan.index);
    if (displayIndex === undefined) return;
    try {
      if (plan.alignKind === 'start') {
        const rowH = this.mangaDisplay ? this.positionRowHeight(plan.index) : this.rowMetrics().rowHeight;
        const offset = resolvePositionStartExtraOffset(
          this.mangaDisplay, this.mangaQuickDisplay, this.nativeHeaderCount(),
          this.mangaViewportHeight, this.mangaVisibleTopInset, this.mangaContentStartOffset(),
          rowH, plan.index, plan.currentInset, plan.leadingInsetProgress, plan.rowFraction,
        );
        scroller.scrollToIndex(displayIndex, plan.smooth === true && !this.reduceMotion, ScrollAlign.START,
          { extraOffset: LengthMetrics.vp(offset) });
      } else {
        scroller.scrollToIndex(displayIndex, false, ScrollAlign.CENTER);
      }
      this.initialPositionPending = false;
      this.positionPlan = undefined;
    } catch (_error) { /* Native layout will call again after its first frame. */ }
  }

  private loadPage(offset: number): void {
    const generation = this.treeGeneration, view = this.view, gateway = this.gateway;
    const bookId = this.bookId, scope = this.scope();
    if (view === undefined || gateway === undefined) return;
    const current = (): boolean => this.mounted && generation === this.treeGeneration && scope === this.scope();
    // LazyForEach requests rows during native rendering. Admit pages in a later turn.
    setTimeout(async (): Promise<void> => {
      if (!current()) return;
      try {
        const page = cachedDirectoryPage(view, offset) ?? await gateway.page(bookId, view.viewId, offset, current);
        if (!current()) return;
        if (page.visibleTotal !== view.visibleTotal) {
          this.dataSource.failed(offset);
          return;
        }
        let activeView = this.view ?? view;
        if (page.viewId !== activeView.viewId) {
          // Gateway.page() transparently reopened an evicted FIFO=4 view after revalidating
          // identity, structureRevision, querySignature, and visibleTotal.
          if (this.view?.viewId !== view.viewId || page.nodes.length === 0) {
            this.dataSource.failed(offset);
            return;
          }
          activeView = withReaderDirectoryViewId(activeView, page.viewId);
          this.view = activeView;
          this.dataSource.rebindViewId(view.viewId, page.viewId);
          if (this.positionPlan !== undefined && this.positionPlan.viewId === view.viewId) {
            this.positionPlan = {
              viewId: page.viewId,
              index: this.positionPlan.index,
              rowFraction: this.positionPlan.rowFraction,
              leadingInsetProgress: this.positionPlan.leadingInsetProgress,
              alignKind: this.positionPlan.alignKind,
              currentInset: this.positionPlan.currentInset,
              smooth: this.positionPlan.smooth,
              startAtCatalogTop: this.positionPlan.startAtCatalogTop,
            };
          }
        }
        if (!this.pageMayPublish(offset)) {
          cacheReaderDirectoryNavigationPage(activeView, offset, page);
          this.dataSource.failed(offset);
        } else if (!this.treeInteractive() || this.mangaDragging) {
          this.pendingPages.push({ offset, page: cacheReaderDirectoryNavigationPage(activeView, offset, page) });
        } else if (this.mangaDisplay) {
          this.admitMangaPages([{ offset, page }]);
        } else {
          this.dataSource.admit(offset, page);
          this.rowPresentationRevision += 1;
        }
      } catch (error) {
        if (!current()) return;
        this.dataSource.failed(offset);
        if (this.treeInteractive() && this.pageMayPublish(offset)) this.onTreeInvalidated(isReaderDirectoryViewStale(error as Error));
      }
    }, 0);
  }

  private admitMangaPages(pages: ReaderDirectoryNavigationPendingPage[]): void {
    const currentPages = this.currentViewportPages(pages);
    if (currentPages.length === 0) return;
    const index = this.firstVisibleIndex;
    const hadNode = this.dataSource.loadedNode(index) !== undefined;
    if (hadNode) this.captureViewportAnchor();
    const anchor = hadNode ? readerDirectoryViewportAnchor(this.scope(), this.directoryStateCurrent, this.anchorScope()) : undefined;
    for (const item of currentPages) this.dataSource.admit(item.offset, item.page);
    this.rowPresentationRevision += 1;
    if (this.initialPositionPending) {
      this.schedulePosition();
      return;
    }
    if (this.mangaDragging || index < 0 || this.dataSource.loadedNode(index) === undefined ||
      !this.dataSource.containsIndex(index)) return;
    // Only an actual pre-admission node rect contributes a pixel fraction.
    // A placeholder becoming a target restores its canonical index at START.
    const viewId = this.view?.viewId;
    if (viewId === undefined) return;
    const current = anchor?.viewId === viewId && anchor.visibleIndex === index ? anchor : undefined;
    this.positionPlan = { viewId, index, rowFraction: current?.rowFraction ?? 0,
      leadingInsetProgress: current?.leadingInsetProgress, alignKind: 'start' };
    this.initialPositionPending = true;
    this.schedulePosition();
  }

  private pageMayPublish(offset: number): boolean {
    if (this.dataSource.inViewport(offset)) return true;
    const plan = this.positionPlan;
    return this.initialPositionPending && plan !== undefined && plan.viewId === this.view?.viewId &&
      plan.index >= offset && plan.index < offset + DIRECTORY_PAGE_SIZE;
  }

  private currentViewportPages(pages: ReaderDirectoryNavigationPendingPage[]): ReaderDirectoryNavigationPendingPage[] {
    const visible: ReaderDirectoryNavigationPendingPage[] = [];
    for (const item of pages) {
      if (item.page.viewId === this.view?.viewId && this.pageMayPublish(item.offset)) visible.push(item);
      else this.dataSource.failed(item.offset);
    }
    return visible;
  }

  private takePendingViewportPages(): ReaderDirectoryNavigationPendingPage[] {
    const visible = this.currentViewportPages(this.pendingPages);
    this.pendingPages = [];
    return visible;
  }

  private observeViewport(start: number, end: number): void {
    this.firstVisibleIndex = this.dataIndex(start);
    const first = Math.max(0, this.firstVisibleIndex);
    const last = Math.max(first, this.dataIndex(end));
    this.dataSource.setViewport(first, last);
  }

  private settleMangaScroll(): void {
    this.mangaDragging = false;
    if (!this.treeInteractive()) { this.captureViewportAnchor(); this.onScrollSettled(); return; }
    const pages = this.takePendingViewportPages();
    this.admitMangaPages(pages);
    // Admission has scheduled a native index restore. Do not snapshot the
    // just-replaced placeholder rect before that native layout is updated.
    if (pages.length === 0) this.captureViewportAnchor();
    this.onScrollSettled();
  }

  private isCurrentNode(item: ReaderDirectoryNavigationItem): boolean {
    const nodeId = item.node?.nodeId;
    if (nodeId === undefined) return false;
    if (nodeId === this.view?.currentAncestorNodeId) return true;
    const current = this.view?.currentVisibleIndex;
    return current !== undefined && this.dataSource.loadedNode(current)?.nodeId === nodeId;
  }

  private rowKey(item: ReaderDirectoryNavigationItem): string {
    return readerDirectoryNavigationRowKey(this.mangaDisplay, item.key, item.node);
  }

  private mangaTitle(node: ReaderDirectoryNavigationNode): string {
    return resolveMangaDisplayProjection(this.mangaDisplayCache, node).title;
  }

  private mangaDownloadable(node: ReaderDirectoryNavigationNode, chapter: LocalReadingTocEntry | undefined): boolean {
    return node.kind === 'target' && this.chapterDownloadEnabled && chapter !== undefined &&
      chapter.navigable !== false && chapter.downloadState !== 'unknown';
  }

  private mangaAccessoryWidth(node: ReaderDirectoryNavigationNode): number {
    const chapter = node.chapterIndex === undefined ? undefined : this.chapterEntry(node.chapterIndex);
    return computeMangaAccessoryWidth(this.chapterDownloadEnabled, MANGA_DIRECTORY_VISUAL.downloadGridWidth,
      chapter, this.mangaDownloadable(node, chapter), this.mangaFontScale());
  }

  private groupSpacing(index: number): number {
    return this.dataSource.loadedNode(index - 1)?.kind === 'group' ? MANGA_DIRECTORY_VISUAL.gridRunMargin : 0;
  }

  private positionRowHeight(index: number): number {
    if (!this.mangaDisplay) return this.rowMetrics().rowHeight;
    try {
      const displayIndex = this.nativeDisplayIndex(index);
      const rect = displayIndex === undefined ? undefined : (this.scroller ?? this.ownedScroller).getItemRect(displayIndex);
      if (rect !== undefined && Number.isFinite(rect.height) && rect.height > 0) return rect.height;
    } catch (_error) { /* A row outside the materialized viewport uses its minimum. */ }
    const node = this.dataSource.loadedNode(index);
    const placement = node === undefined ? undefined : this.ensureMangaPlacement(node.nodeId);
    if (node !== undefined && placement !== undefined && !isMangaGridRowPlacement(placement)) return this.mangaCellHeight() + MANGA_DIRECTORY_VISUAL.gridGap;
    return node?.kind === 'group' ? Math.max(MANGA_DIRECTORY_VISUAL.groupMinHeight,
      44 + MANGA_DIRECTORY_VISUAL.groupPaddingY * 2,
      MANGA_DIRECTORY_VISUAL.groupLineHeight * this.mangaFontScale() + MANGA_DIRECTORY_VISUAL.groupPaddingY * 2) +
      this.groupSpacing(index) :
      Math.max(48, 16 + MANGA_DIRECTORY_VISUAL.namedLineHeight * this.mangaFontScale() + MANGA_DIRECTORY_VISUAL.gridBorder);
  }

  private mangaColor(role: string): string {
    return mangaDirectoryColor(role, this.mangaScheme.length > 0 ? this.mangaScheme : this.appThemeScheme);
  }

  private mangaFontScale(): number {
    const revision = this.windowMetricsRevision;
    return revision >= 0 ? mangaDirectoryScale(readerWindowMetrics().systemFontScale) : 1;
  }

  private mangaContentWidth(): number {
    const width = this.mangaViewportWidth > 0 ? this.mangaViewportWidth : this.mangaInitialViewportWidth;
    return Math.max(0, width - this.listPaddingX -
      (this.listPaddingRight >= 0 ? this.listPaddingRight : this.listPaddingX));
  }

  private mangaContentStartOffset(): number {
    return Math.max(0, this.scrollLayout.startInset) +
      Math.max(0, this.listPaddingTop >= 0 ? this.listPaddingTop : this.listPaddingY);
  }

  private mangaContentEndOffset(): number {
    return Math.max(0, this.scrollLayout.endInset) + (this.mangaCatalogDisplay ? 18 :
      Math.max(0, this.listPaddingBottom >= 0 ? this.listPaddingBottom : this.listPaddingY) +
      (this.mangaQuickDisplay ? MANGA_DIRECTORY_VISUAL.quickScrollBottom : 0));
  }

  private mangaCellHeight(): number {
    return Math.max(44 + MANGA_DIRECTORY_VISUAL.gridBorder * 2,
      MANGA_DIRECTORY_VISUAL.gridHeight, MANGA_DIRECTORY_VISUAL.gridPaddingY * 2 +
      MANGA_DIRECTORY_VISUAL.namedLineHeight * this.mangaFontScale() + MANGA_DIRECTORY_VISUAL.gridBorder * 2);
  }

  private publishScrollOffset(): void {
    const scroller = this.scroller ?? this.ownedScroller;
    try {
      const offset = scroller.currentOffset().yOffset;
      if (!Number.isFinite(offset)) return;
      if (this.mangaDisplay) {
        this.onScrollOffset(offset + (this.nativeHeaderCount() === 1 ? 0 : this.mangaContentStartOffset()));
      } else {
        this.onScrollOffset(readerScrollDistanceFromTop(offset, readerScrollStartOffset(this.scrollLayout)));
      }
    } catch (_error) { /* An unattached native scroller has no geometry yet. */ }
  }

  private currentMangaTarget(node: ReaderDirectoryNavigationNode): ReaderDirectoryNavigationNode | undefined {
    const current = this.dataSource.loadedItemById(node.nodeId)?.node;
    return this.rowInput() && this.view !== undefined && current?.kind !== 'disabled' ? current : undefined;
  }

  private mangaFoldAllowed(): boolean { return !this.mangaSearchActive() && !this.mangaQuickDisplay; }

  private mangaRowActionUsed(node: ReaderDirectoryNavigationNode): boolean {
    const current = this.currentMangaTarget(node);
    return current !== undefined && (current.kind !== 'group' || this.mangaFoldAllowed());
  }

  private selectMangaRow(node: ReaderDirectoryNavigationNode): void {
    const current = this.currentMangaTarget(node);
    if (current === undefined) return;
    if (current.kind === 'group') {
      if (this.mangaFoldAllowed()) this.toggle(current);
    } else this.useTarget(current);
  }

  private toggleMangaRow(node: ReaderDirectoryNavigationNode): void {
    const current = this.currentMangaTarget(node);
    if (current !== undefined && this.mangaFoldAllowed()) this.toggle(current);
  }

  private mangaGridNarrow(): boolean {
    const width = this.mangaViewportWidth > 0 ? this.mangaViewportWidth : this.mangaInitialViewportWidth;
    return this.mangaCatalogNarrow !== undefined ? this.mangaCatalogNarrow : width > 0 && width <= MANGA_DIRECTORY_VISUAL.narrowWidth;
  }

  private ensureMangaPlacement(nodeId: string): MangaDirectoryNodePlacement | undefined {
    if (this.view === undefined) return undefined;
    this.prepareMangaGridProjection();
    return mangaGridPlacementForNode(this.mangaGrid, nodeId);
  }

  private prepareMangaGridProjection(): void {
    const view = this.view;
    if (view === undefined) return;
    updateMangaGridProjection(
      this.mangaGrid,
      this.dataSource.loadedPages(),
      view.viewId,
      view.visibleTotal,
      this.treeGeneration,
      this.rowPresentationRevision,
      this.windowMetricsRevision,
      this.mangaContentWidth(),
      this.mangaFontScale(),
      this.mangaGridNarrow(),
      this.mangaSearchActive(),
      this.chapterDownloadEnabled,
      (node: ReaderDirectoryNavigationNode): number => this.mangaAccessoryWidth(node),
    );
  }

  private mangaGridLayoutOptions(): GridLayoutOptions {
    this.prepareMangaGridProjection();
    const prefix = this.nativeHeaderCount();
    const tail = Math.max(1, this.dataSource.totalCount()) + prefix;
    if (this.mangaGrid.optionsRevision === this.mangaGrid.projectionRevision &&
      this.mangaGrid.optionsPrefix === prefix && this.mangaGrid.optionsTail === tail) return this.gridOptions;
    this.mangaGrid.optionsRevision = this.mangaGrid.projectionRevision;
    this.mangaGrid.optionsPrefix = prefix;
    this.mangaGrid.optionsTail = tail;
    this.gridOptions = {
      regularSize: [1, 1],
      irregularIndexes: resolveMangaGridIrregularIndexes(this.mangaGrid, prefix, tail),
      onGetIrregularSizeByIndex: (index: number): [number, number] =>
        [1, resolveMangaGridSpanAt(this.mangaGrid, index, prefix, tail)],
    };
    return this.gridOptions;
  }

  @Builder
  private mangaEmptyState() {
    if (this.showLoadStatus && (this.pending || this.failed)) {
      this.pageState();
    } else {
      ReaderDirectoryMangaEmptyState({
        scheme: this.mangaScheme.length > 0 ? this.mangaScheme : this.appThemeScheme,
        actionEnabled: this.treeInteractive() && this.mangaSearchActive(),
        viewId: this.view?.viewId ?? '',
        searchActive: this.mangaSearchActive(),
        fontScale: this.mangaFontScale(),
        mutedColor: this.mangaColor('muted'),
        accentColor: this.mangaColor('accent'),
        lineColor: this.mangaColor('line'),
        onClearSearch: (): void => {
          if (this.mounted && this.treeInteractive() && this.mangaSearchActive() &&
            this.dataSource.currentView()?.viewId === this.view?.viewId) this.onClearSearch();
        },
      });
    }
  }

  private mangaPaint(item: ReaderDirectoryNavigationItem, painted: ReaderDirectoryNavigationNode): MangaCatalogRowPaint {
    const admitted = this.dataSource.loadedItemById(painted.nodeId);
    const node = admitted?.node ?? painted;
    const index = admitted?.index ?? item.index;
    const placement = this.ensureMangaPlacement(node.nodeId);
    const grid = placement !== undefined && !isMangaGridRowPlacement(placement);
    const search = this.mangaSearchActive();
    const chapter = node.chapterIndex === undefined ? undefined : this.chapterEntry(node.chapterIndex);
    const projection = resolveMangaDisplayProjection(this.mangaDisplayCache, node);
    const title = projection.title;
    const ordinal = placement !== undefined && index >= 0 ? index - placement.startIndex : 0;
    const part = grid ? resolveMangaCellPartText(placement, ordinal) : '';
    const number = grid ? resolveMangaCellLabelNumber(placement, ordinal, title) : title;
    const current = this.isCurrentNode(item);
    const group = node.kind === 'group';
    const downloadable = this.mangaDownloadable(node, chapter);
    const context = search || this.mangaQuickDisplay ?
      resolveMangaContextTitle(node, this.dataSource, (parent: ReaderDirectoryNavigationNode): string => this.mangaTitle(parent)) : '';
    const status = formatMangaStatusText(projection, chapter, downloadable);
    return {
      node, key: item.key, grid, current, label: part.length > 0 ? `${number} · ${part}` : number, status,
      context: !grid && search ? context : '',
      accessibility: formatMangaRowAccessibility({ node, isCurrent: current, chapter, downloadable, title, contextTitle: context, statusText: status }),
      foldVisible: node.hasChildren && this.mangaFoldAllowed(),
      downloadVisible: this.canDownloadTargetVisual(node, chapter),
      downloadLabel: chapter?.downloadState === 'completed' ? '已缓存' : '下载',
      top: grid ? resolveMangaCellTop(placement, this.dataSource, MANGA_DIRECTORY_VISUAL.gridRunMargin) : group ? this.groupSpacing(index) : 0,
      bottom: grid ? resolveMangaCellBottom(placement, this.dataSource, MANGA_DIRECTORY_VISUAL.gridRunMargin, MANGA_DIRECTORY_VISUAL.gridGap) : 0,
      inset: grid ? 2 : group ? MANGA_DIRECTORY_VISUAL.groupPaddingX :
        (search || node.depth <= 1 ? MANGA_DIRECTORY_VISUAL.namedPaddingX : MANGA_DIRECTORY_VISUAL.childPaddingLeft),
    };
  }

  @Builder
  private mangaRow(item: ReaderDirectoryNavigationItem) {
    if (item.node === undefined) {
      Blank().height(this.mangaCellHeight()).width('100%');
    } else {
      ReaderMangaDirectoryPaintRow({ paint: this.mangaPaint(item, item.node),
        scheme: this.mangaScheme.length > 0 ? this.mangaScheme : this.appThemeScheme,
        minimumHeight: this.mangaRowMinHeight, cellHeight: this.mangaCellHeight(),
        pressed: this.chapterPressKey === 'title:' + item.key, foldEnabled: this.rowInput(),
        foldPressed: this.chapterPressKey === 'fold:' + item.key,
        downloadPressed: this.chapterPressKey === 'download:' + item.key,
        onAccessoryPress: (event: TouchEvent, key: string, enabled: boolean): void =>
          this.observeChapterPress(event, key, enabled && this.rowInput()),
        downloadEnabled: this.canDownloadTarget(item.node), manageDownloads: this.chapterDownloadActionsEnabled,
        onFold: (node: ReaderDirectoryNavigationNode): void => this.toggleMangaRow(node),
        onSelect: (node: ReaderDirectoryNavigationNode): void => this.selectMangaRow(node),
        onDownload: (node: ReaderDirectoryNavigationNode): void => this.useTarget(this.currentPaintNode(node), true),
        onPress: (event: TouchEvent, key: string, node: ReaderDirectoryNavigationNode): void =>
          this.observeChapterPress(event, key, this.mangaRowActionUsed(node)),
      });
    }
  }

  private clearChapterPress(): void {
    this.chapterDelayedPress.cancel();
  }

  private observeChapterPress(event: TouchEvent, key: string, enabled: boolean): void {
    this.chapterDelayedPress.observe(event, key, this.mounted && enabled);
  }

  private verificationChapterSelectionId(node: ReaderDirectoryNavigationNode, active: boolean): string {
    const chapter = node.chapterIndex;
    return this.verificationChapterActions && node.kind === 'target' && chapter !== undefined && chapter >= 0 && !active &&
      chapter !== this.currentChapterIndex ? `reader-control-directory-chapter:${chapter}` : '';
  }

  @Builder
  private tree() {
    if (this.mangaDisplay) {
      Grid(this.scroller ?? this.ownedScroller, this.mangaGridLayoutOptions()) {
        if (this.nativeHeaderCount() === 1) {
          GridItem() { this.prefixBuilder(); }.width('100%').height(Math.max(0, this.prefixHeight));
        }
        if (this.dataSource.totalCount() === 0 && (this.view?.visibleTotal ?? 0) === 0) {
          GridItem() { this.mangaEmptyState(); }.width('100%');
        }
        LazyForEach(this.dataSource, (item: ReaderDirectoryNavigationItem) => {
          GridItem() {
            this.mangaRow(item);
          }.width('100%');
        }, (item: ReaderDirectoryNavigationItem): string => this.rowKey(item));
        if (this.nativeHeaderCount() === 1) {
          GridItem() { this.mangaTailBuilder(); }.width('100%')
            .padding({ bottom: this.mangaContentEndOffset() });
        }
      }.columnsTemplate('1fr 1fr 1fr 1fr 1fr 1fr 1fr 1fr 1fr 1fr 1fr 1fr')
        .columnsGap(0).rowsGap(0).width('100%').height('100%')
        .padding({ left: this.listPaddingX, right: this.listPaddingRight >= 0 ? this.listPaddingRight : this.listPaddingX,
          top: 0, bottom: 0 })
        .contentStartOffset(this.nativeHeaderCount() === 1 ? 0 : this.mangaContentStartOffset())
        .contentEndOffset(this.nativeHeaderCount() === 1 ? 0 : this.mangaContentEndOffset())
        .scrollBar(BarState.Off).edgeEffect(this.edgeEffectMode)
        .enableScrollInteraction(this.treeInteractive()).cachedCount(4)
        .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST })
        .onWillStartDragging((): void => this.drag())
        .onScrollStart((): void => this.clearChapterPress())
        .onScrollIndex((start: number, end: number): void => this.observeScroll(start, end))
        .onDidScroll((): void => this.publishScrollOffset())
        .onScrollStop((): void => { this.publishScrollOffset(); this.settleMangaScroll(); })
        .onAreaChange((_oldArea: Area, newArea: Area): void => this.observeDirectoryViewport(newArea));
    } else {
      List({ space: 0, scroller: this.scroller ?? this.ownedScroller }) {
      if (this.nativeHeaderCount() === 1) {
        ListItem() { this.prefixBuilder(); }.width('100%').constraintSize({ minHeight: Math.max(0, this.prefixHeight) });
      }
      if ((this.view?.visibleTotal ?? 0) === 0 && (this.nativeHeaderCount() === 1 || this.tailHeight > 0)) {
        ListItem() { this.pageState(); }.width('100%').constraintSize({ minHeight: 44 });
      }
      LazyForEach(this.dataSource, (item: ReaderDirectoryNavigationItem) => {
        ListItem() {
          this.row(item);
        }.width('100%').height(this.rowMetrics().rowHeight);
      }, (item: ReaderDirectoryNavigationItem): string => this.rowKey(item));
      if (this.tailHeight > 0) {
        ListItem() { this.tailBuilder(); }.width('100%').constraintSize({ minHeight: this.tailHeight });
      }
    }
    .id('reader-control-directory-tree').width('100%').height('100%')
    .lanes(this.expandedLayout ? 2 : 1, this.expandedLayout ? 8 : 0)
    .padding({ left: this.listPaddingX, right: this.listPaddingRight >= 0 ? this.listPaddingRight : this.listPaddingX,
      top: this.listPaddingTop >= 0 ? this.listPaddingTop : this.listPaddingY,
      bottom: this.listPaddingBottom >= 0 ? this.listPaddingBottom : this.listPaddingY })
    .contentStartOffset(readerScrollStartOffset(this.scrollLayout))
    .contentEndOffset(readerScrollEndOffset(this.scrollLayout))
    .scrollBar(BarState.Auto).edgeEffect(this.edgeEffectMode)
    .enableScrollInteraction(this.treeInteractive())
    .cachedCount(4)
    .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST })
    .onWillStartDragging((): void => this.drag())
    .onScrollStart((): void => this.clearChapterPress())
    .onScrollIndex((start: number, end: number): void => this.observeScroll(start, end))
    .onDidScroll((): void => this.publishScrollOffset())
    .onScrollStop((): void => { this.publishScrollOffset(); this.captureViewportAnchor(); this.onScrollSettled(); })
    .onAreaChange((_oldArea: Area, newArea: Area): void => this.observeDirectoryViewport(newArea));
    }
  }

  build() {
    Stack({ alignContent: Alignment.BottomEnd }) {
      if (this.view !== undefined) {
        this.tree();
        if (this.view.visibleTotal === 0 && !this.mangaDisplay && this.headerCount === 0 && this.tailHeight <= 0) this.stateViewport();
      } else if (this.showLoadStatus && !this.retained() && (this.pending || this.failed)) {
        this.stateViewport();
      } else if (this.fontReady) {
        this.fallbackBuilder();
      }
      if (this.showLoadStatus && this.failed && this.retained()) {
        ReaderRecoveryAction({ label: '重试加载目录', generation: this.generation, actionEnabled: this.inputEnabled(),
          onReconcile: (generation: number): void => { if (generation === this.generation) this.retry(); } });
      }
    }.width('100%').height('100%');
  }
}

@Component
struct ReaderMangaDirectoryPaintRow {
  @Prop paint: MangaCatalogRowPaint;
  @Prop scheme: string = 'day';
  @Prop minimumHeight: number = 58;
  @Prop cellHeight: number = 44;
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @Prop pressed: boolean = false;
  @Prop foldPressed: boolean = false;
  @Prop downloadPressed: boolean = false;
  onAccessoryPress: (event: TouchEvent, key: string, enabled: boolean) => void = (): void => {};
  @Prop foldEnabled: boolean = false;
  @Prop downloadEnabled: boolean = false;
  @Prop manageDownloads: boolean = false;
  onSelect: (node: ReaderDirectoryNavigationNode) => void = (): void => {};
  onFold: (node: ReaderDirectoryNavigationNode) => void = (): void => {};
  onDownload: (node: ReaderDirectoryNavigationNode) => void = (): void => {};
  onPress: (event: TouchEvent, key: string, node: ReaderDirectoryNavigationNode) => void = (): void => {};

  private color(role: string): string { return mangaDirectoryColor(role, this.scheme); }

  private buttonScheme(): string { return this.scheme === 'theme-dark' ? 'night' : this.scheme; }

  private surface(): ResourceColor {
    if (this.paint.current) return this.color('active');
    return this.paint.grid || this.paint.node.kind === 'group' ? this.color('soft') : Color.Transparent;
  }

  private radius(): number {
    return this.paint.grid ? MANGA_DIRECTORY_VISUAL.gridRadius : this.paint.node.kind === 'group' ? 10 : 0;
  }

  build() {
    Stack({ alignContent: Alignment.TopEnd }) {
      Row({ space: this.paint.grid ? 2 : 6 }) {
        if (!this.paint.grid && this.paint.current && this.paint.node.kind !== 'group') {
          Row().width(3).height(34).borderRadius(1.5)
            .backgroundColor(readerAppColor('TOK_READ_PRIMARY', this.buttonScheme()))
            .accessibilityLevel('no');
        }
        if (this.paint.foldVisible) {
          Stack({ alignContent: Alignment.Center }) {
            ReaderSymbolIcon({
              symbol: readerUiSymbol('chevronRight'),
              iconSize: 14,
              iconColor: this.color('muted'),
            }).rotate({ angle: this.paint.node.expanded ? 90 : 0 })
              .animation(this.reduceMotion ? null : readerMotionAnimateParam('manga.directory.fold', false));
          }
          .width(44).height(44).borderRadius(22)
          .enabled(this.foldEnabled)
          .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.buttonScheme(), 22, 22,
            this.foldEnabled, this.foldPressed, false))
          .scale(readerPressScale(this.foldPressed, this.reduceMotion))
          .opacity(readerPressOpacity(this.foldPressed, this.reduceMotion))
          .onTouch((event: TouchEvent): void => this.onAccessoryPress(event, 'fold:' + this.paint.key, this.foldEnabled))
          .accessibilityRole(AccessibilityRoleType.BUTTON)
          .accessibilityText(`${this.paint.node.expanded ? '折叠' : '展开'} ${this.paint.label}`)
          .onClick((): void => this.onFold(this.paint.node));
        }
        Column({ space: 2 }) {
          Row({ space: 6 }) {
            Text(this.paint.label)
              .fontSize(MANGA_DIRECTORY_VISUAL.namedFontSize)
              .lineHeight(`${MANGA_DIRECTORY_VISUAL.namedLineHeight}fp`)
              .fontColor(this.color(this.paint.current ? 'green' : 'ink'))
              .fontWeight(this.paint.node.kind === 'group' ? FontWeight.Bold :
                this.paint.current ? FontWeight.Medium : FontWeight.Regular)
              .maxLines(this.paint.grid ? 1 : 2).textOverflow({ overflow: TextOverflow.Ellipsis });
            if (!this.paint.grid && this.paint.current && this.paint.node.kind !== 'group') {
              Text('在读').fontSize(11).lineHeight('14fp').fontWeight(FontWeight.Medium)
                .fontColor(readerAppColor('TOK_ON_PRIMARY', this.buttonScheme()))
                .backgroundColor(readerAppColor('TOK_READ_PRIMARY', this.buttonScheme()))
                .padding({ left: 6, right: 6, top: 2, bottom: 2 }).borderRadius(6);
            }
          }.alignItems(VerticalAlign.Center);
          if (this.paint.context.length > 0) {
            Text(this.paint.context).fontSize(11).lineHeight('15fp').fontColor(this.color('muted'))
              .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
          }
          if (this.paint.status.length > 0) {
            Text(this.paint.status).fontSize(10).lineHeight('14fp').fontColor(this.color('muted'))
              .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
          }
        }.layoutWeight(1).alignItems(this.paint.grid ? HorizontalAlign.Center : HorizontalAlign.Start)
          .constraintSize({ minHeight: this.paint.grid ? this.cellHeight : 44, minWidth: 0 })
          .accessibilityRole(AccessibilityRoleType.BUTTON)
          .accessibilitySelected(this.paint.node.kind === 'group' ? this.paint.node.expanded : this.paint.current)
          .focusable(this.paint.node.kind !== 'disabled')
          .enabled(this.paint.node.kind !== 'disabled')
          .accessibilityText(this.paint.accessibility)
          .onTouch((event: TouchEvent): void => this.onPress(event, 'title:' + this.paint.key, this.paint.node))
          .onClick((): void => this.onSelect(this.paint.node));
        if (this.paint.downloadVisible) {
          Stack({ alignContent: Alignment.Center }) {
            ReaderSymbolIcon({
              symbol: readerUiSymbol(this.paint.downloadLabel.includes('已') ? 'check' : 'download'),
              iconSize: 14,
              iconColor: this.color(this.paint.downloadLabel.includes('已') ? 'green' : 'muted'),
            });
          }
            .width(MANGA_DIRECTORY_VISUAL.downloadGridWidth).height(44).borderRadius(22)
            .enabled(this.downloadEnabled)
            .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.buttonScheme(), 22, 22,
              this.downloadEnabled, this.downloadPressed, false))
            .scale(readerPressScale(this.downloadPressed, this.reduceMotion))
            .opacity(readerPressOpacity(this.downloadPressed, this.reduceMotion))
            .onTouch((event: TouchEvent): void => this.onAccessoryPress(event, 'download:' + this.paint.key, this.downloadEnabled))
            .accessibilityRole(AccessibilityRoleType.BUTTON)
            .accessibilityText(this.manageDownloads ? '管理本章下载' : '下载本章')
            .onClick((): void => this.onDownload(this.paint.node));
        }
      }.width('100%').constraintSize({ minHeight: this.paint.grid ? this.cellHeight : this.minimumHeight })
        .padding({ left: this.paint.grid ? 4 : this.paint.inset, right: this.paint.grid ? 4 : 8 });

      if (this.paint.grid && this.paint.current) {
        Row().width(8).height(8).borderRadius(4)
          .backgroundColor(readerAppColor('TOK_READ_PRIMARY', this.buttonScheme()))
          .margin({ top: 5, right: 5 })
          .hitTestBehavior(HitTestMode.None)
          .accessibilityLevel('no');
      }
    }
      .width('100%')
      .margin({ top: this.paint.top, bottom: this.paint.bottom })
      .border(this.paint.grid ? {
        width: MANGA_DIRECTORY_VISUAL.gridBorder,
        color: this.color(this.paint.current ? 'green' : 'line'),
      } : (this.paint.node.kind !== 'group' ? {
        width: { bottom: MANGA_DIRECTORY_VISUAL.gridBorder },
        color: this.color('line'),
      } : undefined))
      .attributeModifier(new ReaderPressFeedback(this.surface(), this.buttonScheme(), this.radius(), this.radius(),
        this.paint.node.kind !== 'disabled', this.pressed, false))
      .scale(readerPressScale(this.pressed, this.reduceMotion))
      .opacity(readerPressOpacity(this.pressed, this.reduceMotion,
        this.paint.node.kind === 'disabled' ? MANGA_DIRECTORY_VISUAL.disabledOpacity : 1));
  }
}
