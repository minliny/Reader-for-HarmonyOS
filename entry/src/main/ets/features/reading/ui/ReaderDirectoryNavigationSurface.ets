import type { ReaderDirectoryDataPublication } from '../../../common/reading/ReaderDirectoryDataSnapshot';
import type { ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { RemoteReadingPositionScope } from '../../../common/reading/RemoteReadingPositionMigration';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderRecoveryAction } from '../../../ui/feedback/ReaderRecoveryAction';
import { ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { ReaderScrollLayout } from '../../../ui/layout/ReaderScrollLayout';
import { mangaSheetFontsReady, prepareMangaSheetFonts } from '../../../ui/foundation/ReaderFonts';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { ReaderDirectoryNavigationGateway, type ReaderDirectoryNavigationPort, type ReaderDirectoryNavigationPortFactory,
  readerDirectoryScopeKey, backfillRetainedReaderDirectoryNavigation, isReaderDirectoryViewStale,
  readerDirectoryNoteMissingNavigation, type ReaderDirectoryBackfillResult, type ReaderDirectoryNavigationNode,
  type ReaderDirectoryNavigationQuery, type ReaderDirectoryNavigationReady } from '../application/ReaderDirectoryNavigation';
import { openReaderDirectoryNavigation, readerDirectoryToggleCollapsed } from '../presentation/ReaderDirectoryNavigationSession';
import { ReaderDirectoryLocalPreparation } from '../application/ReaderDirectoryBackfill';
import { readerDirectoryObserveScrollIntent, readerDirectoryViewportAnchor } from '../presentation/ReaderDirectoryViewport';
import { resolveReaderDirectoryNavigationRowMetrics } from '../presentation/ReaderFullDirectoryBudget';
import type { ReaderDirectoryChapterStartBookmarkRequest } from '../presentation/ReaderDirectoryMarkerState';
import { DIRECTORY_PAGE_SIZE, cacheReaderDirectoryNavigationPage } from './ReaderDirectoryNavigationDataSource';
import { ReaderDirectoryNavigationList } from './ReaderDirectoryNavigationList';

@Component
export struct ReaderDirectoryNavigationSurface {
  inputCurrent: (() => boolean) | undefined = undefined;
  chapterInputCurrent: ((chapter: LocalReadingTocEntry) => boolean) | undefined = undefined;
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @Prop @Watch('onIdentityChanged') bookId: string = '';
  @Prop @Watch('onIdentityChanged') sourceId: string = 'local';
  @Prop @Watch('onViewInputsChanged') query: string = '';
  @Prop @Watch('onViewInputsChanged') ascending: boolean = true;
  @Prop @Watch('onViewInputsChanged') currentChapterIndex: number = -1;
  @Prop @Watch('onLocateCurrent') locateCurrentRevision: number = 0;
  @Prop @Watch('onIdentityChanged') openRevision: string = '';
  @Prop @Watch('onRefreshRevisionChanged') refreshRevision: number = 0;
  @Prop prepareLocalTxt: boolean = false;
  @Prop interacted: boolean = false;
  @Prop rowHeight: number = 44;
  @Prop compactSheet: boolean = false;
  @Prop expandedLayout: boolean = false;
  @Prop mangaDisplay: boolean = false;
  @Prop mangaFullCatalog: boolean = false;
  @Prop mangaRowMinHeight: number = 58;
  @Prop mangaCatalogDisplay: boolean = false;
  @Prop mangaQuickDisplay: boolean = false;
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
  @Prop directoryEntriesRevision: number = 0;
  @Prop showLoadStatus: boolean = true;
  @Prop chapterDownloadEnabled: boolean = false;
  @Prop chapterDownloadActionsEnabled: boolean = false;
  @Prop chapterStartBookmarkCreationEnabled: boolean = false;
  @Prop bookmarkActionsEnabled: boolean = true;
  @Prop headerCount: number = 0;
  @Prop prefixHeight: number = 0;
  @Prop tailHeight: number = 0;
  @Prop prefixIdentity: string = '';
  @Prop prefixRevealRevision: number = 0;
  @Prop verificationChapterActions: boolean = false;
  @BuilderParam prefixBuilder: () => void = this.emptyPrefix;
  @BuilderParam mangaTailBuilder: () => void = this.emptyPrefix;
  @BuilderParam tailBuilder: () => void = this.emptyPrefix;
  scroller: Scroller | undefined = undefined;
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
  private mounted: boolean = false;
  private generation: number = 0;
  private timer: number = -1;
  private deferred: boolean = false;
  private flat: boolean = false;
  private locate: boolean = false;
  private retriedStale: boolean = false;
  private previousQuery: string = '';
  private previousSort: boolean = true;
  private consumedFilter: string = '';
  private removeScrollObserver?: () => void;

  @Builder private emptyPrefix() {}

  aboutToAppear(): void {
    this.mounted = true;
    this.onIdentityChanged();
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.invalidateRead();
    this.removeScrollObserver?.();
    this.removeScrollObserver = undefined;
    this.runtime = undefined;
    this.gateway = undefined;
    this.feedback.reset();
  }

  private scope(): string { return readerDirectoryScopeKey(this.sourceId, this.bookId); }

  private inputEnabled(): boolean {
    return this.mounted && this.interactionEnabled && (this.inputCurrent?.() ?? true);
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
    if (!this.mounted) return;
    this.invalidateRead();
    this.removeScrollObserver?.();
    this.removeScrollObserver = readerDirectoryObserveScrollIntent(this.scope(), (): void => this.userScroll());
    this.view = undefined;
    this.onTreeStateChange(false);
    this.failed = false;
    this.flat = false;
    this.deferred = false;
    this.locate = false;
    this.rulesPending = false;
    this.retriedStale = false;
    this.consumedFilter = '';
    this.previousQuery = this.query;
    this.previousSort = this.ascending;
    this.fontReady = !this.mangaDisplay || mangaSheetFontsReady();
    this.runtime = this.navigationPortFactory === undefined ? ReaderRuntimeOwner.current() : undefined;
    this.gateway = this.runtime === undefined ? this.navigationPortFactory?.() : new ReaderDirectoryNavigationGateway(this.runtime);
    this.open();
  }

  private onViewInputsChanged(): void {
    if (!this.mounted || this.flat) return;
    const debounce = this.previousQuery !== this.query && this.previousSort === this.ascending && !this.locate;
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
    this.retriedStale = false;
    this.open();
  }

  private onRefreshRevisionChanged(): void {
    if (!this.mounted) return;
    this.flat = false;
    this.rulesPending = true;
    this.retriedStale = false;
    this.open();
  }

  private onInteractionChanged(): void {
    if (!this.mounted || this.flat) return;
    if (!this.interactionEnabled && (this.pending || this.timer >= 0)) {
      this.invalidateRead();
      this.deferred = true;
    } else if (this.interactionEnabled && this.deferred) this.open();
  }

  private userScroll(): void {
    if (this.pending || this.timer >= 0) {
      this.invalidateRead();
      if (this.view === undefined && !this.rulesPending) this.flat = true;
      else this.deferred = true;
    }
    this.onUserScrollIntent();
  }

  private onScrollSettled(): void {
    this.onObservedScrollSettled?.();
    if (this.deferred && !this.flat) this.open();
  }

  private toggle(node: ReaderDirectoryNavigationNode): void {
    if (!this.rowInput() || this.view === undefined || !node.hasChildren) return;
    readerDirectoryToggleCollapsed(this.scope(), this.view.navigationRevision, node.nodeId);
    this.retriedStale = false;
    this.open();
  }

  private async read(gateway: ReaderDirectoryNavigationPort, bookId: string, sourceId: string,
    current: () => boolean, retry: boolean): Promise<ReaderDirectoryNavigationReady | undefined> {
    const query = this.locate ? '' : this.query;
    const filter = JSON.stringify([query.trim(), this.ascending]);
    const startAtCatalogTop = this.mangaFullCatalog && !this.locate && this.consumedFilter !== filter;
    const locate = this.locate || this.mangaQuickDisplay && this.view === undefined && this.currentChapterIndex >= 0 && query.trim() === '';
    const anchor = locate || startAtCatalogTop ? undefined : readerDirectoryViewportAnchor(this.scope());
    const inputs: ReaderDirectoryNavigationQuery = { sourceId, bookId, query, descending: !this.ascending,
      chapterIndex: this.currentChapterIndex < 0 ? undefined : this.currentChapterIndex,
      anchorNodeId: anchor?.nodeId, limit: DIRECTORY_PAGE_SIZE, locateCurrent: locate,
      collapsedNodeIds: this.mangaDisplay && this.mangaQuickDisplay && query.trim().length === 0 ? [] : undefined };
    let reason: string = '';
    const unavailable = (failure: string): void => { reason = failure; };
    let opened = await openReaderDirectoryNavigation(gateway, inputs, current, unavailable);
    if (opened === undefined && current() && sourceId === 'local' && reason === 'navigationMissingOrStale') {
      const runtime = this.runtime, revision = this.openRevision;
      const result: ReaderDirectoryBackfillResult | undefined = this.prepareLocalTxt && runtime !== undefined ?
        await this.localPreparation.run(bookId, revision, (): Promise<ReaderDirectoryBackfillResult> =>
          backfillRetainedReaderDirectoryNavigation(runtime, bookId, (): boolean =>
            this.mounted && this.bookId === bookId && this.sourceId === sourceId && this.openRevision === revision &&
            ReaderRuntimeOwner.isCurrent(runtime), 'txt')) :
        await readerDirectoryNoteMissingNavigation(bookId, reason, retry);
      if (!current()) return undefined;
      if (result?.status === 'ready') opened = await openReaderDirectoryNavigation(gateway, inputs, current, unavailable);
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
        if (page.viewId !== opened.viewId || page.visibleTotal !== opened.visibleTotal ||
          page.nodes.length !== Math.min(DIRECTORY_PAGE_SIZE, opened.visibleTotal - offset)) {
          throw new Error('目录定位数据失效');
        }
        opened.preparedPages = [{ offset, page: cacheReaderDirectoryNavigationPage(opened, offset, page) }];
      }
    }
    if (this.mangaDisplay) {
      opened.startAtCatalogTop = startAtCatalogTop;
      opened.currentDisplayInset = this.locate ? 12 : this.mangaCurrentOpenInset;
      opened.currentDisplaySmooth = this.locate;
      opened.currentDisplayCentered = this.locate && this.mangaFullCatalog;
    }
    this.consumedFilter = filter;
    return opened;
  }

  private open(retry: boolean = false): void {
    const gateway = this.gateway;
    if (!this.mounted || gateway === undefined || this.bookId.length === 0) return;
    this.invalidateRead();
    this.failed = false;
    this.deferred = !this.interactionEnabled;
    if (this.deferred) return;
    const generation = this.generation, bookId = this.bookId, sourceId = this.sourceId;
    const current = (): boolean => this.mounted && this.interactionEnabled && generation === this.generation &&
      bookId === this.bookId && sourceId === this.sourceId &&
      (this.runtime === undefined || ReaderRuntimeOwner.isCurrent(this.runtime));
    this.pending = true;
    const font = this.fontReady ? Promise.resolve(true) : prepareMangaSheetFonts();
    void font.then(async (ready: boolean): Promise<void> => {
      if (!current()) return;
      if (!ready) throw new Error('目录字体暂不可用');
      this.fontReady = true;
      const opened = await this.read(gateway, bookId, sourceId, current, retry);
      if (!current()) return;
      this.pending = false;
      this.rulesPending = false;
      this.locate = false;
      this.retriedStale = false;
      this.flat = opened === undefined || this.view === undefined && this.interacted;
      this.view = this.flat ? undefined : opened;
      this.onTreeStateChange(!this.flat);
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

  @Builder
  private tree() {
    if (this.view !== undefined) {
      ReaderDirectoryNavigationList({
        inputCurrent: (): boolean => this.rowInput(), chapterInputCurrent: this.chapterInputCurrent,
        verificationChapterActions: this.verificationChapterActions, navigationPortFactory: this.navigationPortFactory,
        view: this.view, sourceId: this.sourceId, bookId: this.bookId,
        rowHeight: resolveReaderDirectoryNavigationRowMetrics(this.rowHeight, this.mangaDisplay, this.compactSheet).rowHeight,
        compactSheet: this.compactSheet, expandedLayout: this.expandedLayout,
        titleMaxLines: resolveReaderDirectoryNavigationRowMetrics(this.rowHeight, this.mangaDisplay, this.compactSheet).titleMaxLines,
        mangaDisplay: this.mangaDisplay, mangaRowMinHeight: this.mangaRowMinHeight, mangaScheme: this.mangaScheme,
        mangaCatalogDisplay: this.mangaCatalogDisplay, mangaCatalogNarrow: this.mangaCatalogNarrow,
        mangaInitialViewportWidth: this.mangaInitialViewportWidth, mangaVisibleTopInset: this.mangaVisibleTopInset,
        mangaQuickDisplay: this.mangaQuickDisplay, mangaSearchActive: this.mangaDisplay && this.query.trim().length > 0,
        currentChapterIndex: this.currentChapterIndex, listPaddingX: this.listPaddingX, listPaddingY: this.listPaddingY,
        listPaddingRight: this.listPaddingRight, listPaddingTop: this.listPaddingTop, listPaddingBottom: this.listPaddingBottom,
        scrollLayout: this.scrollLayout, edgeEffectMode: this.edgeEffectMode, interactionEnabled: this.interactionEnabled && !this.rulesPending,
        chapterEntries: this.chapterEntries, directoryPublication: this.directoryPublication, directoryEntriesRevision: this.directoryEntriesRevision,
        chapterDownloadEnabled: this.chapterDownloadEnabled, chapterDownloadActionsEnabled: this.chapterDownloadActionsEnabled,
        chapterStartBookmarkCreationEnabled: this.chapterStartBookmarkCreationEnabled, bookmarkActionsEnabled: this.bookmarkActionsEnabled,
        headerCount: this.headerCount, prefixHeight: this.prefixHeight, prefixIdentity: this.prefixIdentity,
        prefixRevealRevision: this.prefixRevealRevision, tailHeight: this.tailHeight, scroller: this.scroller,
        prefixBuilder: (): void => this.prefixBuilder(), tailBuilder: (): void => this.tailBuilder(),
        mangaTailBuilder: (): void => this.mangaTailBuilder(), emptyBuilder: (): void => this.pageState(),
        emptyReadStateVisible: this.showLoadStatus && (this.pending || this.failed),
        onSelectTarget: this.onSelectTarget, onToggleNode: (node: ReaderDirectoryNavigationNode): void => this.toggle(node),
        onUserScrollIntent: (): void => this.userScroll(), onScrollSettled: (): void => this.onScrollSettled(),
        onFirstLayout: this.onFirstLayout, onScrollOffset: this.onScrollOffset, onClearSearch: this.onClearSearch,
        onInvalidated: (stale: boolean): void => { if (!this.pending) this.onInvalidated(stale); },
        onDeleteBookmarks: this.onDeleteBookmarks, onDownloadChapter: this.onDownloadChapter,
        onCreateChapterStartBookmark: this.onCreateChapterStartBookmark,
      });
    }
  }

  build() {
    Stack({ alignContent: Alignment.BottomEnd }) {
      if (this.view !== undefined) {
        this.tree();
        if (this.view.visibleTotal === 0 && !this.mangaDisplay && this.headerCount === 0 && this.tailHeight <= 0) this.pageState();
      } else if (this.showLoadStatus && !this.retained() && (this.pending || this.failed)) {
        this.pageState();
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
