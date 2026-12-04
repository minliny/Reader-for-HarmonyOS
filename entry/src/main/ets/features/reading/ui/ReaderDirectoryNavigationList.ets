import { ReaderDelayedRowPress, readerAnimatePress, readerPressOpacity, readerPressScale, readerPressSurface } from '../../../ui/foundation/ReaderPressMotion';
import { ReaderDirectoryDataPublication, sameReaderDirectoryData } from '../../../common/reading/ReaderDirectoryDataSnapshot';
import type { ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import { ReaderActionAccessibility, readerActionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { TYPE_APP_INHERITED_HINT, TYPE_READER_DIRECTORY_TITLE } from '../../../ui/foundation/ReaderTypography';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import {
  isReaderNativeChromeStyle,
  isReaderRealtimeBlurEnabled,
  type ReaderNavigationPreferences,
} from '../../../common/HarmonyCapabilityPolicy';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { readerFrostedInnerSurfaceColor } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { ReaderScrollLayout, readerScrollEndOffset, readerScrollStartOffset } from '../../../ui/layout/ReaderScrollLayout';
import { ReaderPostLayoutFrame } from '../../../ui/layout/ReaderPostLayoutFrame';
import { READER_FONT_NOTO_SANS_SC_UI_REGULAR, READER_FONT_NOTO_SANS_SC_UI_MEDIUM,
  READER_FONT_NOTO_SANS_SC_UI_BOLD } from '../../../ui/foundation/ReaderFontFamilies';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { MANGA_DIRECTORY_VISUAL, mangaDirectoryColor, mangaDirectoryScale } from '../../../ui/patterns/MangaDirectoryVisual';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { ReaderDirectoryNavigationGateway, type ReaderDirectoryNavigationPort, type ReaderDirectoryNavigationPortFactory, readerDirectoryScopeKey, isReaderDirectoryViewStale, type ReaderDirectoryNavigationNode,
  type ReaderDirectoryNavigationReady, type ReaderDirectoryNavigationPage } from '../application/ReaderDirectoryNavigation';
import type { RemoteReadingPositionScope } from '../../../common/reading/RemoteReadingPositionMigration';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import { readerDirectoryBookmarkMarkerState, type ReaderDirectoryChapterStartBookmarkRequest } from '../presentation/ReaderDirectoryMarkerState';
import { LengthMetrics } from '@kit.ArkUI';
import {
  ReaderDirectoryMangaNumberCell,
  ReaderDirectoryMangaRowView,
  type ReaderMangaRowVisualProps,
} from './ReaderDirectoryMangaViews';
import { readerDirectoryObserveScrollCommand, readerDirectoryObserveScrollIntent, readerDirectorySaveViewportAnchor, readerDirectoryViewportAnchor,
  type ReaderDirectoryViewportAnchor } from '../presentation/ReaderDirectoryViewport';
import {
  DIRECTORY_PAGE_SIZE,
  cacheReaderDirectoryNavigationPage,
  cachedDirectoryPage,
  ReaderDirectoryPageWindow,
  ReaderDirectoryNavigationDataSource,
  ReaderDirectoryTreeTitle,
  ReaderDirectoryMangaEmptyState,
  ReaderDirectoryTextChapterAccessories,
  type ReaderDirectoryNavigationItem,
  type ReaderDirectoryNavigationPendingPage,
  type ReaderDirectoryPositionPlan,
} from './ReaderDirectoryNavigationDataSource';
import {
  type MangaNodeDisplayCache,
  type MangaGridProjectionState,
  createMangaNodeDisplayCache,
  createMangaGridProjectionState,
  resetMangaGridProjectionState,
  mangaGridPlacementForNode,
  resolveMangaCellColumns,
  resolveMangaFirstGridRun,
  resolveMangaGridIrregularIndexes,
  resolveMangaGridSpanAt,
  resolveMangaCellLabelNumber,
  isMangaCellParts,
  resolveMangaCellPartText,
  isMangaGridRowPlacement,
  resolveMangaDisplayProjection,
  resolveMangaContextTitle,
  formatMangaStatusText,
  computeMangaAccessoryWidth,
  formatMangaRowAccessibility,
  formatTextRowAccessibility,
  updateMangaGridProjection,
  resolveMangaCellTop,
  resolveMangaCellBottom,
  resolveDirectoryPositionPlan,
  resolvePositionStartExtraOffset,
  formatNavigationRowKey,
  collectChapterEntriesDiff,
  isDownloadStateVisualAllowed,
} from './ReaderDirectoryMangaModel';

export { cacheReaderDirectoryNavigationPage, ReaderDirectoryPageWindow };

/** Virtual, Core-paged display rows. Its placeholders never claim a chapter identity. */
@Component
export struct ReaderDirectoryNavigationList {
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerWindowMetricsRevision') private windowMetricsRevision: number = 0;
  @StorageProp('readerNavigationAppearancePreferences')
  private navigationPreferences: ReaderNavigationPreferences = defaultNavigationPreferences();

  private isFrostedInner(): boolean {
    return this.compactSheet &&
      isReaderNativeChromeStyle(this.navigationPreferences) &&
      isReaderRealtimeBlurEnabled(this.navigationPreferences);
  }
  @Prop @Watch('onViewChanged') view: ReaderDirectoryNavigationReady;
  @Prop bookId: string = '';
  @Prop sourceId: string = 'local';
  @Prop @Watch('onControlRowHeightChanged') rowHeight: number = 44;
  @Prop compactSheet: boolean = false;
  @Prop expandedLayout: boolean = false;
  @Prop titleMaxLines: number = 1;
  @Prop mangaDisplay: boolean = false;
  @Prop @Watch('onMangaQuickChanged') mangaQuickDisplay: boolean = false;
  @Prop mangaRowMinHeight: number = 58;
  @Prop mangaCatalogDisplay: boolean = false;
  @Prop mangaCatalogNarrow: boolean | undefined = undefined;
  @Prop mangaInitialViewportWidth: number = 0;
  /** Parent-owned fixed header bottom in this scroll viewport's coordinates. */
  @Prop mangaVisibleTopInset: number = 0;
  @Prop @Watch('onMangaQuickChanged') mangaSearchActive: boolean = false;
  @State private rowPresentationRevision: number = 0;
  @State private mangaViewportWidth: number = 0;
  @Prop mangaScheme: string = '';
  @Prop currentChapterIndex: number = -1;
  @Prop listPaddingX: number = 10;
  @Prop listPaddingRight: number = -1;
  @Prop listPaddingY: number = 5;
  @Prop scrollLayout: ReaderScrollLayout = new ReaderScrollLayout(0, 0, 'contentOffset');
  @Prop listPaddingTop: number = -1;
  @Prop listPaddingBottom: number = -1;
  @Prop edgeEffectMode: EdgeEffect = EdgeEffect.None;
  @Prop @Watch('onInteractionChanged') interactionEnabled: boolean = true;
  inputCurrent: (() => boolean) | undefined = undefined;
  chapterInputCurrent: ((chapter: LocalReadingTocEntry) => boolean) | undefined = undefined;
  chapterEntries: LocalReadingTocEntry[] = [];
  directoryPublication: ReaderDirectoryDataPublication | undefined = undefined;
  @Prop @Watch('onChapterEntriesChanged') directoryEntriesRevision: number = 0;
  private currentDirectoryEntries(): LocalReadingTocEntry[] {
    return this.directoryPublication?.entriesAt(this.directoryEntriesRevision) ?? this.chapterEntries;
  }
  @Prop chapterDownloadEnabled: boolean = false;
  @Prop chapterDownloadActionsEnabled: boolean = false;
  @Prop chapterStartBookmarkCreationEnabled: boolean = false;
  @Prop bookmarkActionsEnabled: boolean = true;
  @Prop verificationChapterActions: boolean = false;
  /** One optional native-only prefix; Core/page ranks stay zero based. */
  @Prop @Watch('onPrefixChanged') headerCount: number = 0;
  @Prop @Watch('onPrefixChanged') prefixHeight: number = 0;
  @Prop @Watch('onPrefixChanged') prefixIdentity: string = '';
  @Prop @Watch('onPrefixReveal') prefixRevealRevision: number = 0;
  @BuilderParam prefixBuilder: () => void = this.emptyPrefix;
  @BuilderParam mangaTailBuilder: () => void = this.emptyPrefix;
  @Prop tailHeight: number = 0;
  @BuilderParam tailBuilder: () => void = this.emptyPrefix;
  @BuilderParam emptyBuilder: () => void = this.emptyPrefix;
  @Prop emptyReadStateVisible: boolean = false;
  scroller: Scroller | undefined = undefined;
  onSelectTarget: (chapterIndex: number, chapterOffsetScalar: number, positionScope?: RemoteReadingPositionScope, directoryTargetProof?: ReaderDirectoryTargetProof) => void =
    (_chapterIndex: number, _chapterOffsetScalar: number, _positionScope?: RemoteReadingPositionScope, _directoryTargetProof?: ReaderDirectoryTargetProof): void => {};
  onToggleNode: (node: ReaderDirectoryNavigationNode) => void = (_node: ReaderDirectoryNavigationNode): void => {};
  onUserScrollIntent: () => void = (): void => {};
  onScrollSettled: () => void = (): void => {};
  onScrollOffset: (offset: number) => void = (_offset: number): void => {};
  onClearSearch: () => void = (): void => {};
  onFirstLayout: () => void = (): void => {};
  onInvalidated: (stale: boolean) => void = (_stale: boolean): void => {};
  onDeleteBookmarks: (times: number[]) => void = (_times: number[]): void => {};
  onDownloadChapter: (chapterIndex: number) => void = (_chapterIndex: number): void => {};
  onCreateChapterStartBookmark: (request: ReaderDirectoryChapterStartBookmarkRequest) => void =
    (_request: ReaderDirectoryChapterStartBookmarkRequest): void => {};
  private dataSource: ReaderDirectoryNavigationDataSource =
    new ReaderDirectoryNavigationDataSource((offset: number): void => this.loadPage(offset));
  /** Optional dependency only; absent callers keep the production Gateway. */
  navigationPortFactory: ReaderDirectoryNavigationPortFactory | undefined = undefined;
  private gateway: ReaderDirectoryNavigationPort | undefined = undefined;
  @State private chapterPressKey: string = '';
  private readonly chapterDelayedPress: ReaderDelayedRowPress = new ReaderDelayedRowPress((key: string): void => {
    if (key.length === 0) this.chapterPressKey = '';
    else readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.chapterPressKey = key; });
  });
  private mounted: boolean = false;
  private generation: number = 0;
  private layoutReady: boolean = false;
  private mangaViewportHeight: number = 0;
  private chapterByIndex: Map<number, LocalReadingTocEntry> = new Map<number, LocalReadingTocEntry>();
  private loadedChapters: Map<number, LocalReadingTocEntry> = new Map<number, LocalReadingTocEntry>();
  private chapterSource: LocalReadingTocEntry[] | undefined = undefined;
  private initialPositionPending: boolean = true;
  private positionPlan: ReaderDirectoryPositionPlan | undefined = undefined;
  private firstVisibleIndex: number = 0;
  private boundHeaderCount: number = 0;
  private boundPrefixIdentity: string = '';
  private boundPrefixHeight: number = 0;
  private prefixLayoutGeneration: number = 0;
  private prefixChangePending: boolean = false;
  private prefixChangeHadHeader: boolean = false;
  private prefixChangeIdentity: string = '';
  private prefixChangeOffset: number = 0;
  private prefixRevealActive: boolean = false;
  private prefixEverMounted: boolean = false;
  private prefixScrollIntentUnsubscribe: (() => void) | undefined = undefined;
  private selectionGeneration: number = 0;
  private pendingPages: ReaderDirectoryNavigationPendingPage[] = [];
  private scrollCommandUnsubscribe: (() => void) | undefined = undefined;
  // Numeric layout metadata only: chapter nodes remain solely in the shared
  // 12-page LRU, including while a different directory owns the viewport.
  private readonly mangaGrid: MangaGridProjectionState = createMangaGridProjectionState();
  private mangaDisplayCache: MangaNodeDisplayCache = createMangaNodeDisplayCache();
  private gridOptions: GridLayoutOptions = { regularSize: [1, 1] };
  private mangaDragging: boolean = false;

  aboutToAppear(): void {
    this.mounted = true;
    this.generation += 1;
    this.layoutReady = false;
    this.mangaViewportHeight = 0;
    this.initialPositionPending = true;
    this.mangaDragging = false;
    this.pendingPages = [];
    this.boundHeaderCount = this.nativeHeaderCount();
    if (this.boundHeaderCount === 1) this.prefixEverMounted = true;
    this.boundPrefixIdentity = this.prefixIdentity;
    this.boundPrefixHeight = this.prefixHeight;
    this.prefixRevealActive = false; this.prefixChangePending = false;
    this.bindPrefixScrollIntent();
    if (this.navigationPortFactory !== undefined) {
      this.gateway = this.navigationPortFactory();
    } else {
      this.gateway = new ReaderDirectoryNavigationGateway(ReaderRuntimeOwner.current());
    }
    this.scrollCommandUnsubscribe = readerDirectoryObserveScrollCommand(readerDirectoryScopeKey(this.sourceId, this.bookId),
      (): void => this.onScrollCommand());
    this.dataSource.replace(this.view);
    this.rowPresentationRevision += 1;
    this.positionPlan = this.planPosition(true);
    this.onChapterEntriesChanged();
  }

  aboutToDisappear(): void {
    this.clearChapterPress();
    this.captureViewportAnchor();
    this.scrollCommandUnsubscribe?.();
    this.scrollCommandUnsubscribe = undefined;
    this.prefixScrollIntentUnsubscribe?.(); this.prefixScrollIntentUnsubscribe = undefined;
    this.mounted = false; this.generation += 1; this.selectionGeneration += 1; this.prefixLayoutGeneration += 1; this.pendingPages = [];
    resetMangaGridProjectionState(this.mangaGrid);
  }

  private onScrollCommand(): void {
    const generation = this.generation;
    // A no-op at the current edge need not produce ArkUI onScrollStop. Let
    // scrollEdge update native geometry, then reuse the normal settle path.
    setTimeout((): void => {
      if (!this.mounted || generation !== this.generation) return;
      this.captureViewportAnchor();
      this.onScrollSettled();
    }, 0);
  }

  private onViewChanged(): void {
    this.clearChapterPress();
    if (!this.mounted) return;
    if (this.dataSource.currentView()?.viewId === this.view.viewId) return;
    if (!this.prefixChangePending) this.captureViewportAnchor();
    this.prefixLayoutGeneration += 1; this.prefixChangePending = false;
    this.prefixRevealActive = false;
    this.generation += 1;
    this.selectionGeneration += 1;
    this.pendingPages = [];
    this.positionPlan = this.planPosition(true);
    this.initialPositionPending = this.positionPlan !== undefined;
    this.dataSource.replace(this.view);
    this.rowPresentationRevision += 1;
    this.schedulePosition();
  }

  private onMangaQuickChanged(): void {
    if (!this.mounted) return;
    this.selectionGeneration += 1;
    this.captureViewportAnchor();
    this.rowPresentationRevision += 1;
    this.positionPlan = this.planPosition();
    this.initialPositionPending = this.positionPlan !== undefined;
    this.schedulePosition();
  }

  private onControlRowHeightChanged(): void {
    if (!this.mounted || this.mangaDisplay || this.initialPositionPending) return;
    this.captureViewportAnchor();
    const anchor = readerDirectoryViewportAnchor(readerDirectoryScopeKey(this.sourceId, this.bookId));
    if (anchor === undefined || anchor.viewId !== this.view.viewId ||
      anchor.navigationRevision !== this.view.navigationRevision) return;
    this.positionPlan = { viewId: this.view.viewId, index: anchor.visibleIndex,
      rowFraction: anchor.rowFraction, align: ScrollAlign.START };
    this.initialPositionPending = true;
    this.schedulePosition();
  }

  private onInteractionChanged(): void {
    if (!this.interactionEnabled) this.clearChapterPress();
    if (!this.mounted) return;
    if (!this.interactionEnabled) {
      this.retirePrefixPosition();
      this.mangaDragging = false;
      this.selectionGeneration += 1;
      this.captureViewportAnchor();
      return;
    }
    const generation = this.generation;
    // @Watch runs in ArkUI reconciliation. Publish DataSource notifications
    // on the next turn, after the motion endpoint's component update exits.
    setTimeout((): void => {
      if (!this.mounted || !this.interactionEnabled || generation !== this.generation) return;
      const pages = this.takePendingViewportPages();
      for (const item of pages) this.dataSource.admit(item.offset, item.page);
      if (pages.length > 0) this.rowPresentationRevision += 1;
      const anchor = readerDirectoryViewportAnchor(readerDirectoryScopeKey(this.sourceId, this.bookId));
      if (anchor !== undefined && anchor.viewId === this.view.viewId &&
        anchor.navigationRevision === this.view.navigationRevision) {
        this.positionPlan = { viewId: this.view.viewId, index: anchor.visibleIndex,
          rowFraction: anchor.rowFraction, leadingInsetProgress: anchor.leadingInsetProgress, align: ScrollAlign.START };
        this.initialPositionPending = true;
        this.positionInitialCurrent();
      }
    }, 0);
  }

  @Builder
  private emptyPrefix() {}

  private nativeHeaderCount(): number { return this.headerCount === 1 ? 1 : 0; }

  private retirePrefixPosition(): void {
    if (this.nativeHeaderCount() !== 1 && !this.prefixChangePending) return;
    this.prefixLayoutGeneration += 1; this.prefixChangePending = false;
    this.prefixRevealActive = false;
    this.initialPositionPending = false; this.positionPlan = undefined;
  }

  private onPrefixReveal(): void {
    this.retirePrefixPosition();
    if (this.nativeHeaderCount() === 1) this.prefixRevealActive = true;
  }

  private bindPrefixScrollIntent(): void {
    this.prefixScrollIntentUnsubscribe?.(); this.prefixScrollIntentUnsubscribe = undefined;
    if (this.nativeHeaderCount() === 1) {
      this.prefixScrollIntentUnsubscribe = readerDirectoryObserveScrollIntent(readerDirectoryScopeKey(this.sourceId, this.bookId),
        (): void => this.retirePrefixPosition());
    }
  }

  private nativeDisplayIndex(index: number, headerCount: number = this.nativeHeaderCount()): number | undefined {
    const total = this.dataSource.currentView()?.visibleTotal ?? this.view.visibleTotal;
    if (!Number.isInteger(index) || index < 0 || index >= total) return undefined;
    const display = this.mangaDisplay && this.mangaQuickDisplay && !this.mangaSearchActive ?
      this.dataSource.displayIndex(index) : index;
    return display === undefined ? undefined : display + headerCount;
  }

  private dataIndex(nativeIndex: number): number {
    const index = nativeIndex - this.nativeHeaderCount();
    if (!Number.isInteger(index) || index < 0) return -1;
    return this.mangaDisplay && this.mangaQuickDisplay && !this.mangaSearchActive ?
      this.dataSource.coreIndex(index) : index < this.view.visibleTotal ? index : -1;
  }

  private onPrefixChanged(): void {
    if (!this.mounted) return;
    const count = this.nativeHeaderCount();
    if (count === 1) this.prefixEverMounted = true;
    if (count === this.boundHeaderCount && this.prefixIdentity === this.boundPrefixIdentity &&
      this.prefixHeight === this.boundPrefixHeight) return;
    // One reconciliation may update count, identity and measured height. Only
    // its first watch still owns the old native index space.
    if (!this.prefixChangePending) {
      this.captureViewportAnchor(this.boundHeaderCount);
      this.prefixChangeHadHeader = this.prefixRevealActive || this.boundHeaderCount > 0 && this.firstVisibleIndex < 0;
      this.prefixChangeIdentity = this.boundPrefixIdentity;
      this.prefixChangeOffset = 0;
      if (this.prefixChangeHadHeader && !this.prefixRevealActive) {
        try { this.prefixChangeOffset = Math.max(0, this.scroller?.currentOffset().yOffset ?? 0); } catch (_error) { /* Unbound scroller keeps offset 0, which restores to the prefix top. */ }
      }
      this.prefixChangePending = true;
    }
    if (count !== this.boundHeaderCount) this.layoutReady = false;
    this.boundHeaderCount = count; this.boundPrefixIdentity = this.prefixIdentity; this.boundPrefixHeight = this.prefixHeight;
    this.bindPrefixScrollIntent();
    const epoch = ++this.prefixLayoutGeneration, generation = this.generation, viewId = this.view.viewId;
    setTimeout((): void => {
      if (!this.mounted || !this.interactionEnabled || epoch !== this.prefixLayoutGeneration ||
        generation !== this.generation || viewId !== this.view.viewId) return;
      const prefixWasVisible = this.prefixChangeHadHeader;
      const prefixOffset = this.prefixChangeIdentity === this.prefixIdentity ? this.prefixChangeOffset : 0;
      this.prefixChangePending = false;
      if (prefixWasVisible) {
        // Prefix pixels are UI state only. Never save them as Core rank zero.
        this.initialPositionPending = false; this.positionPlan = undefined;
        try {
          if (count > 0) this.scroller?.scrollTo({ xOffset: 0, yOffset: Math.min(prefixOffset, Math.max(0, this.prefixHeight)) });
          else if (this.view.visibleTotal > 0) this.scroller?.scrollToIndex(0, false, ScrollAlign.START);
        } catch (_error) { /* Scroller may be unbound during list rebuild; the next layout re-anchors. */ }
      } else {
        this.positionPlan = this.planPosition();
        this.initialPositionPending = this.positionPlan !== undefined;
        this.positionInitialCurrent();
      }
    }, 0);
  }

  private captureViewportAnchor(headerCount: number = this.nativeHeaderCount()): void {
    const view = this.dataSource.currentView();
    const index = this.firstVisibleIndex;
    const node = this.dataSource.loadedNode(index);
    if (view === undefined || node === undefined || this.scroller === undefined) return;
    try {
      const displayIndex = this.nativeDisplayIndex(index, headerCount);
      if (displayIndex === undefined) return;
      const rect = this.scroller.getItemRect(displayIndex);
      if (!Number.isFinite(rect.y) || !Number.isFinite(rect.height) || rect.height <= 0) return;
      const anchor: ReaderDirectoryViewportAnchor = { bookId: readerDirectoryScopeKey(this.sourceId, this.bookId),
        navigationRevision: view.navigationRevision, viewId: view.viewId,
        nodeId: node.nodeId, visibleIndex: index, rowFraction: -rect.y / rect.height };
      if (this.mangaDisplay && !this.mangaQuickDisplay && headerCount === 0 && index === 0 && rect.y > 0) {
        const inset = this.mangaContentStartOffset();
        // Space before the first row is measured chrome. Saving only the
        // clamped row fraction would move that row under the fixed header.
        if (inset > 0) anchor.leadingInsetProgress = Math.max(0, 1 - rect.y / inset);
      }
      readerDirectorySaveViewportAnchor(anchor);
    } catch (_error) { /* The native List may be between layout frames. */ }
  }

  private planPosition(adoptingView: boolean = false): ReaderDirectoryPositionPlan | undefined {
    const anchor = readerDirectoryViewportAnchor(readerDirectoryScopeKey(this.sourceId, this.bookId));
    const plan = resolveDirectoryPositionPlan(
      adoptingView, this.mangaDisplay, this.mangaQuickDisplay, this.nativeHeaderCount(), this.view, anchor,
    );
    if (plan === undefined) return undefined;
    return {
      viewId: plan.viewId,
      index: plan.index,
      rowFraction: plan.rowFraction,
      leadingInsetProgress: plan.leadingInsetProgress,
      align: plan.alignKind === 'start' ? ScrollAlign.START : ScrollAlign.CENTER,
      currentInset: plan.currentInset,
      smooth: plan.smooth,
      startAtCatalogTop: plan.startAtCatalogTop,
    };
  }

  private schedulePosition(): void {
    const generation = this.generation, prefixEpoch = this.prefixLayoutGeneration;
    const apply = (): void => {
      if (this.mounted && generation === this.generation && prefixEpoch === this.prefixLayoutGeneration) this.positionInitialCurrent();
    };
    if (this.positionPlan?.startAtCatalogTop) {
      const context = this.getUIContext();
      // LazyForEach must adopt the accepted view before its first item can align.
      context.postFrameCallback(new ReaderPostLayoutFrame(context, apply));
    } else {
      setTimeout(apply, 0);
    }
  }

  private chapterEntry(index: number): LocalReadingTocEntry | undefined {
    if (this.directoryPublication !== undefined) return this.directoryPublication.entryAt(this.directoryEntriesRevision, index);
    return this.chapterByIndex.get(index);
  }

  private onChapterEntriesChanged(): void {
    const source = this.currentDirectoryEntries();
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
    return chapter !== undefined && this.directoryInputCurrent() && this.bookmarkActionVisual(chapter) &&
      (this.chapterInputCurrent?.(chapter) ?? true);
  }

  private marker(chapter: LocalReadingTocEntry): void {
    if (!this.bookmarkActionEnabled(chapter)) return;
    const state = readerDirectoryBookmarkMarkerState(chapter);
    if (state.kind === 'bookmarked') this.onDeleteBookmarks(state.bookmarkTimes);
    else if (state.kind === 'empty' && this.chapterStartBookmarkCreationEnabled)
      this.onCreateChapterStartBookmark(state.createRequest);
  }

  private directoryInputCurrent(): boolean {
    return this.mounted && this.interactionEnabled && (this.inputCurrent?.() ?? true);
  }

  private toggleNode(node: ReaderDirectoryNavigationNode): void {
    if (!this.directoryInputCurrent()) return;
    this.captureViewportAnchor();
    this.onToggleNode(node);
  }

  private canDownloadTargetVisual(node: ReaderDirectoryNavigationNode, admitted?: LocalReadingTocEntry): boolean {
    const chapter = admitted ?? (node.chapterIndex === undefined ? undefined : this.chapterEntry(node.chapterIndex));
    return isDownloadStateVisualAllowed(this.chapterDownloadEnabled, this.chapterDownloadActionsEnabled, node, chapter);
  }

  private canDownloadTarget(node: ReaderDirectoryNavigationNode, admitted?: LocalReadingTocEntry): boolean {
    if (!this.directoryInputCurrent() || !this.chapterDownloadEnabled || node.kind !== 'target' || node.chapterIndex === undefined) return false;
    if (this.mangaDisplay) {
      const revision = this.rowPresentationRevision;
      const current = this.dataSource.loadedItemById(node.nodeId)?.node;
      if (revision < 0 || this.dataSource.currentView()?.viewId !== this.view.viewId ||
        current?.kind !== 'target' || current.chapterIndex !== node.chapterIndex) return false;
    }
    if (this.mangaQuickDisplay && !this.mangaSearchActive) {
      const index = this.dataSource.loadedItemById(node.nodeId)?.index;
      if (index === undefined || this.dataSource.displayIndex(index) === undefined) return false;
    }
    const chapter = admitted ?? this.chapterEntry(node.chapterIndex);
    return chapter !== undefined && (this.chapterInputCurrent?.(chapter) ?? true) && chapter.navigable !== false &&
      (this.chapterDownloadActionsEnabled && chapter.downloadState !== 'unknown' ||
        chapter.downloadState === 'missing' || chapter.downloadState === 'cached' ||
        chapter.downloadState === 'failed' || chapter.downloadState === 'cancelled');
  }

  private downloadTarget(node: ReaderDirectoryNavigationNode): void {
    if (!this.canDownloadTarget(node) || this.gateway === undefined) return;
    const generation = this.generation, viewId = this.view.viewId, bookId = this.bookId, sourceId = this.sourceId;
    const current = (): boolean => this.mounted && generation === this.generation && viewId === this.view.viewId &&
      bookId === this.bookId && sourceId === this.sourceId;
    // Download the canonical chapter only after the same Core revision/target
    // proof used by reading selection succeeds. This never changes progress.
    void this.gateway.resolveTarget(bookId, viewId, node.nodeId, current)
      .then((target): void => {
        if (!current() || target.chapterIndex !== node.chapterIndex || !this.canDownloadTarget(node)) return;
        this.onDownloadChapter(target.chapterIndex);
      }).catch((_error: Error): void => { if (current()) this.onInvalidated(isReaderDirectoryViewStale(_error)); });
  }

  private positionInitialCurrent(): void {
    if (!this.initialPositionPending || this.scroller === undefined) return;
    const plan = this.positionPlan ?? this.planPosition();
    if (plan === undefined || plan.viewId !== this.view.viewId) return;
    if (plan.startAtCatalogTop) {
      if (!this.layoutReady) return;
      try {
        if (this.nativeHeaderCount() === 0 && this.mangaContentStartOffset() > 0) {
          this.scroller.scrollEdge(Edge.Top);
        } else {
          this.scroller.scrollToIndex(0, false, ScrollAlign.START);
        }
        this.initialPositionPending = false;
        this.positionPlan = undefined;
      } catch (_detached) { /* The first native layout can still admit this plan. */ }
      return;
    }
    const displayIndex = this.nativeDisplayIndex(plan.index);
    if (displayIndex === undefined) return;
    try {
      if (plan.align === ScrollAlign.START) {
        const rowH = this.mangaDisplay ? this.positionRowHeight(plan.index) : this.rowHeight;
        const offset = resolvePositionStartExtraOffset(
          this.mangaDisplay, this.mangaQuickDisplay, this.nativeHeaderCount(),
          this.mangaViewportHeight, this.mangaVisibleTopInset, this.mangaContentStartOffset(),
          rowH, plan.index, plan.currentInset, plan.leadingInsetProgress, plan.rowFraction,
        );
        this.scroller.scrollToIndex(displayIndex, plan.smooth === true && !this.reduceMotion, ScrollAlign.START,
          { extraOffset: LengthMetrics.vp(offset) });
      } else if (this.mangaDisplay && this.mangaQuickDisplay && !this.mangaSearchActive) {
        this.scroller.scrollToIndex(displayIndex, false, ScrollAlign.CENTER);
      } else {
        this.scroller.scrollToIndex(displayIndex, false, ScrollAlign.CENTER);
      }
      this.initialPositionPending = false;
      this.positionPlan = undefined;
    } catch (_error) { /* Native layout will call again after its first frame. */ }
  }

  private selectTarget(node: ReaderDirectoryNavigationNode): void {
    if (!this.directoryInputCurrent() || node.kind !== 'target' || node.chapterIndex === undefined || this.gateway === undefined) {
      return;
    }
    const generation = this.generation;
    const selection = ++this.selectionGeneration;
    const viewId = this.view.viewId, bookId = this.bookId;
    void this.gateway.resolveTarget(bookId, viewId, node.nodeId,
      (): boolean => this.mounted && generation === this.generation && selection === this.selectionGeneration &&
        this.directoryInputCurrent() && viewId === this.view.viewId && bookId === this.bookId &&
        !(this.mangaQuickDisplay && !this.mangaSearchActive &&
          this.dataSource.displayIndex(this.dataSource.loadedItemById(node.nodeId)?.index ?? -1) === undefined))
      .then((target): void => {
        if (!this.directoryInputCurrent() || generation !== this.generation || selection !== this.selectionGeneration ||
          viewId !== this.view.viewId || bookId !== this.bookId) {
          return;
        }
        if (this.mangaQuickDisplay && !this.mangaSearchActive &&
          this.dataSource.displayIndex(this.dataSource.loadedItemById(node.nodeId)?.index ?? -1) === undefined) {
          return;
        }
        this.onSelectTarget(target.chapterIndex, target.chapterOffsetScalar, target.positionScope, target.directoryTargetProof);
      }).catch((_error: Error): void => {
        if (this.directoryInputCurrent() && generation === this.generation &&
          selection === this.selectionGeneration && viewId === this.view.viewId && bookId === this.bookId)
          this.onInvalidated(isReaderDirectoryViewStale(_error));
      });
  }

  private loadPage(offset: number): void {
    const generation = this.generation;
    const viewId = this.view.viewId;
    const bookId = this.bookId;
    const gateway = this.gateway;
    if (gateway === undefined) return;
    // LazyForEach can ask for data during render. Defer all Core and List
    // mutations until after that render has returned.
    setTimeout((): void => {
      if (!this.mounted || generation !== this.generation || viewId !== this.view.viewId) return;
      const cached = cachedDirectoryPage(this.view, offset);
      const read = cached === undefined ? gateway.page(bookId, viewId, offset,
        (): boolean => this.mounted && generation === this.generation && viewId === this.view.viewId) : Promise.resolve(cached);
      void read
        .then((page: ReaderDirectoryNavigationPage): void => {
          if (!this.mounted || generation !== this.generation || viewId !== this.view.viewId) return;
          if (page.viewId !== viewId || page.visibleTotal !== this.view.visibleTotal) {
            this.dataSource.failed(offset);
            return;
          }
          if (!this.pageMayPublish(offset)) {
            // LazyForEach can request a buffered row well before it comes
            // onscreen. A late completion can only warm the bounded cache.
            cacheReaderDirectoryNavigationPage(this.view, offset, page);
            this.dataSource.failed(offset);
            return;
          }
          if (this.interactionEnabled && !(this.mangaDisplay && this.mangaDragging)) {
            if (this.mangaDisplay) this.admitMangaPages([{ offset, page }]);
            else {
              this.dataSource.admit(offset, page);
              this.rowPresentationRevision += 1;
            }
          }
          else {
            const pending: ReaderDirectoryNavigationPendingPage = { offset, page: cacheReaderDirectoryNavigationPage(this.view, offset, page) };
            this.pendingPages.push(pending);
          }
        }).catch((_error: Error): void => {
          if (!this.mounted || generation !== this.generation || viewId !== this.view.viewId || bookId !== this.bookId) return;
          this.dataSource.failed(offset);
          if (this.interactionEnabled && this.pageMayPublish(offset)) this.onInvalidated(isReaderDirectoryViewStale(_error));
        });
    }, 0);
  }

  private admitMangaPages(pages: ReaderDirectoryNavigationPendingPage[]): void {
    const currentPages = this.currentViewportPages(pages);
    if (currentPages.length === 0) return;
    const index = this.firstVisibleIndex;
    const hadNode = this.dataSource.loadedNode(index) !== undefined;
    if (hadNode) this.captureViewportAnchor();
    const anchor = hadNode ? readerDirectoryViewportAnchor(readerDirectoryScopeKey(this.sourceId, this.bookId)) : undefined;
    for (const item of currentPages) this.dataSource.admit(item.offset, item.page);
    this.rowPresentationRevision += 1;
    if (this.initialPositionPending) {
      this.schedulePosition();
      return;
    }
    if (this.mangaDragging || index < 0 || this.dataSource.loadedNode(index) === undefined ||
      this.dataSource.displayIndex(index) === undefined) return;
    // Only an actual pre-admission node rect contributes a pixel fraction.
    // A placeholder becoming a target restores its canonical index at START.
    const current = anchor?.viewId === this.view.viewId && anchor.visibleIndex === index ? anchor : undefined;
    this.positionPlan = { viewId: this.view.viewId, index, rowFraction: current?.rowFraction ?? 0,
      leadingInsetProgress: current?.leadingInsetProgress, align: ScrollAlign.START };
    this.initialPositionPending = true;
    this.schedulePosition();
  }

  private pageMayPublish(offset: number): boolean {
    if (this.dataSource.inViewport(offset)) return true;
    const plan = this.positionPlan;
    return this.initialPositionPending && plan !== undefined && plan.viewId === this.view.viewId &&
      plan.index >= offset && plan.index < offset + DIRECTORY_PAGE_SIZE;
  }

  private currentViewportPages(pages: ReaderDirectoryNavigationPendingPage[]): ReaderDirectoryNavigationPendingPage[] {
    const visible: ReaderDirectoryNavigationPendingPage[] = [];
    for (const item of pages) {
      if (this.pageMayPublish(item.offset)) visible.push(item);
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
    if (!this.interactionEnabled) { this.captureViewportAnchor(); this.onScrollSettled(); return; }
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
    if (nodeId === this.view.currentAncestorNodeId) return true;
    const current = this.view.currentVisibleIndex;
    return current !== undefined && this.dataSource.loadedNode(current)?.nodeId === nodeId;
  }

  /** Manga disclosure keeps its Image actor for rotation. Both row variants
   * read current bounded data. Text keeps its disclosure identity policy,
   * while viewport identity remains nodeId. */
  private rowKey(item: ReaderDirectoryNavigationItem): string {
    return formatNavigationRowKey(this.mangaDisplay, item);
  }

  private currentPaintNode(node: ReaderDirectoryNavigationNode): ReaderDirectoryNavigationNode {
    // Register dependencies on both a published view and same-view page
    // admission. The Builder argument itself is retained by LazyForEach.
    const revision = this.rowPresentationRevision;
    const viewId = this.view.viewId;
    const current = this.dataSource.loadedItemById(node.nodeId);
    return revision >= 0 && this.dataSource.currentView()?.viewId === viewId ? current?.node ?? node : node;
  }

  private mangaGroupNode(node: ReaderDirectoryNavigationNode): ReaderDirectoryNavigationNode {
    return this.currentPaintNode(node);
  }

  private mangaChapter(item: ReaderDirectoryNavigationItem): LocalReadingTocEntry | undefined {
    const revision = this.rowPresentationRevision;
    const node = item.node === undefined ? undefined : this.dataSource.loadedItemById(item.node.nodeId)?.node;
    return revision >= 0 && this.dataSource.currentView()?.viewId === this.view.viewId &&
      node?.kind === 'target' && node.chapterIndex !== undefined ?
      this.chapterEntry(node.chapterIndex) : undefined;
  }

  private mangaRowAdmitted(item: ReaderDirectoryNavigationItem): boolean {
    const revision = this.rowPresentationRevision;
    if (item.node === undefined) return true; // Genuine loading slots remain visible.
    if (revision < 0 || this.dataSource.currentView()?.viewId !== this.view.viewId) return false;
    const current = this.dataSource.loadedItemById(item.node.nodeId);
    return current?.node !== undefined && !(this.mangaQuickDisplay && !this.mangaSearchActive &&
      this.dataSource.displayIndex(current.index) === undefined);
  }

  private mangaDisplayNode(node: ReaderDirectoryNavigationNode, resident: boolean = false): ReaderDirectoryNavigationNode {
    return resident ? node : this.currentPaintNode(node);
  }

  private mangaTitle(node: ReaderDirectoryNavigationNode): string {
    return resolveMangaDisplayProjection(this.mangaDisplayCache, this.mangaDisplayNode(node)).title;
  }

  private mangaContextTitle(node: ReaderDirectoryNavigationNode): string {
    return resolveMangaContextTitle(this.mangaDisplayNode(node), this.dataSource, (n): string => this.mangaTitle(n));
  }

  private mangaDownloadable(node: ReaderDirectoryNavigationNode, resident: boolean = false): boolean {
    const current = resident ? node : this.currentPaintNode(node);
    const chapter = current.chapterIndex === undefined ? undefined : this.chapterEntry(current.chapterIndex);
    return current.kind === 'target' && this.chapterDownloadEnabled && chapter !== undefined &&
      chapter.navigable !== false && chapter.downloadState !== 'unknown';
  }

  private mangaStatusText(node: ReaderDirectoryNavigationNode): string {
    const current = this.mangaDisplayNode(node);
    const chapter = current.chapterIndex === undefined ? undefined : this.chapterEntry(current.chapterIndex);
    return formatMangaStatusText(resolveMangaDisplayProjection(this.mangaDisplayCache, current),
      chapter, this.mangaDownloadable(current));
  }

  private mangaAccessoryWidth(node: ReaderDirectoryNavigationNode, resident: boolean = false): number {
    const current = resident ? node : this.currentPaintNode(node);
    const chapter = current.chapterIndex === undefined ? undefined : this.chapterEntry(current.chapterIndex);
    return computeMangaAccessoryWidth(this.chapterDownloadEnabled, MANGA_DIRECTORY_VISUAL.downloadGridWidth,
      chapter, this.mangaDownloadable(current, resident), this.mangaFontScale());
  }

  private mangaRowAccessibility(item: ReaderDirectoryNavigationItem, context: boolean): string {
    if (item.node === undefined) return '目录加载中';
    const node = this.mangaDisplayNode(item.node);
    return formatMangaRowAccessibility({
      item: { key: item.key, index: item.index, node },
      context,
      quickDisplay: this.mangaQuickDisplay,
      isCurrent: this.isCurrentMangaNode(item),
      chapter: this.mangaChapter(item),
      downloadable: this.mangaDownloadable(node),
      title: this.mangaTitle(node),
      contextTitle: context || this.mangaQuickDisplay ? this.mangaContextTitle(node) : '',
      statusText: this.mangaStatusText(node),
    });
  }

  private displayLevel(node: ReaderDirectoryNavigationNode): number {
    return Math.max(1, node.depth);
  }

  private mangaGroupSpacing(item: ReaderDirectoryNavigationItem): number {
    if (item.node?.kind !== 'group') return 0;
    const previous = this.dataSource.loadedNode(this.mangaRowIndex(item) - 1);
    return previous?.kind === 'group' ? MANGA_DIRECTORY_VISUAL.gridRunMargin : 0;
  }

  private mangaRowIndex(item: ReaderDirectoryNavigationItem): number {
    const revision = this.rowPresentationRevision;
    if (revision < 0 || this.dataSource.currentView()?.viewId !== this.view.viewId) return -1;
    return item.node === undefined ? item.index : this.dataSource.loadedItemById(item.node.nodeId)?.index ?? -1;
  }

  private mangaRowPaddingLeft(item: ReaderDirectoryNavigationItem): number {
    if (item.node?.kind === 'group') return MANGA_DIRECTORY_VISUAL.groupPaddingX;
    return this.mangaSearchActive || item.node === undefined || this.displayLevel(this.currentPaintNode(item.node)) <= 1 ?
      MANGA_DIRECTORY_VISUAL.namedPaddingX : MANGA_DIRECTORY_VISUAL.childPaddingLeft;
  }

  private positionRowHeight(index: number): number {
    if (!this.mangaDisplay) return this.rowHeight;
    try {
      const displayIndex = this.nativeDisplayIndex(index);
      const rect = displayIndex === undefined ? undefined : this.scroller?.getItemRect(displayIndex);
      if (rect !== undefined && Number.isFinite(rect.height) && rect.height > 0) return rect.height;
    } catch (_error) { /* A row outside the materialized viewport uses its minimum. */ }
    const node = this.dataSource.loadedNode(index);
    const placement = node === undefined ? undefined : this.ensureMangaPlacement({ key: node.nodeId, node, index });
    if (node !== undefined && placement !== undefined && !isMangaGridRowPlacement(placement)) return this.mangaCellHeight() + MANGA_DIRECTORY_VISUAL.gridGap;
    return node?.kind === 'group' ? Math.max(MANGA_DIRECTORY_VISUAL.groupMinHeight,
      44 + MANGA_DIRECTORY_VISUAL.groupPaddingY * 2,
      MANGA_DIRECTORY_VISUAL.groupLineHeight * this.mangaFontScale() + MANGA_DIRECTORY_VISUAL.groupPaddingY * 2) +
      this.mangaGroupSpacing({ node, index, key: node.nodeId }) :
      Math.max(48, 16 + MANGA_DIRECTORY_VISUAL.namedLineHeight * this.mangaFontScale() + MANGA_DIRECTORY_VISUAL.gridBorder);
  }

  private isCurrentMangaNode(item: ReaderDirectoryNavigationItem): boolean {
    const node = item.node === undefined ? undefined : this.currentPaintNode(item.node);
    return node?.kind === 'target' && this.currentChapterIndex >= 0 && node.chapterIndex === this.currentChapterIndex;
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

  private mangaFirstDisplayRow(item: ReaderDirectoryNavigationItem): boolean {
    return this.mangaRowIndex(item) === 0;
  }

  private mangaFirstGridRun(item: ReaderDirectoryNavigationItem): boolean {
    return resolveMangaFirstGridRun(this.ensureMangaPlacement(item));
  }

  private publishScrollOffset(): void {
    if (this.scroller === undefined) return;
    try {
      const offset = this.scroller.currentOffset().yOffset;
      if (!Number.isFinite(offset)) return;
      if (this.mangaDisplay) {
        this.onScrollOffset(offset + (this.nativeHeaderCount() === 1 ? 0 : this.mangaContentStartOffset()));
      } else {
        this.onScrollOffset(offset);
      }
    } catch (_error) { /* An unattached native scroller has no geometry yet. */ }
  }

  private selectMangaRow(item: ReaderDirectoryNavigationItem): void {
    if (!this.interactionEnabled || item.node?.nodeId === undefined || this.dataSource.currentView()?.viewId !== this.view.viewId) return;
    const itemNow = this.dataSource.loadedItemById(item.node.nodeId);
    if (itemNow?.node === undefined || itemNow.node.kind === 'disabled' ||
      this.mangaQuickDisplay && !this.mangaSearchActive && this.dataSource.displayIndex(itemNow.index) === undefined) return;
    if (itemNow.node.kind === 'group') {
      if (!this.mangaSearchActive && !this.mangaQuickDisplay) this.toggleNode(itemNow.node);
    } else this.selectTarget(itemNow.node);
  }

  private toggleMangaRow(item: ReaderDirectoryNavigationItem): void {
    if (!this.interactionEnabled || this.mangaSearchActive || this.mangaQuickDisplay || item.node === undefined || this.dataSource.currentView()?.viewId !== this.view.viewId) return;
    const current = this.dataSource.loadedItemById(item.node.nodeId);
    if (current?.node !== undefined && current.node.hasChildren && current.node.kind !== 'disabled' &&
      !(this.mangaQuickDisplay && !this.mangaSearchActive && this.dataSource.displayIndex(current.index) === undefined)) this.toggleNode(current.node);
  }

  private mangaGridNarrow(): boolean {
    const width = this.mangaViewportWidth > 0 ? this.mangaViewportWidth : this.mangaInitialViewportWidth;
    return this.mangaCatalogNarrow !== undefined ? this.mangaCatalogNarrow : width > 0 && width <= MANGA_DIRECTORY_VISUAL.narrowWidth;
  }

  private ensureMangaPlacement(item: ReaderDirectoryNavigationItem) {
    if (item.node === undefined || this.dataSource.currentView()?.viewId !== this.view.viewId) return undefined;
    this.prepareMangaGridProjection();
    return mangaGridPlacementForNode(this.mangaGrid, item.node.nodeId);
  }

  private mangaCellOrdinal(item: ReaderDirectoryNavigationItem): number {
    const placement = this.ensureMangaPlacement(item);
    const ordinal = this.mangaRowIndex(item);
    return placement === undefined || ordinal < 0 ? 0 : ordinal - placement.startIndex;
  }

  private mangaCellWidth(item: ReaderDirectoryNavigationItem): number {
    const columns = resolveMangaCellColumns(this.ensureMangaPlacement(item));
    return Math.max(1, (this.mangaContentWidth() - (columns - 1) * MANGA_DIRECTORY_VISUAL.gridGap) / columns);
  }

  private mangaCellTop(item: ReaderDirectoryNavigationItem): number {
    return resolveMangaCellTop(this.ensureMangaPlacement(item), this.dataSource, MANGA_DIRECTORY_VISUAL.gridRunMargin);
  }

  private mangaCellBottom(item: ReaderDirectoryNavigationItem): number {
    return resolveMangaCellBottom(this.ensureMangaPlacement(item), this.dataSource, MANGA_DIRECTORY_VISUAL.gridRunMargin, MANGA_DIRECTORY_VISUAL.gridGap);
  }

  private prepareMangaGridProjection(): void {
    updateMangaGridProjection(
      this.mangaGrid,
      this.dataSource.loadedPages(),
      this.view.viewId,
      this.view.visibleTotal,
      this.generation,
      this.rowPresentationRevision,
      this.windowMetricsRevision,
      this.mangaContentWidth(),
      this.mangaFontScale(),
      this.mangaGridNarrow(),
      this.mangaSearchActive,
      this.chapterDownloadEnabled,
      (node: ReaderDirectoryNavigationNode): ReaderDirectoryNavigationNode => this.mangaDisplayNode(node, true),
      (node: ReaderDirectoryNavigationNode): number => this.mangaAccessoryWidth(node, true),
    );
  }

  private mangaGridLayoutOptions(): GridLayoutOptions {
    this.prepareMangaGridProjection();
    const prefix = this.nativeHeaderCount();
    const tail = Math.max(1, this.view.visibleTotal) + prefix;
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

  private isGridCellItem(item: ReaderDirectoryNavigationItem): boolean {
    const placement = this.ensureMangaPlacement(item);
    return placement !== undefined && !isMangaGridRowPlacement(placement);
  }

  @Builder
  private mangaEmptyState() {
    if (this.emptyReadStateVisible) {
      this.emptyBuilder();
    } else {
      ReaderDirectoryMangaEmptyState({
        viewId: this.view.viewId,
        searchActive: this.mangaSearchActive,
        fontScale: this.mangaFontScale(),
        bodyFontWeight: MANGA_DIRECTORY_VISUAL.bodyFontWeight,
        quietEmptyFontSize: MANGA_DIRECTORY_VISUAL.quietEmptyFontSize,
        quietEmptyLineHeight: MANGA_DIRECTORY_VISUAL.quietEmptyLineHeight,
        quietEmptyClearHeight: MANGA_DIRECTORY_VISUAL.quietEmptyClearHeight,
        quietEmptyMinHeight: MANGA_DIRECTORY_VISUAL.quietEmptyMinHeight,
        quietEmptyPaddingY: MANGA_DIRECTORY_VISUAL.quietEmptyPaddingY,
        quietEmptyPaddingX: MANGA_DIRECTORY_VISUAL.quietEmptyPaddingX,
        gridBorder: MANGA_DIRECTORY_VISUAL.gridBorder,
        mutedColor: this.mangaColor('muted'),
        accentColor: this.mangaColor('accent'),
        lineColor: this.mangaColor('line'),
        onClearSearch: (): void => {
          if (this.mounted && this.interactionEnabled && this.mangaSearchActive &&
            this.dataSource.currentView()?.viewId === this.view.viewId) this.onClearSearch();
        },
      });
    }
  }

  private mangaQuickContextTitle(item: ReaderDirectoryNavigationItem): string {
    const revision = this.rowPresentationRevision;
    if (revision < 0 || item.node === undefined || this.dataSource.currentView()?.viewId !== this.view.viewId) return '';
    const node = this.dataSource.loadedItemById(item.node.nodeId)?.node;
    if (node === undefined) return '';
    const context = this.mangaContextTitle(node);
    return context ? `${context} / ${this.mangaTitle(node)}` : this.mangaTitle(node);
  }

  private mangaVisualProps(): ReaderMangaRowVisualProps {
    const v = MANGA_DIRECTORY_VISUAL;
    const night = (this.mangaScheme.length > 0 ? this.mangaScheme : this.appThemeScheme) === 'night';
    return {
      inkColor: this.mangaColor('ink'), mutedColor: this.mangaColor('muted'), accentColor: this.mangaColor('accent'),
      lineColor: this.mangaColor('line'), activeColor: this.mangaColor('active'), softColor: this.mangaColor('soft'),
      pressScheme: this.mangaPressScheme(), nightTheme: night, fontScale: this.mangaFontScale(),
      bodyFontWeight: v.bodyFontWeight, currentFontWeight: v.currentFontWeight, groupFontWeight: v.groupFontWeight,
      namedFontSize: v.namedFontSize, namedLineHeight: v.namedLineHeight, metaFontSize: v.metaFontSize, metaLineHeight: v.metaLineHeight,
      groupFontSize: v.groupFontSize, groupLineHeight: v.groupLineHeight, stateFontSize: v.stateFontSize, stateLineHeight: v.stateLineHeight,
      namedPaddingX: v.namedPaddingX, namedPaddingY: v.namedPaddingY, groupPaddingX: v.groupPaddingX, groupPaddingY: v.groupPaddingY,
      groupMinHeight: v.groupMinHeight, namedMinHeight: v.namedMinHeight, groupGap: v.groupGap, namedGap: v.namedGap,
      contentGap: v.contentGap, groupCountGap: v.groupCountGap, groupIconSize: v.groupIconSize, gridBorder: v.gridBorder,
      gridRadius: v.gridRadius, gridGap: v.gridGap, gridPaddingX: v.gridPaddingX, gridMarkSize: v.gridMarkSize, gridMarkInset: v.gridMarkInset,
      contextPaddingTop: v.contextPaddingTop, contextPaddingBottom: v.contextPaddingBottom,
      downloadGridWidth: v.downloadGridWidth, disabledOpacity: v.disabledOpacity,
    };
  }

  @Builder
  private mangaNumberCell(item: ReaderDirectoryNavigationItem) {
    ReaderDirectoryMangaNumberCell({
      numberText: resolveMangaCellLabelNumber(this.ensureMangaPlacement(item), this.mangaCellOrdinal(item), item.node?.title ?? '…'),
      partText: resolveMangaCellPartText(this.ensureMangaPlacement(item), this.mangaCellOrdinal(item)),
      isParts: isMangaCellParts(this.ensureMangaPlacement(item)),
      showQuickContext: this.mangaQuickDisplay && !this.mangaSearchActive && item.node?.kind === 'group',
      quickContextText: this.mangaQuickContextTitle(item),
      statusText: item.node !== undefined ? this.mangaStatusText(item.node) : '',
      statusAccessibility: this.mangaRowAccessibility(item, true),
      isCurrent: this.isCurrentMangaNode(item),
      cellWidth: this.mangaCellWidth(item),
      cellHeight: this.mangaCellHeight(),
      leftPadding: this.mangaCellOrdinal(item) * MANGA_DIRECTORY_VISUAL.gridGap / resolveMangaCellColumns(this.ensureMangaPlacement(item)),
      topMargin: this.mangaCellTop(item),
      bottomMargin: this.mangaCellBottom(item),
      firstGridRun: this.mangaFirstGridRun(item),
      admitted: this.mangaRowAdmitted(item),
      pressed: this.chapterPressKey === item.key,
      reduceMotion: this.reduceMotion,
      interactionEnabled: this.interactionEnabled,
      showDownload: item.node?.kind === 'target' && item.node.chapterIndex !== undefined && this.chapterDownloadEnabled &&
        this.mangaChapter(item) !== undefined && this.mangaChapter(item)?.navigable !== false &&
        this.mangaChapter(item)?.downloadState !== 'unknown',
      downloadCompleted: this.mangaChapter(item)?.downloadState === 'completed',
      downloadEnabled: item.node !== undefined && this.canDownloadTargetVisual(this.currentPaintNode(item.node)),
      downloadLabel: item.node === undefined ? '' : (this.chapterDownloadActionsEnabled ? `管理${this.mangaTitle(item.node)}下载` :
        this.mangaChapter(item)?.downloadState === 'completed' ? '已下载' : '下载章节'),
      visual: this.mangaVisualProps(),
      onDownload: (): void => { if (item.node !== undefined) this.downloadTarget(this.currentPaintNode(item.node)); },
      onTouchRow: (event: TouchEvent): void => this.observeChapterPress(event, item.key, this.interactionEnabled),
      onSelect: (): void => this.selectMangaRow(item),
    });
  }

  @Builder
  private mangaRow(item: ReaderDirectoryNavigationItem) {
    ReaderDirectoryMangaRowView({
      isPlaceholder: item.node === undefined,
      nodeKind: item.node?.kind ?? 'target',
      nodeTitle: item.node === undefined ? '' : this.mangaTitle(item.node),
      hasChildren: item.node?.hasChildren === true,
      expanded: item.node === undefined ? false : this.mangaGroupNode(item.node).expanded === true,
      readableDescendantCount: item.node === undefined ? -1 : (this.mangaGroupNode(item.node).readableDescendantCount ?? -1),
      statusText: item.node === undefined ? '' : this.mangaStatusText(item.node),
      searchActive: this.mangaSearchActive,
      contextTitle: item.node === undefined ? '' : this.mangaContextTitle(item.node),
      showTargetChildrenFold: item.node?.kind === 'target' && item.node.hasChildren === true && !this.mangaQuickDisplay,
      showGroupChevron: item.node?.kind === 'group' && this.mangaGroupNode(item.node).hasChildren === true && !this.mangaQuickDisplay,
      showDownload: item.node?.kind === 'target' && item.node.chapterIndex !== undefined && this.chapterDownloadEnabled &&
        this.mangaChapter(item) !== undefined && this.mangaChapter(item)?.navigable !== false &&
        this.mangaChapter(item)?.downloadState !== 'unknown',
      downloadCompleted: this.mangaChapter(item)?.downloadState === 'completed',
      downloadLabel: this.chapterDownloadActionsEnabled ? '管理本章下载' :
        this.mangaChapter(item)?.downloadState === 'completed' ? '已下载' : '下载章节',
      downloadVisualEnabled: item.node !== undefined && this.canDownloadTargetVisual(this.currentPaintNode(item.node)),
      downloadTouchEnabled: item.node !== undefined && this.canDownloadTarget(this.currentPaintNode(item.node)),
      downloadPressed: this.chapterPressKey === `manga-dl:${item.key}`,
      foldPressed: this.chapterPressKey === `manga-fold:${item.key}`,
      rowPressed: this.chapterPressKey === item.key,
      isCurrent: item.node?.kind === 'target' && this.isCurrentMangaNode(item),
      admitted: this.mangaRowAdmitted(item),
      firstDisplayRow: this.mangaFirstDisplayRow(item),
      rowPaddingLeft: this.mangaRowPaddingLeft(item),
      groupSpacing: this.mangaGroupSpacing(item),
      accessibilitySummary: this.mangaRowAccessibility(item, false),
      rowEnabled: item.node?.kind !== 'disabled' && !(item.node?.kind === 'group' && this.mangaSearchActive),
      rowPressEnabled: this.interactionEnabled && item.node?.kind !== 'disabled' &&
        (item.node?.kind !== 'group' || !this.mangaSearchActive),
      interactionEnabled: this.interactionEnabled,
      reduceMotion: this.reduceMotion,
      visual: this.mangaVisualProps(),
      onTouchDownload: (event: TouchEvent): void => {
        this.observeChapterPress(event, `manga-dl:${item.key}`,
          item.node !== undefined && this.canDownloadTarget(this.currentPaintNode(item.node)));
      },
      onDownload: (): void => { if (item.node !== undefined) this.downloadTarget(this.currentPaintNode(item.node)); },
      onTouchFold: (event: TouchEvent): void => {
        this.observeChapterPress(event, `manga-fold:${item.key}`, this.interactionEnabled && !this.mangaSearchActive);
      },
      onToggleFold: (): void => this.toggleMangaRow(item),
      onTouchRow: (event: TouchEvent): void => this.observeChapterPress(event, item.key, this.interactionEnabled &&
        item.node?.kind !== 'disabled' && !(item.node?.kind === 'group' && this.mangaSearchActive)),
      onSelect: (): void => this.selectMangaRow(item),
    });
  }

  private textRowAccessibility(node: ReaderDirectoryNavigationNode): string {
    return formatTextRowAccessibility(node, this.view.currentAncestorNodeId);
  }

  private clearChapterPress(): void {
    this.chapterDelayedPress.cancel();
  }

  private observeChapterPress(event: TouchEvent, key: string, enabled: boolean): void {
    this.chapterDelayedPress.observe(event, key, this.mounted && enabled);
  }

  private mangaPressScheme(): string {
    return this.mangaScheme === 'theme-dark' ? 'night' : this.mangaScheme.length > 0 ? this.mangaScheme : this.appThemeScheme;
  }

  private verificationChapterSelectionId(node: ReaderDirectoryNavigationNode, active: boolean): string {
    const chapter = node.chapterIndex;
    return this.verificationChapterActions && node.kind === 'target' && chapter !== undefined && chapter >= 0 && !active &&
      chapter !== this.currentChapterIndex ? `reader-control-directory-chapter:${chapter}` : '';
  }

  @Builder
  private row(item: ReaderDirectoryNavigationItem) {
    if (item.node === undefined) {
      Row() {
        Text('…').fontFamily(TYPE_APP_INHERITED_HINT.fontFamily).fontWeight(TYPE_APP_INHERITED_HINT.fontWeight)
          .fontSize(TYPE_APP_INHERITED_HINT.fontSizeFp).fontColor(readerAppColor('TOK_READ_MUTED', this.appThemeScheme));
      }.width('100%').height(this.rowHeight);
    } else {
      this.textChapterRow(this.currentPaintNode(item.node), this.isCurrentNode(item), this.view.viewId);
    }
  }

  private textRowBorder(active: boolean): BorderOptions {
    if (this.compactSheet) {
      return !active ? { width: { bottom: 0.5 }, color: { bottom: readerAppColor('TOK_LINE', this.appThemeScheme) } } :
        { width: 0 };
    }
    if (this.expandedLayout) {
      return active ? { width: 1, color: readerAppColor('TOK_PRIMARY_BORDER', this.appThemeScheme) } : { width: 0 };
    }
    return { width: { bottom: 0.5 }, color: { bottom: readerAppColor('TOK_LINE', this.appThemeScheme) } };
  }

  private indentGuideIndices(level: number): number[] {
    const stops = Math.min(3, Math.max(0, level - 1));
    const indices: number[] = [];
    for (let i = 0; i < stops; i += 1) indices.push(i);
    return indices;
  }

  private textRowBackground(node: ReaderDirectoryNavigationNode, active: boolean): string | Color {
    if (active) {
      return this.isFrostedInner() ? readerFrostedInnerSurfaceColor('emphasis', this.appThemeScheme) :
        readerAppColor('TOK_READ_ACTIVE_SOFT', this.appThemeScheme);
    }
    if (node.kind === 'group') {
      return this.isFrostedInner() ? readerFrostedInnerSurfaceColor('soft', this.appThemeScheme) :
        readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appThemeScheme);
    }
    return this.expandedLayout ? readerAppColor('TOK_CARD_BG', this.appThemeScheme) : Color.Transparent;
  }

  @Builder
  private textChapterRow(node: ReaderDirectoryNavigationNode, active: boolean, viewId: string) {
    Stack({ alignContent: Alignment.Start }) {
      Row() {
        if (active) {
          Row()
            .width(3)
            .height(this.compactSheet ? Math.round(this.rowHeight * 0.48) : Math.max(24, this.rowHeight - 16))
            .borderRadius(this.compactSheet ? 1.5 : { topRight: 2, bottomRight: 2 })
            .margin({ left: this.compactSheet ? 4 : 0 })
            .backgroundColor(readerAppColor('TOK_READ_PRIMARY', this.appThemeScheme));
        }
        ReaderDirectoryTreeTitle({
          title: node.title, label: this.textRowAccessibility(node),
          focusId: this.verificationChapterSelectionId(node, active), rowHeight: this.rowHeight,
          compactSheet: this.compactSheet, expandedLayout: this.expandedLayout,
          leftPadding: (active ? 6 : 9) + Math.min(3, this.displayLevel(node) - 1) * 12, titleMaxLines: this.titleMaxLines,
          scheme: this.appThemeScheme, active: active, showActiveBadge: active && !this.compactSheet,
          inputEnabled: this.interactionEnabled && node.kind !== 'disabled', dimmed: node.kind === 'disabled',
          displayLevel: this.displayLevel(node),
          isGroup: node.kind === 'group',
          isBranchParent: this.displayLevel(node) === 2 && node.hasChildren,
          collapsedChildCount: node.hasChildren && !node.expanded && (node.readableDescendantCount ?? 0) > 0 ?
            (node.readableDescendantCount ?? 0) : 0,
          viewId: viewId,
          activate: (): void => {
            if (this.view.viewId !== viewId) return;
            const current = this.dataSource.loadedItemById(node.nodeId)?.node;
            if (current === undefined) return;
            if (current.kind === 'group') this.toggleNode(current);
            else this.selectTarget(current);
          },
        });
        if (node.hasChildren) {
          Button({ type: ButtonType.Normal, stateEffect: false }) {
            Image(this.appThemeScheme === 'night' ? $r('app.media.reader_chevron_right_theme_night') : $r('app.media.reader_chevron_right'))
              .width(16).height(16).rotate({ angle: node.expanded ? 90 : 0 })
              .fillColor(readerAppColor('TOK_READ_MUTED', this.appThemeScheme)).accessibilityLevel('no');
          }.width(this.compactSheet ? 34 : 44).height(this.rowHeight).padding(0).borderRadius(0).backgroundColor(Color.Transparent)
            .accessibilityText(`${node.expanded ? '折叠' : '展开'}${node.title}子目录`)
            .responseRegion(readerActionTouchRegion(this.compactSheet ? 34 : 44, '100%'))
            .attributeModifier(new ReaderActionAccessibility(`${node.expanded ? '折叠' : '展开'}${node.title}子目录`,
              true, false, true,
              new ReaderPressFeedback(Color.Transparent, this.appThemeScheme, 0, 0, this.interactionEnabled,
                this.chapterPressKey === `text-fold:${node.nodeId}`, false), 'nativeButton'))
            .onTouch((event: TouchEvent): void => {
              this.observeChapterPress(event, `text-fold:${node.nodeId}`, this.interactionEnabled);
            })
            .onClick((): void => {
              if (this.view.viewId !== viewId) return;
              const current = this.dataSource.loadedItemById(node.nodeId)?.node;
              if (current !== undefined) this.toggleNode(current);
            });
        }
        if (node.kind === 'target' && node.chapterIndex !== undefined) {
          this.textChapterAccessories(node, this.chapterEntry(node.chapterIndex), viewId);
        }
      }.width('100%').height(this.rowHeight).borderRadius(this.expandedLayout ? 12 : this.compactSheet ? 7 : 0)
        .alignItems(VerticalAlign.Center)
        .border(this.textRowBorder(active))
        .backgroundColor(this.textRowBackground(node, active));

      ForEach(this.indentGuideIndices(this.displayLevel(node)), (guideIndex: number): void => {
        Row()
          .width(1)
          .height(this.rowHeight)
          .position({ x: 10 + guideIndex * 12, y: 0 })
          .backgroundColor(readerAppColor('TOK_LINE', this.appThemeScheme))
          .opacity(0.65)
          .hitTestBehavior(HitTestMode.None)
          .accessibilityLevel('no');
      }, (guideIndex: number): string => `${node.nodeId}:guide:${guideIndex}`);
    }.width('100%').height(this.rowHeight);
  }

  private downloadLabel(entry: LocalReadingTocEntry): string {
    if (this.chapterDownloadActionsEnabled) return '管理本章下载';
    return entry.downloadState === 'completed' ? '已下载' : '下载章节';
  }

  private bookmarkLabel(entry: LocalReadingTocEntry): string {
    return (entry.bookmarks?.length ?? 0) > 0 ? '删除本章已有书签' : '添加本章章首书签';
  }

  @Builder
  private textChapterAccessories(node: ReaderDirectoryNavigationNode, entry: LocalReadingTocEntry | undefined, viewId: string) {
    ReaderDirectoryTextChapterAccessories({
      showDownload: entry !== undefined && this.chapterDownloadEnabled && entry.navigable !== false && entry.downloadState !== 'unknown',
      downloadCompleted: entry?.downloadState === 'completed',
      downloadLabel: entry === undefined ? '' : this.downloadLabel(entry),
      downloadVisualEnabled: entry !== undefined && this.canDownloadTargetVisual(node, entry),
      downloadTouchEnabled: entry !== undefined && this.canDownloadTarget(node, entry),
      downloadPressed: this.chapterPressKey === `text-dl:${node.nodeId}`,
      showBookmark: entry !== undefined && entry.bookmarks !== undefined,
      hasBookmark: (entry?.bookmarks?.length ?? 0) > 0,
      bookmarkLabel: entry === undefined ? '' : this.bookmarkLabel(entry),
      bookmarkVisualEnabled: this.bookmarkActionVisual(entry),
      bookmarkTouchEnabled: this.bookmarkActionEnabled(entry),
      bookmarkPressed: this.chapterPressKey === `text-bm:${node.nodeId}`,
      compactSheet: this.compactSheet,
      rowHeight: this.rowHeight,
      appThemeScheme: this.appThemeScheme,
      onTouchDownload: (event: TouchEvent): void => {
        if (entry !== undefined) this.observeChapterPress(event, `text-dl:${node.nodeId}`, this.canDownloadTarget(node, entry));
      },
      onPressDownload: (): void => {
        if (this.view.viewId !== viewId) return;
        const current = this.dataSource.loadedItemById(node.nodeId)?.node;
        if (current !== undefined) this.downloadTarget(current);
      },
      onTouchBookmark: (event: TouchEvent): void => {
        if (entry !== undefined) this.observeChapterPress(event, `text-bm:${node.nodeId}`, this.bookmarkActionEnabled(entry));
      },
      onPressBookmark: (): void => {
        if (this.view.viewId !== viewId) return;
        const currentNode = this.dataSource.loadedItemById(node.nodeId)?.node;
        const current = currentNode?.chapterIndex === undefined ? undefined : this.chapterEntry(currentNode.chapterIndex);
        if (current !== undefined) this.marker(current);
      },
    });
  }

  build() {
    if (this.mangaDisplay) {
      Grid(this.scroller, this.mangaGridLayoutOptions()) {
        if (this.nativeHeaderCount() === 1) {
          GridItem() { this.prefixBuilder(); }.width('100%').height(Math.max(0, this.prefixHeight));
        }
        if (this.view.visibleTotal === 0) {
          GridItem() { this.mangaEmptyState(); }.width('100%');
        }
        LazyForEach(this.dataSource, (item: ReaderDirectoryNavigationItem) => {
          GridItem() {
            if (this.isGridCellItem(item)) this.mangaNumberCell(item);
            else this.mangaRow(item);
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
        .scrollBar(BarState.Auto).scrollBarWidth(MANGA_DIRECTORY_VISUAL.scrollbarWidth).scrollBarColor(this.mangaColor('scrollbar')).edgeEffect(this.edgeEffectMode)
        .enableScrollInteraction(this.interactionEnabled).cachedCount(4)
        .onWillStartDragging((): void => {
          this.clearChapterPress();
          this.mangaDragging = true;
          this.initialPositionPending = false;
          this.positionPlan = undefined;
          this.onUserScrollIntent();
        })
        .onScrollStart((): void => this.clearChapterPress())
        .onScrollIndex((start: number, _end: number): void => {
          this.observeViewport(start, _end);
          if (!this.initialPositionPending) this.captureViewportAnchor();
        })
        .onDidScroll((): void => this.publishScrollOffset())
        .onScrollStop((): void => { this.publishScrollOffset(); this.settleMangaScroll(); })
        .onAreaChange((_oldArea: Area, newArea: Area): void => {
          const width = Number(newArea.width);
          const height = Number(newArea.height);
          if (Number.isFinite(width) && width > 0 && this.mangaViewportWidth !== width) this.mangaViewportWidth = width;
          if (Number.isFinite(height) && height > 0) this.mangaViewportHeight = height;
          if (!this.layoutReady && height > 0) {
            this.layoutReady = true;
            this.onFirstLayout();
            this.positionInitialCurrent();
          }
        });
    } else {
      List({ space: 0, scroller: this.scroller }) {
      if (this.nativeHeaderCount() === 1) {
        ListItem() { this.prefixBuilder(); }.width('100%').constraintSize({ minHeight: Math.max(0, this.prefixHeight) });
      }
      if (this.view.visibleTotal === 0 && (this.nativeHeaderCount() === 1 || this.tailHeight > 0)) {
        ListItem() { this.emptyBuilder(); }.width('100%').constraintSize({ minHeight: 44 });
      }
      LazyForEach(this.dataSource, (item: ReaderDirectoryNavigationItem) => {
        ListItem() {
          if (this.mangaDisplay) this.mangaRow(item);
          else this.row(item);
        }.width('100%').height(this.mangaDisplay ? undefined : this.rowHeight);
      }, (item: ReaderDirectoryNavigationItem): string => this.rowKey(item));
      if (this.tailHeight > 0) {
        ListItem() { this.tailBuilder(); }.width('100%').constraintSize({ minHeight: this.tailHeight });
      }
    }
    .width('100%').height('100%')
    .lanes(this.expandedLayout ? 2 : 1, this.expandedLayout ? 8 : 0)
    .padding({ left: this.listPaddingX, right: this.listPaddingRight >= 0 ? this.listPaddingRight : this.listPaddingX,
      top: this.mangaDisplay ? 0 : this.listPaddingTop >= 0 ? this.listPaddingTop : this.listPaddingY,
      bottom: this.mangaDisplay ? 0 : this.listPaddingBottom >= 0 ? this.listPaddingBottom : this.listPaddingY })
    .contentStartOffset(this.mangaDisplay ? (this.listPaddingTop >= 0 ? this.listPaddingTop : this.listPaddingY) :
      readerScrollStartOffset(this.scrollLayout))
    .contentEndOffset(this.mangaDisplay ? this.mangaCatalogDisplay ? 18 :
      (this.listPaddingBottom >= 0 ? this.listPaddingBottom : this.listPaddingY) +
      (this.mangaQuickDisplay ? MANGA_DIRECTORY_VISUAL.quickScrollBottom : 0) :
      readerScrollEndOffset(this.scrollLayout))
    .scrollBar(this.mangaDisplay ? BarState.Auto : BarState.Off)
    .scrollBarWidth(this.mangaDisplay ? MANGA_DIRECTORY_VISUAL.scrollbarWidth : undefined)
    .scrollBarColor(this.mangaDisplay ? this.mangaColor('scrollbar') : undefined).edgeEffect(this.edgeEffectMode)
    .enableScrollInteraction(this.interactionEnabled)
    .cachedCount(4)
    .onWillStartDragging((): void => {
      this.clearChapterPress();
      if (this.prefixEverMounted && !this.mounted) return;
      this.prefixLayoutGeneration += 1;
      this.prefixChangePending = false;
      this.prefixRevealActive = false;
      this.initialPositionPending = false;
      this.positionPlan = undefined;
      this.onUserScrollIntent();
    })
    .onScrollStart((): void => this.clearChapterPress())
    .onScrollIndex((start: number, _end: number, _center: number): void => {
      if (this.prefixEverMounted && !this.mounted) return;
      this.observeViewport(start, _end);
      if (!this.initialPositionPending) this.captureViewportAnchor();
    })
    .onDidScroll((): void => this.publishScrollOffset())
    .onScrollStop((): void => { if (this.prefixEverMounted && !this.mounted) return; this.publishScrollOffset(); this.captureViewportAnchor(); this.onScrollSettled(); })
    .onAreaChange((_oldArea: Area, newArea: Area): void => {
      if (this.prefixEverMounted && !this.mounted) return;
      if (Number(newArea.height) > 0 && (!this.layoutReady || this.nativeHeaderCount() === 1)) {
        this.layoutReady = true;
        this.onFirstLayout();
        this.positionInitialCurrent();
      }
      });
    }
  }
}
