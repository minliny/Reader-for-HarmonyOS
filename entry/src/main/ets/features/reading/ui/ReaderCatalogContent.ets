import { readerMotionAnimateParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { readerPressOpacity, readerPressScale, readerAnimatePress, ReaderDelayedRowPress, readerPressAnimation, readerPressTarget, ReaderPressTarget }
  from '../../../ui/foundation/ReaderPressMotion';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { RemoteReadingPositionScope } from '../../../common/reading/RemoteReadingPositionMigration';
import type { ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import type { ReaderCustomSurfacePaint, ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import { ReaderDirectoryDataPublication, sameReaderDirectoryData } from '../../../common/reading/ReaderDirectoryDataSnapshot';
import type { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import { scheduleReaderPostLayoutScrollAnchor } from '../../../ui/layout/ReaderPostLayoutFrame';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { ReaderRaisedShape, resolveReaderCapsuleRadius, resolveReaderRaisedShape } from '../../../ui/layout/ReaderRaisedShape';
import { readReaderScrollerOffsetY } from '../../../ui/layout/ReaderPageScrollHost';
import { resolveReaderStandardScrollAnchor,
  type ReaderScrollInsetAnchorRequest } from '../../../ui/layout/ReaderScrollLayout';
import { ReaderActionAccessibility, readerActionTouchRegion, readerUnionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { readerScaledBarHeight } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { ReaderDirectoryList } from '../../../ui/patterns/ReaderDirectoryList';
import { MangaDirectoryEntryRow } from '../../../ui/patterns/MangaDirectoryEntryRow';
import { mangaDirectoryContextEntries } from '../../../ui/patterns/MangaDirectoryState';
import { mangaDirectoryEntryRows, type MangaDirectoryLayoutRow } from '../../../ui/patterns/MangaDirectoryLayout';
import { mangaDirectoryPresentation, mangaDirectoryVisibleEntries, type MangaDirectoryRowPresentation } from '../../../common/MangaDirectoryPresentation';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import {
  readerDirectoryScopeKey,
  readerDirectorySignalScrollCommand,
  readerDirectorySignalScrollIntent,
  type ReaderDirectoryNavigationPortFactory,
  type ReaderDirectorySurfaceScope,
} from '../application/ReaderDirectoryNavigation';
import {
  projectReaderDirectoryEntries,
  readerDirectoryEntryRanks,
  readerDirectorySheetToolbarBudget,
  readerDirectoryToolbarBudget,
  resolveReaderDirectoryLocateOrdinal,
} from '../presentation/ReaderDirectoryProjection';
import {
  readerBookmarkEmptyCopy,
  projectReaderBookmarkRows,
  readerBookmarkLoadState,
  resolveReaderBookmarkEntryPresentation,
  type ReaderBookIdentity,
  type ReaderBookmarkEntryPresentation,
  type ReaderBookmarkRowModel,
  type ReaderDirectoryChapterStartBookmarkRequest,
  type ReaderPageBookmarkStateKind,
} from '../presentation/ReaderBookmarkProjection';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { TOK_BORDER_W, TOK_RADIUS_PILL } from '../../../ui/foundation/ReaderTokens';
import { READER_FONT_NOTO_SANS_SC_UI_MEDIUM, READER_FONT_NOTO_SANS_SC_UI_REGULAR } from '../../../ui/foundation/ReaderFontFamilies';
import { readerFontFamilyReady } from '../../../ui/foundation/ReaderFonts';
import { ReaderPanelFrame } from '../../../ui/surfaces/ReaderPanelFrame';
import { readerFrostedSurfaceElevation, readerSurfaceElevation } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { defaultNavigationPreferences, readerCustomSurfacePaint } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { ReaderDirectoryNavigationSurface } from './ReaderDirectoryNavigationSurface';
import { ReaderSearchField } from '../../../ui/controls/ReaderSearchField';
import { LengthMetrics } from '@kit.ArkUI';
import { ReaderDirectoryChapterRow } from './ReaderDirectoryChapterRow';
import { readerControlNearestBookmarkRow, type ReaderControlBookmarkPosition } from './ReaderControlListPositioning';

type CatalogSlot = 'tools' | 'notice' | 'dock';

interface CatalogSlotHeight {
  key: string;
  height: number;
}

@Extend(Button)
function readerCatalogMotion(pressed: boolean, reduceMotion: boolean) {
  .scale(readerPressScale(pressed, reduceMotion))
  .opacity(readerPressOpacity(pressed, reduceMotion))
  .animation(readerPressAnimation(reduceMotion))
}

@Component
export struct ReaderCatalogContent {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @State private pressTarget: ReaderPressTarget | undefined = undefined;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences')
  private navigationPreferences: ReaderNavigationPreferences = defaultNavigationPreferences();
  @Prop @Watch('onRowsChanged') entries: LocalReadingTocEntry[] = [];
  ownerPublication: ReaderDirectoryDataPublication | undefined = undefined;
  @Prop @Watch('onRowsChanged') ownerRevision: number = 0;
  @Prop @Watch('reset') opening: string = '';
  @Prop @Watch('changeTab') tab: string = 'directory';
  @Prop @Watch('onRowsChanged') bookmarkIdentity: ReaderBookIdentity | undefined = undefined;
  @Prop @Watch('onRowsChanged') catalogComplete: boolean = true;
  @Prop catalogBusy: boolean = false;
  @Prop catalogMessage: string = '';
  @Prop catalogChapterCount: number = 0;
  @Prop catalogCurrentPosition: number = -1;
  @Prop catalogReadableChapterCount: number = 0;
  @Prop catalogReadablePosition: number = -1;
  @Prop bookmarkLoadFailed: boolean = false;
  @Prop bookmarkLoadMessage: string = '';
  @Prop mangaSearch: boolean = false;
  @Prop manga: boolean = false;
  @Prop compact: boolean = false;
  @Prop compactViewportHeight: number = 0;
  @State private toolsHeight: CatalogSlotHeight = { key: '', height: 0 };
  @State private noticeHeight: CatalogSlotHeight = { key: '', height: 0 };
  @State private dockHeight: CatalogSlotHeight = { key: '', height: 0 };
  @State private dockShape: ReaderRaisedShape | undefined = undefined;
  @State private layoutEpoch: number = 0;
  @Prop showLocate: boolean = true;
  @Prop integratedDock: boolean = false;
  @Prop showTools: boolean = true;
  @Prop sourceId: string = '';
  @Prop bookId: string = '';
  @Prop prepareLocalTxt: boolean = false;
  @Prop navigationRevision: number = 0;
  @Prop chapterSelectionPending: boolean = false;
  @Prop pendingChapterIndex: number = -1;
  @Prop @Watch('onRowsChanged') currentChapterIndex: number = -1;
  @Prop currentChapterOffsetScalar: number = 0;
  @Prop rowHeight: number = 44;
  @Prop @Watch('resize') availableWidth: number = 0;
  @Prop @Watch('onInteractionEnabledChanged') interactionEnabled: boolean = true;
  @Prop downloadEnabled: boolean = false;
  @Prop bookmarkWriteEnabled: boolean = false;
  @Prop bookmarkCreationEnabled: boolean = false;
  @Prop currentPageBookmarkEnabled: boolean = true;
  @Prop currentPageBookmarkState: ReaderPageBookmarkStateKind = 'empty';
  @Prop currentPageBookmarkCount: number = 0;
  @Prop verificationActions: boolean = false;
  navigationPortFactory?: ReaderDirectoryNavigationPortFactory;
  editingHost?: ReaderEditingVisibility;
  @Prop @Watch('dismissSearchEditor') editorDismissRevision: number = 0;
  inputCurrent?: () => boolean;
  editorCurrent?: () => boolean;
  onEditorChanged: (focused: boolean) => void = (_focused: boolean): void => {};
  onOpenCacheManagement?: () => void;
  onRequireCatalog: () => void = (): void => {};
  onReturnDirectory: () => void = (): void => {};
  onRetryBookmarks: () => void = (): void => {};
  onSelectChapter: (index: number) => void = (_index: number): void => {};
  onSelectTarget: (index: number, offset: number, scope?: RemoteReadingPositionScope, proof?: ReaderDirectoryTargetProof) => void = (): void => {};
  onSelectBookmark?: (id: string, index: number, offset: number, scope?: RemoteReadingPositionScope) => void;
  onDownloadChapter: (index: number) => void = (_index: number): void => {};
  onDeleteBookmarks: (times: number[]) => void = (_times: number[]): void => {};
  onCreateBookmark: (request: ReaderDirectoryChapterStartBookmarkRequest) => void = (_request: ReaderDirectoryChapterStartBookmarkRequest): void => {};
  onCreateCurrentPageBookmark?: () => void;
  onToggleCurrentPageBookmark?: () => void;
  onScrollOffset: (offset: number) => void = (_offset: number): void => {};
  @Prop @Watch('onScrollAnchorChanged') scrollAnchorRequest: ReaderScrollInsetAnchorRequest | undefined = undefined;
  @State private query: string = '';
  @State private ascending: boolean = true;
  @State private locateRevision: number = 0;
  @State private directoryEntriesRevision: number = 0;
  @State private visible: LocalReadingTocEntry[] = [];
  @State private bookmarkCount: number = 0;
  @State private collapsedBranches: number[] = [];
  @State private bookmarkLoading: boolean = false;
  @State private navigationActive: boolean = false;
  @State private searchDismissRevision: number = 0;
  private readonly chapters = new Scroller();
  private readonly bookmarks = new Scroller();
  private readonly localPublication = new ReaderDirectoryDataPublication();
  private readonly bookmarkRows = new ReaderArrayDataSource<ReaderBookmarkRowModel>();
  private active: boolean = false;
  private layoutReady: boolean = false;
  private positioned: boolean = false;
  private deferredEdge: Edge | undefined = undefined;
  private mangaFacts: Map<number, MangaDirectoryRowPresentation> = new Map();
  private mangaRows: Map<number, MangaDirectoryLayoutRow> = new Map();
  private flatIndices: Map<number, number> = new Map();
  private bookmarksById: Map<string, ReaderBookmarkRowModel> = new Map();
  private bookmarkTarget: number = -1;
  private visibleIdentity: string = '';
  private rowRevision: number = 0;
  private pendingRowsRefresh: boolean = false;
  private pointerMoved: boolean = false;
  private pendingAnchorGeneration: number = 0;
  private pendingAnchorTargetY: number | undefined = undefined;

  aboutToAppear(): void { this.active = true; this.reset(); }
  aboutToDisappear(): void {
    this.pressTarget = undefined;
    this.active = false;
    this.pendingRowsRefresh = false;
    this.pendingAnchorGeneration += 1;
    this.pendingAnchorTargetY = undefined;
    this.deferredEdge = undefined;
    this.dockShape = undefined;
    this.rowRevision += 1;
    this.editingHost?.dismiss();
  }

  private reset(): void {
    this.query = '';
    this.ascending = true;
    this.collapsedBranches = [];
    this.changeTab();
  }

  private onScrollAnchorChanged(): void {
    const request = this.scrollAnchorRequest;
    if (!this.active || request === undefined || request.token <= 0) return;
    const scroller = this.tab === 'bookmarks' ? this.bookmarks : this.chapters;
    const currentY = this.pendingAnchorTargetY !== undefined ? this.pendingAnchorTargetY : readReaderScrollerOffsetY(scroller);
    const decision = resolveReaderStandardScrollAnchor({
      previousStartInset: request.previousStartInset,
      nextStartInset: request.nextStartInset,
      previousImmersiveTitleHeight: 0,
      nextImmersiveTitleHeight: 0,
      currentOffsetY: currentY,
      chromeChanged: true,
    });
    if (!decision.compensate) return;
    const generation = ++this.pendingAnchorGeneration;
    this.pendingAnchorTargetY = decision.targetOffsetY;
    scheduleReaderPostLayoutScrollAnchor(
      (): UIContext => this.getUIContext(),
      scroller,
      decision.targetOffsetY,
      (): boolean => this.active && generation === this.pendingAnchorGeneration,
      (appliedY: number): void => {
        this.pendingAnchorTargetY = undefined;
        this.onScrollOffset(appliedY);
      },
    );
  }

  private resize(): void {
    this.layoutEpoch++;
    this.onRowsChanged();
  }

  private dismissSearchEditor(): void {
    this.searchDismissRevision += 1;
    this.editingHost?.dismiss();
  }

  private changeTab(): void {
    this.pendingAnchorGeneration += 1;
    this.pendingAnchorTargetY = undefined;
    this.dismissSearchEditor();
    this.layoutEpoch++;
    this.pressTarget = undefined;
    this.layoutReady = false;
    this.positioned = false;
    this.pointerMoved = false;
    this.deferredEdge = undefined;
    this.navigationActive = false;
    this.onScrollOffset(0);
    this.updateRows(this.query, this.ascending, false, true);
  }

  private onRowsChanged(): void { this.updateRows(); }

  private onInteractionEnabledChanged(): void {
    if (!this.interactionEnabled) {
      this.pressTarget = undefined;
      this.deferredEdge = undefined;
      return;
    }
    if (this.active && this.pendingRowsRefresh) {
      this.pendingRowsRefresh = false;
      this.updateRows();
    }
  }

  private publication(): ReaderDirectoryDataPublication { return this.ownerPublication ?? this.localPublication; }

  private current(): boolean { return this.active && this.interactionEnabled && (this.inputCurrent?.() ?? true); }
  private editorAllowed(): boolean { return this.active && (this.editorCurrent?.() ?? this.current()); }
  private focusId(): string { return 'reader-directory-filter:' + this.opening; }

  private applyProjectedRows(query: string, ascending: boolean, scrollTop: boolean,
    revision: number, identity: string, tab: string): void {
    if (!this.active || revision !== this.rowRevision || tab !== this.tab || identity !== this.opening) return;
    this.visibleIdentity = identity;
    const publication = this.publication();
    const dataRevision = this.ownerPublication === undefined ? publication.publish(this.entries) : this.ownerRevision;
    this.directoryEntriesRevision = dataRevision;
    const entries = publication.entriesAt(dataRevision);
    if (tab !== 'bookmarks') this.projectChapters(entries, query, ascending);
    else {
      const marks = projectReaderBookmarkRows(entries, query, this.bookmarkIdentity);
      const ordinals = readerDirectoryEntryRanks(entries);
      this.bookmarkTarget = readerControlNearestBookmarkRow(marks.map((mark: ReaderBookmarkRowModel): ReaderControlBookmarkPosition => ({
        chapterOrdinal: ordinals.get(mark.chapterIndex) ?? -1, chapterOffset: mark.chapterOffset,
      })), ordinals.get(this.currentChapterIndex) ?? -1) ?? -1;
      this.bookmarksById.clear();
      for (const mark of marks) this.bookmarksById.set(mark.bookmarkId, mark);
      this.bookmarkRows.syncRows(marks, (row: ReaderBookmarkRowModel): string => row.bookmarkId,
        (prev: ReaderBookmarkRowModel, next: ReaderBookmarkRowModel): boolean =>
          prev.chapterTitle !== next.chapterTitle || prev.excerpt !== next.excerpt ||
          prev.positionLabel !== next.positionLabel || prev.timeLabel !== next.timeLabel ||
          prev.identityStatus !== next.identityStatus || prev.positionStatus !== next.positionStatus ||
          prev.chapterIndex !== next.chapterIndex || prev.chapterOffset !== next.chapterOffset ||
          JSON.stringify(prev.positionScope) !== JSON.stringify(next.positionScope));
      this.bookmarkCount = marks.length;
      this.bookmarkLoading = readerBookmarkLoadState(entries) === 'loading';
    }
    if (scrollTop && this.layoutReady) {
      this.deferredEdge = undefined;
      try {
        (tab === 'bookmarks' ? this.bookmarks : this.chapters).scrollEdge(Edge.Top);
      } catch (_error) {
        // Scroller may be detached during tab transition.
      }
    } else if (!this.flushDeferredEdge()) {
      this.placeFlatList();
    }
  }

  private updateRows(query: string = this.query, ascending: boolean = this.ascending,
    scrollTop: boolean = false, synchronous: boolean = false): void {
    if (!this.active) return;
    if (this.compact && !this.interactionEnabled && this.visibleIdentity === this.opening && !synchronous) {
      this.pendingRowsRefresh = true;
      return;
    }
    this.pendingRowsRefresh = false;
    const revision = ++this.rowRevision;
    const identity = this.opening;
    const tab = this.tab;
    if (synchronous) {
      this.applyProjectedRows(query, ascending, scrollTop, revision, identity, tab);
      return;
    }
    // The native list invokes @Watch during its render pass. Publish on the next turn.
    setTimeout((): void => {
      this.applyProjectedRows(query, ascending, scrollTop, revision, identity, tab);
    }, 0);
  }

  private projectChapters(entries: LocalReadingTocEntry[], query: string, ascending: boolean): void {
    if (this.manga) this.mangaFacts = mangaDirectoryPresentation(entries);
    const projected = projectReaderDirectoryEntries(this.manga ? mangaDirectoryContextEntries(entries, this.mangaFacts) : entries,
      query, ascending, this.manga || this.mangaSearch);
    if (this.manga) {
      const chapters = query.trim().length > 0 ? projected : mangaDirectoryVisibleEntries(projected, this.mangaFacts, this.collapsedBranches);
      const rows = mangaDirectoryEntryRows(chapters, this.mangaFacts, this.availableWidth > 0 && this.availableWidth < 360, 1, this.availableWidth, 0, query);
      this.mangaRows = new Map<number, MangaDirectoryLayoutRow>();
      this.flatIndices.clear();
      const first: LocalReadingTocEntry[] = [];
      for (const row of rows) {
        const entry = row.entries[0];
        if (entry === undefined) continue;
        for (const child of row.entries) this.flatIndices.set(child.index, first.length);
        this.mangaRows.set(entry.index, row);
        first.push(entry);
      }
      this.visible = first;
    } else this.visible = projected;
  }

  private submit(query: string, fromEditor: boolean = false): void {
    if (!(fromEditor ? this.editorAllowed() : this.current())) return;
    this.deferredEdge = undefined;
    this.query = query;
    if (this.tab === 'directory' && !this.catalogComplete && !this.navigationActive) this.onRequireCatalog();
    this.updateRows(query, this.ascending, true);
  }

  private sort(): void {
    if (!this.current()) return;
    this.deferredEdge = undefined;
    const ascending = !this.ascending;
    this.ascending = ascending;
    if (!this.catalogComplete && !this.navigationActive) this.onRequireCatalog();
    this.updateRows(this.query, ascending, true);
  }

  private locate(): void {
    if (!this.current() || this.currentChapterIndex < 0) return;
    this.deferredEdge = undefined;
    this.query = '';
    this.pointerMoved = false;
    this.positioned = false;
    this.locateRevision += 1;
    this.updateRows('');
  }

  private resolveWindowId(): string {
    try {
      const id = this.getUIContext().getWindowId();
      return Number.isFinite(id) ? String(id) : '';
    } catch (_error) {
      return '';
    }
  }

  private directoryScrollScope(): ReaderDirectorySurfaceScope {
    const runtime = this.navigationPortFactory === undefined
      ? ReaderRuntimeOwner.current()
      : ReaderRuntimeOwner.directoryStateOwner();
    return { runtime, surfaceId: this.opening, windowId: this.resolveWindowId() };
  }

  private executeScrollEdge(edge: Edge): void {
    const scope = readerDirectoryScopeKey(this.sourceId, this.bookId);
    const surfaceScope = this.directoryScrollScope();
    readerDirectorySignalScrollIntent(scope, surfaceScope);
    try {
      this.chapters.scrollEdge(edge);
    } catch (_error) {
      // List scroller can detach during rapid tab/sheet transitions.
    }
    readerDirectorySignalScrollCommand(scope, surfaceScope);
  }

  private flushDeferredEdge(): boolean {
    if (!this.active || this.tab !== 'directory' || !this.layoutReady || this.deferredEdge === undefined ||
      (!this.catalogComplete && !this.navigationActive)) {
      return false;
    }
    const edge = this.deferredEdge;
    this.deferredEdge = undefined;
    this.pointerMoved = true;
    this.executeScrollEdge(edge);
    return true;
  }

  private onChapterFirstLayout(): void {
    this.layoutReady = true;
    if (!this.flushDeferredEdge()) this.placeFlatList();
  }

  private scrollEdge(edge: Edge): void {
    if (!this.current()) return;
    this.pointerMoved = true;
    if ((!this.catalogComplete && !this.navigationActive) || !this.layoutReady) {
      this.deferredEdge = edge;
      if (!this.catalogComplete && !this.navigationActive) this.onRequireCatalog();
      return;
    }
    this.deferredEdge = undefined;
    this.executeScrollEdge(edge);
  }

  private placeFlatList(): void {
    if (!this.active || !this.layoutReady || this.pointerMoved || this.positioned || this.navigationActive ||
      this.deferredEdge !== undefined || this.currentChapterIndex < 0 || this.manga && this.locateRevision === 0) return;
    const index = this.tab === 'bookmarks' ? this.bookmarkTarget : this.manga ?
      this.flatIndices.get(this.currentChapterIndex) ?? -1 :
      this.visible.findIndex((entry: LocalReadingTocEntry): boolean => entry.index === this.currentChapterIndex);
    if (index < 0) return;
    try {
      (this.tab === 'bookmarks' ? this.bookmarks : this.chapters).scrollToIndex(index, false, ScrollAlign.CENTER);
      this.positioned = true;
    } catch (_) { /* Wait for the list's first native layout. */ }
  }

  private chapterCurrent(entry: LocalReadingTocEntry): boolean {
    const current = this.publication().entryAt(this.directoryEntriesRevision, entry.index);
    return this.current() && this.tab === 'directory' && this.visibleIdentity === this.opening && current !== undefined &&
      (this.manga ? current.index === entry.index && current.title === entry.title &&
        current.navigable === entry.navigable && current.downloadState === entry.downloadState :
        sameReaderDirectoryData([entry], [current]));
  }

  private mangaRow(entry: LocalReadingTocEntry): MangaDirectoryLayoutRow {
    return this.mangaRows.get(entry.index) ?? { kind: 'row', columns: 1, startIndex: 0, entries: [entry], labels: [] };
  }

  @Builder
  private chapterRow(entry: LocalReadingTocEntry) {
    if (this.manga) {
      MangaDirectoryEntryRow({ row: this.mangaRow(entry), presentation: this.mangaFacts, scheme: this.scheme,
        currentChapterIndex: this.currentChapterIndex, collapsedBranches: this.collapsedBranches,
        query: this.query, showContext: this.query.length > 0, interactionEnabled: this.interactionEnabled,
        chapterDownloadEnabled: this.downloadEnabled,
        onSelectEntry: (chapter: LocalReadingTocEntry): void => {
          if (this.chapterCurrent(chapter) && chapter.navigable !== false) this.onSelectChapter(chapter.index);
        },
        onToggleBranch: (chapter: LocalReadingTocEntry): void => {
          if (!this.chapterCurrent(chapter)) return;
          this.collapsedBranches = this.collapsedBranches.includes(chapter.index) ?
            this.collapsedBranches.filter((index: number): boolean => index !== chapter.index) : [...this.collapsedBranches, chapter.index];
          this.updateRows();
        }, onDownloadEntry: (chapter: LocalReadingTocEntry): void => {
          if (this.chapterCurrent(chapter)) this.onDownloadChapter(chapter.index);
        },
      });
    } else {
      ReaderDirectoryChapterRow({ entry, rowHeight: this.chapterRowHeight(), currentChapterIndex: this.currentChapterIndex,
        chapterIdentity: this.opening + ':' + entry.index,
        resolving: this.pendingChapterIndex === entry.index,
        variant: this.compact ? 'control' : 'standalone', compactSheet: this.compact,
        chapterDownloadEnabled: this.downloadEnabled, bookmarkActionsEnabled: this.bookmarkWriteEnabled,
        chapterStartBookmarkCreationEnabled: this.bookmarkCreationEnabled,
        selectionFocusId: this.verificationActions && entry.index !== this.currentChapterIndex ? `reader-control-directory-chapter:${entry.index}` : '',
        canActOnEntry: (candidate: LocalReadingTocEntry): boolean => this.chapterCurrent(candidate),
        onSelectChapter: this.onSelectChapter, onDownloadChapter: this.onDownloadChapter,
        onDeleteBookmarks: this.onDeleteBookmarks, onCreateChapterStartBookmark: this.onCreateBookmark });
    }
  }

  @Builder
  private emptyChapters() {
    ReaderPageState({ loading: this.catalogBusy, variant: 'inline', padded: false,
      message: this.catalogMessage || (this.query.length > 0 ? '没有匹配的章节' : '暂无章节信息'),
      actionLabel: this.query.length > 0 ? '清除搜索' : this.catalogBusy ? '' : '重试',
      onAction: (): void => {
        if (!this.current()) return;
        if (this.query.length > 0) this.submit(''); else this.onRequireCatalog();
      } });
  }

  // The flat list, navigation tree and row paint must use the same scroll stride.
  private chapterRowHeight(): number {
    return this.manga ? this.rowHeight : readerScaledBarHeight(this.rowHeight, 20, this.systemFontScale, 5);
  }

  @Builder
  private flatChapters() {
    ReaderDirectoryList({ entries: this.visible, scroller: this.chapters, rowHeight: this.chapterRowHeight(),
      // The empty state is a single natural-height ListItem, even for text chapters.
      naturalRowHeight: this.manga || this.visible.length === 0, edgeEffectMode: EdgeEffect.Spring,
      onFirstLayout: (): void => this.onChapterFirstLayout(),
      onScrollOffset: (offset: number): void => this.onScrollOffset(offset),
      onUserScrollIntent: (): void => {
        this.pendingAnchorGeneration += 1;
        this.pendingAnchorTargetY = undefined;
        this.pointerMoved = true;
        this.pressTarget = undefined;
      },
      rowBuilder: (item: RepeatItem<LocalReadingTocEntry>): void => this.chapterRow(item.item),
      emptyBuilder: (): void => this.emptyChapters() }).width('100%').height('100%');
  }

  @Builder
  private chapterList() {
    if (this.bookId.length > 0) {
      ReaderDirectoryNavigationSurface({ sourceId: this.sourceId, bookId: this.bookId, openRevision: this.opening,
        query: this.query, ascending: this.ascending, currentChapterIndex: this.currentChapterIndex,
        currentChapterOffsetScalar: this.currentChapterOffsetScalar,
        pendingChapterIndex: this.pendingChapterIndex,
        locateCurrentRevision: this.locateRevision, refreshRevision: this.navigationRevision,
        prepareLocalTxt: this.prepareLocalTxt, navigationPortFactory: this.navigationPortFactory,
        interactionEnabled: this.interactionEnabled, inputCurrent: (): boolean => this.current(),
        scroller: this.chapters, rowHeight: this.chapterRowHeight(), compactSheet: this.compact, listPaddingX: 0,
        mangaDisplay: this.manga, mangaFullCatalog: this.manga && !this.compact, mangaCatalogDisplay: this.manga,
        directoryPublication: this.publication(), directoryEntriesRevision: this.directoryEntriesRevision,
        chapterInputCurrent: (entry: LocalReadingTocEntry): boolean => this.chapterCurrent(entry),
        verificationChapterActions: this.verificationActions,
        chapterDownloadEnabled: this.downloadEnabled, chapterDownloadActionsEnabled: this.manga && this.downloadEnabled,
        chapterStartBookmarkCreationEnabled: this.bookmarkCreationEnabled, bookmarkActionsEnabled: this.bookmarkWriteEnabled,
        onDownloadChapter: this.onDownloadChapter, onDeleteBookmarks: this.onDeleteBookmarks,
        onCreateChapterStartBookmark: this.onCreateBookmark, onSelectTarget: this.onSelectTarget,
        onFirstLayout: (): void => this.onChapterFirstLayout(),
        onTreeStateChange: (active: boolean): void => {
          if (this.navigationActive !== active) {
            this.layoutReady = false;
            this.navigationActive = active;
          }
          if (active) this.flushDeferredEdge();
        },
        onScrollOffset: (offset: number): void => this.onScrollOffset(offset),
        onUserScrollIntent: (): void => {
          this.pendingAnchorGeneration += 1;
          this.pendingAnchorTargetY = undefined;
          this.pointerMoved = true;
          this.pressTarget = undefined;
        },
        onClearSearch: (): void => this.submit(''), fallbackBuilder: (): void => this.flatChapters(),
      }).width('100%').height('100%');
    } else {
      this.flatChapters();
    }
  }

  @Builder
  private bookmarkList() {
    if (this.bookmarkCount === 0 || this.bookmarkLoadFailed) {
      Scroll() {
        ReaderPageState({ variant: 'readingBookmark', padded: false, loading: this.bookmarkLoading && !this.bookmarkLoadFailed,
          title: this.bookmarkLoadFailed ? '书签载入失败' : readerBookmarkEmptyCopy(this.query.length > 0).title,
          message: this.bookmarkLoadFailed ? this.bookmarkLoadMessage : readerBookmarkEmptyCopy(this.query.length > 0).message,
          actionLabel: this.bookmarkLoadFailed ? '重试' : readerBookmarkEmptyCopy(this.query.length > 0).action,
          onAction: (): void => {
            if (!this.current() || this.tab !== 'bookmarks') return;
            if (this.bookmarkLoadFailed) this.onRetryBookmarks();
            else if (this.query.length > 0) this.submit('');
            else this.onReturnDirectory();
          } }).padding({ top: 30, bottom: 30 });
      }.width('100%').height('100%').align(Alignment.TopStart).scrollBar(BarState.Off)
        .onScrollStart((): void => { this.pressTarget = undefined; })
        .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST });
    } else {
      List({ space: 4, scroller: this.bookmarks }) {
        LazyForEach(this.bookmarkRows, (row: ReaderBookmarkRowModel): void => {
          ListItem() {
            ReaderBookmarkRow({ row, actionEnabled: this.current(),
              onSelectBookmark: (id: string, index: number, offset: number, scope?: RemoteReadingPositionScope): void => {
                const current = this.bookmarksById.get(id);
                if (!this.current() || this.tab !== 'bookmarks' || this.visibleIdentity !== this.opening || current === undefined ||
                  current.chapterIndex !== index || current.chapterOffset !== offset ||
                  JSON.stringify(current.positionScope) !== JSON.stringify(scope)) return;
                if (this.onSelectBookmark !== undefined) this.onSelectBookmark(id, index, offset, scope);
                else this.onSelectChapter(index);
              },
            });
          }
        }, (row: ReaderBookmarkRowModel): string => this.bookmarkRows.renderKey(row));
      }.width('100%').height('100%').scrollBar(BarState.Off).maintainVisibleContentPosition(true)
        .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST })
        .onAreaChange((_old: Area, area: Area): void => { if (Number(area.height) > 0) { this.layoutReady = true; this.placeFlatList(); } })
        .onDidScroll((): void => {
          const offset = readReaderScrollerOffsetY(this.bookmarks);
          if (offset !== undefined) this.onScrollOffset(offset);
        })
        .onScrollStart((): void => { this.pressTarget = undefined; })
        .onWillStartDragging((): void => {
          this.pendingAnchorGeneration += 1;
          this.pendingAnchorTargetY = undefined;
          this.pointerMoved = true;
          this.pressTarget = undefined;
        });
    }
  }

  private currentLocateLabel(): string {
    const active = this.publication().entryAt(this.directoryEntriesRevision, this.currentChapterIndex);
    return active?.displayTitle ?? active?.title ?? '定位当前章节';
  }

  private currentLocateOrdinal(): string {
    void this.catalogCurrentPosition;
    return resolveReaderDirectoryLocateOrdinal({
      currentChapterIndex: this.currentChapterIndex,
      entries: this.publication().entriesAt(this.directoryEntriesRevision),
      catalogReadablePosition: this.catalogReadablePosition,
      catalogReadableChapterCount: this.catalogReadableChapterCount,
      catalogChapterCount: this.catalogChapterCount,
    });
  }

  @Builder
  private catalogTools() {
    Row({ space: 8 }) {
      ReaderSearchField({ editingHost: this.editingHost,
        editingCurrent: (): boolean => this.editorAllowed(), variant: 'readerDirectory', mode: 'live',
        compactSheet: this.compact, readingPalette: !this.manga, text: this.query,
        placeholder: this.tab === 'bookmarks' ? '搜索书签' : '搜索章节名称', clearable: true,
        clearAccessibilityLabel: this.tab === 'bookmarks' ? '清空书签搜索' : '清空章节搜索',
        submitEnabled: this.editorAllowed(), directoryFocusId: this.focusId(), directoryFocusAllowed: this.editorAllowed(),
        directoryDismissRevision: this.searchDismissRevision,
        directoryFocusCurrent: (id: string): boolean => id === this.focusId() && this.editorAllowed(),
        onDirectoryFocusChanged: (_id: string, focused: boolean): void => this.onEditorChanged(focused),
        onTextChange: (value: string): void => this.submit(value, true),
        onSubmit: (): void => this.submit(this.query, true),
      }).layoutWeight(1);
      if (this.tab === 'directory') {
        Row({ space: 6 }) {
          if (this.onOpenCacheManagement !== undefined) {
            Button({ type: ButtonType.Circle, stateEffect: false }) {
              ReaderSymbolIcon({
                symbol: readerUiSymbol('download'), iconSize: 16,
                iconColor: readerAppColor('TOK_INK', this.scheme),
              });
            }
            .width(36).height(36).padding(0)
            .responseRegion({ x: -4, y: -4, width: 44, height: 44 })
            .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
            .borderRadius(18)
            .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_SURFACE_FIELD', this.scheme), this.scheme,
              18, 18, this.current(), this.pressTarget?.key === 'cache', false))
            .readerCatalogMotion(this.pressTarget?.key === 'cache', this.reduceMotion)
            .onTouch((event: TouchEvent): void => { this.pressTarget = readerPressTarget(event, this.pressTarget, 'cache', this.current()); })
            .enabled(this.current())
            .accessibilityText('缓存管理')
            .onClick((): void => { if (this.current()) this.onOpenCacheManagement?.(); });
          }
          Button({ type: ButtonType.Normal, stateEffect: false }) {
            Row({ space: 4 }) {
              ReaderSymbolIcon({
                symbol: readerUiSymbol('chevronDown'), iconSize: 12,
                iconColor: readerAppColor(this.ascending ? 'TOK_INK' : 'TOK_PRIMARY_DARK', this.scheme),
              }).rotate({ angle: this.ascending ? 0 : 180 })
                .animation(this.reduceMotion ? null : readerMotionAnimateParam('manga.directory.fold', false));
              Text(this.ascending ? '正序' : '倒序')
                .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM).fontWeight(FontWeight.Medium)
                .fontSize(12).lineHeight('16fp')
                .fontColor(readerAppColor(this.ascending ? 'TOK_INK' : 'TOK_PRIMARY_DARK', this.scheme));
            }.alignItems(VerticalAlign.Center);
          }
          .constraintSize({ minHeight: 36 }).padding({ left: 12, right: 12, top: 6, bottom: 6 })
          .responseRegion(readerUnionTouchRegion('100%', 36))
          .border({ width: TOK_BORDER_W, color: readerAppColor(this.ascending ? 'TOK_LINE' : 'TOK_PRIMARY_BORDER', this.scheme) })
          .borderRadius(999)
          .attributeModifier(new ReaderPressFeedback(
            readerAppColor(this.ascending ? 'TOK_SURFACE_FIELD' : 'TOK_PRIMARY_SOFT', this.scheme),
            this.scheme, 'native', 'native', this.current(), this.pressTarget?.key === 'sort', false))
          .readerCatalogMotion(this.pressTarget?.key === 'sort', this.reduceMotion)
          .onTouch((event: TouchEvent): void => { this.pressTarget = readerPressTarget(event, this.pressTarget, 'sort', this.current()); })
          .enabled(this.current())
          .accessibilityText(this.ascending ? '按章节倒序排列' : '按章节正序排列')
          .accessibilitySelected(!this.ascending)
          .onClick((): void => this.sort());
        }.flexShrink(0).alignItems(VerticalAlign.Center);
      }
    }.width('100%').padding({ bottom: 6 })
      .onAreaChange(this.slotAreaHandler('tools'))
      .border({ width: { bottom: TOK_BORDER_W }, color: readerAppColor('TOK_LINE', this.scheme) })
      .alignItems(VerticalAlign.Center);
  }

  @Builder
  private locateActions() {
    Row({ space: 6 }) {
      Button({ type: ButtonType.Normal, stateEffect: false }) {
        Row({ space: 6 }) {
          ReaderSymbolIcon({
            symbol: readerUiSymbol('list'), iconSize: 14,
            iconColor: readerAppColor('TOK_PRIMARY_DARK', this.scheme),
          });
          Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center }) {
            Text(`在读：${this.currentLocateLabel()}`)
              .flexGrow(1).width(this.systemFontScale >= 1.6 ? '100%' : 64)
              .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
              .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM).fontSize(12.5).fontWeight(FontWeight.Medium).lineHeight('16fp')
              .fontColor(readerAppColor('TOK_PRIMARY_DARK', this.scheme));
            if (this.currentLocateOrdinal().length > 0) {
              Text(this.currentLocateOrdinal())
                .fontFeature('"tnum" 1')
                .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM).fontSize(11).lineHeight('14fp')
                .fontColor(readerAppColor('TOK_MUTED', this.scheme));
            }
          }.layoutWeight(1);
        }.width('100%').padding({ left: 12, right: 12, top: 6, bottom: 6 }).alignItems(VerticalAlign.Center);
      }
      .layoutWeight(1).constraintSize({ minHeight: this.systemFontScale >= 1.6 ? 44 : 40 }).padding(0).borderRadius(20)
      .responseRegion(readerUnionTouchRegion('100%', this.systemFontScale >= 1.6 ? 44 : 40))
      .accessibilityText(`定位在读章节，${this.currentLocateLabel()}，${this.currentLocateOrdinal()}`)
      .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_PRIMARY_SOFT', this.scheme), this.scheme, 20, 20,
        this.current(), this.pressTarget?.key === 'locate', false))
      .readerCatalogMotion(this.pressTarget?.key === 'locate', this.reduceMotion)
      .onTouch((event: TouchEvent): void => { this.pressTarget = readerPressTarget(event, this.pressTarget, 'locate', this.current()); })
      .enabled(this.current())
      .onClick((): void => this.locate());

      Button({ type: ButtonType.Circle, stateEffect: false }) {
        ReaderSymbolIcon({
          symbol: readerUiSymbol('chevronDown'), iconSize: 14,
          iconColor: readerAppColor('TOK_INK', this.scheme), iconRotation: 180,
        });
      }
      .width(40).height(40).padding(0).borderRadius(20)
      .responseRegion({ x: -2, y: -2, width: 44, height: 44 })
      .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_SURFACE_FIELD', this.scheme), this.scheme, 20, 20, this.current(), this.pressTarget?.key === 'top', false))
      .readerCatalogMotion(this.pressTarget?.key === 'top', this.reduceMotion)
      .onTouch((event: TouchEvent): void => { this.pressTarget = readerPressTarget(event, this.pressTarget, 'top', this.current()); })
      .enabled(this.current())
      .accessibilityText('回到目录顶部')
      .onClick((): void => this.scrollEdge(Edge.Top));

      Button({ type: ButtonType.Circle, stateEffect: false }) {
        ReaderSymbolIcon({
          symbol: readerUiSymbol('chevronDown'), iconSize: 14,
          iconColor: readerAppColor('TOK_INK', this.scheme),
        });
      }
      .width(40).height(40).padding(0).borderRadius(20)
      .responseRegion({ x: -2, y: -2, width: 44, height: 44 })
      .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_SURFACE_FIELD', this.scheme), this.scheme, 20, 20, this.current(), this.pressTarget?.key === 'bottom', false))
      .readerCatalogMotion(this.pressTarget?.key === 'bottom', this.reduceMotion)
      .onTouch((event: TouchEvent): void => { this.pressTarget = readerPressTarget(event, this.pressTarget, 'bottom', this.current()); })
      .enabled(this.current())
      .id('reader-control-directory-to-bottom')
      .accessibilityText('前往目录底部')
      .onClick((): void => this.scrollEdge(Edge.Bottom));
    }
    .width('100%');
  }

  private currentPageBookmarkEntry(): ReaderBookmarkEntryPresentation {
    return resolveReaderBookmarkEntryPresentation(this.currentPageBookmarkState, this.currentPageBookmarkCount);
  }

  @Builder
  private bookmarkActions() {
    Row() {
      Button({ type: ButtonType.Normal, stateEffect: false }) {
        Row({ space: 6 }) {
          ReaderSymbolIcon({
            symbol: readerUiSymbol(this.currentPageBookmarkEntry().filled ? 'bookmarkFill' : 'bookmark'), iconSize: 15,
            iconColor: readerAppColor('TOK_READ_PRIMARY', this.scheme),
          });
          Text(this.currentPageBookmarkEntry().dockLabel)
            .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM).fontWeight(FontWeight.Medium)
            .fontSize(13).lineHeight('18fp')
            .fontColor(readerAppColor('TOK_READ_PRIMARY', this.scheme))
            .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
        }.alignItems(VerticalAlign.Center);
      }
      .id('reader-control-directory-add-bookmark')
      .layoutWeight(1).constraintSize({ minHeight: 38 }).padding({ left: 12, right: 12, top: 6, bottom: 6 })
      .responseRegion(readerUnionTouchRegion('100%', 38))
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.scheme) })
      .borderRadius(999)
      .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_READ_ACTIVE_SOFT', this.scheme), this.scheme, 'native', 'native',
        this.current() && this.currentChapterIndex >= 0 && this.currentPageBookmarkEnabled && this.onCreateCurrentPageBookmark !== undefined,
        this.pressTarget?.key === 'add', false))
      .readerCatalogMotion(this.pressTarget?.key === 'add', this.reduceMotion)
      .opacity(readerPressOpacity(this.pressTarget?.key === 'add', this.reduceMotion,
        this.currentChapterIndex >= 0 && this.currentPageBookmarkEnabled && this.onCreateCurrentPageBookmark !== undefined ? 1 : 0.45))
      .onTouch((event: TouchEvent): void => {
        this.pressTarget = readerPressTarget(event, this.pressTarget, 'add',
          this.current() && this.currentChapterIndex >= 0 && this.currentPageBookmarkEnabled && this.onCreateCurrentPageBookmark !== undefined);
      })
      .enabled(this.current() && this.currentChapterIndex >= 0 && this.currentPageBookmarkEnabled && this.onCreateCurrentPageBookmark !== undefined)
      .accessibilityText(this.currentPageBookmarkEntry().dockAccessibility)
      .accessibilityDescription(
        this.currentChapterIndex >= 0 && this.currentPageBookmarkEnabled && this.onCreateCurrentPageBookmark !== undefined
          ? '' : this.currentPageBookmarkEntry().dockDisabledDescription,
      )
      .onClick((): void => {
        if (!this.current() || this.currentChapterIndex < 0 || !this.currentPageBookmarkEnabled) return;
        if (this.currentPageBookmarkState === 'bookmarked' && this.onToggleCurrentPageBookmark !== undefined) {
          this.onToggleCurrentPageBookmark();
        } else if (this.currentPageBookmarkState === 'empty') {
          this.onCreateCurrentPageBookmark?.();
        }
      });
    }
    .width('100%');
  }

  private dockPaint(): ReaderCustomSurfacePaint {
    return readerCustomSurfacePaint('floatingDock', this.navigationPreferences);
  }

  private dockShapeIdentity(bookmark: boolean): string {
    return JSON.stringify([this.layoutEpoch, this.opening, this.tab, bookmark, this.availableWidth,
      this.systemFontScale, this.showsLocateDock(), this.showsBookmarkDock()]);
  }

  private dockFallbackHeight(bookmark: boolean): number {
    const measured = this.compact ? this.slotHeight('dock') : 0;
    if (measured > 0) return measured;
    return bookmark ? 50 : (this.systemFontScale >= 1.6 ? 56 : 52);
  }

  private dockRaisedShape(bookmark: boolean): ReaderRaisedShape | undefined {
    const identity = this.dockShapeIdentity(bookmark);
    const measured = this.dockShape;
    if (measured !== undefined && measured.identity === identity) return measured;
    const width = this.availableWidth > 24 ? this.availableWidth - 24 : 320;
    return resolveReaderRaisedShape(identity, width, this.dockFallbackHeight(bookmark), TOK_RADIUS_PILL);
  }

  private dockAreaHandler(bookmark: boolean): (_old: Area, area: Area) => void {
    const slotHandler = this.slotAreaHandler('dock');
    const identity = this.dockShapeIdentity(bookmark);
    return (oldArea: Area, area: Area): void => {
      slotHandler(oldArea, area);
      if (!this.active || identity !== this.dockShapeIdentity(bookmark)) return;
      const width = readerPageAreaLength(area.width);
      const height = readerPageAreaLength(area.height);
      const shape = resolveReaderRaisedShape(identity, width, height, TOK_RADIUS_PILL);
      if (shape === undefined) return;
      const previous = this.dockShape;
      if (previous?.identity === identity && Math.abs(previous.width - width) <= 0.1 && Math.abs(previous.height - height) <= 0.1) return;
      this.dockShape = shape;
    };
  }

  @Builder
  private actionDock(bookmark: boolean) {
    Stack({ alignContent: Alignment.Center }) {
      Column() {
        if (bookmark) this.bookmarkActions();
        else this.locateActions();
      }
      .width('100%').padding(6)
      .attributeModifier(new ReaderPanelFrame('floating-action-capsule', this.scheme, false,
        this.dockRaisedShape(bookmark), this.dockPaint()));
    }
    .width('100%').borderRadius(resolveReaderCapsuleRadius(this.dockRaisedShape(bookmark)))
    .shadow(this.dockPaint().frosted
      ? readerFrostedSurfaceElevation('floating', this.scheme)
      : readerSurfaceElevation('floating', this.scheme))
    .clip(false)
    .onAreaChange(this.dockAreaHandler(bookmark))
    .margin({ bottom: 6 });
  }

  @Builder
  private quickActionDock() {
    this.actionDock(false);
  }

  @Builder
  private integratedActionDock() {
    Column() {
      if (this.tab === 'bookmarks') this.bookmarkActions();
      else this.locateActions();
    }.id('reader-control-directory-native-dock').width('100%').padding({ top: 2, bottom: 2 })
      .onAreaChange(this.slotAreaHandler('dock'));
  }

  private showsNotice(): boolean {
    return this.tab === 'directory' && (this.chapterSelectionPending || !this.catalogComplete && !this.navigationActive);
  }

  private showsLocateDock(): boolean {
    return this.showLocate && this.tab === 'directory' &&
      this.publication().entriesAt(this.directoryEntriesRevision).length > 0;
  }

  private showsBookmarkDock(): boolean {
    return this.tab === 'bookmarks' && this.bookmarkCreationEnabled &&
      this.onCreateCurrentPageBookmark !== undefined;
  }

  private slotKey(slot: CatalogSlot): string {
    if (!this.compact) return '';
    const content: (string | number | boolean)[] = slot === 'tools'
      ? [this.showTools, this.ascending, this.onOpenCacheManagement !== undefined] :
      slot === 'notice' ? [this.showsNotice(), this.catalogBusy, this.catalogMessage, this.chapterSelectionPending] :
        [this.showsLocateDock(), this.showsBookmarkDock(), this.currentLocateOrdinal().length > 0];
    return JSON.stringify([this.layoutEpoch, this.opening, this.sourceId, this.bookId, this.tab, this.availableWidth,
      this.systemFontScale, readerFontFamilyReady(READER_FONT_NOTO_SANS_SC_UI_REGULAR),
      readerFontFamilyReady(READER_FONT_NOTO_SANS_SC_UI_MEDIUM), slot, content]);
  }

  private slotHeight(slot: CatalogSlot, key: string = this.slotKey(slot)): number {
    const value = slot === 'tools' ? this.toolsHeight : slot === 'notice' ? this.noticeHeight : this.dockHeight;
    return value.key === key ? value.height : 0;
  }

  private slotAreaHandler(slot: CatalogSlot): (_old: Area, area: Area) => void {
    const key = this.slotKey(slot);
    return (_old: Area, area: Area): void => {
      const height = Math.ceil(Number(area.height));
      if (!this.active || !key || !Number.isFinite(height) || height <= 0 ||
        height === this.slotHeight(slot, key) || key !== this.slotKey(slot)) return;
      const value: CatalogSlotHeight = { key, height };
      if (slot === 'tools') this.toolsHeight = value;
      else if (slot === 'notice') this.noticeHeight = value;
      else this.dockHeight = value;
    };
  }

  private catalogHeight(): number | string {
    if (!this.compact) return '100%';
    // In the native sheet the notice and dock occupy fixed slots; the weighted
    // list takes the remaining space within its measured viewport.
    if (this.integratedDock) return this.compactViewportHeight;
    // Reserve two rows even before the first area callbacks. Subsequent layouts
    // use the actual tools, load notice and dock heights (including wrapped text).
    const row = this.chapterRowHeight();
    const tools = this.showTools ? (this.slotHeight('tools') || row + 6) + 6 : 0;
    const notice = this.showsNotice() ? (this.slotHeight('notice') || row) + 6 : 0;
    const dock = this.showsLocateDock() || this.showsBookmarkDock()
      ? (this.slotHeight('dock') || readerScaledBarHeight(44, 30, this.systemFontScale, 0) + 12) + 12 : 0;
    return Math.max(this.compactViewportHeight, tools + notice + dock + 2 * row);
  }

  build() {
    Column({ space: 6 }) {
      if (this.showTools) this.catalogTools();
      if (this.showsNotice()) {
        ReaderPageState({ loading: this.chapterSelectionPending || this.catalogBusy, variant: 'inline', padded: false,
          message: this.chapterSelectionPending ? '正在打开章节' :
            this.catalogMessage || (this.catalogBusy ? '正在加载完整目录' : '目录尚未加载完整'),
          actionLabel: this.chapterSelectionPending || this.catalogBusy ? '' : '加载完整目录',
          onAction: (): void => { if (this.current() && !this.chapterSelectionPending) this.onRequireCatalog(); } })
          .onAreaChange(this.slotAreaHandler('notice'));
      }
      Column() {
        if (this.tab === 'bookmarks') this.bookmarkList();
        else this.chapterList();
      }.width('100%').layoutWeight(1);
      if (this.integratedDock && (this.showsLocateDock() || this.showsBookmarkDock())) {
        this.integratedActionDock();
      } else if (this.showsLocateDock()) {
        this.quickActionDock();
      } else if (this.showsBookmarkDock()) {
        this.actionDock(true);
      }
    }.width('100%').height(this.catalogHeight())
      .backgroundColor(readerAppColor('app.surface.transparent', this.scheme));
  }
}

@Component
export struct ReaderBookmarkRow {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @Prop @Watch('cancelPress') row: ReaderBookmarkRowModel = {
    bookmarkId: '', identityStatus: 'confirmed', chapterIndex: 0, chapterOffset: 0,
    chapterTitle: '', excerpt: '', positionLabel: '', timeLabel: '',
  };
  @Prop actionEnabled: boolean = true;
  onSelectBookmark: (id: string, chapter: number, offset: number, scope?: RemoteReadingPositionScope) => void = (): void => {};
  @State private pressed: boolean = false;
  private readonly press = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.pressed = key.length > 0; });
  });

  aboutToDisappear(): void { this.cancelPress(); }
  private cancelPress(): void { this.press.cancel(); }
  private selectable(): boolean {
    return this.actionEnabled;
  }

  private accessibleLabel(): string {
    const parts: string[] = [this.row.chapterTitle];
    if (this.row.identityStatus === 'pendingConfirmation' || this.row.positionStatus === 'unverified') {
      parts.push('待确认');
    }
    if (this.row.positionLabel.length > 0) parts.push(this.row.positionLabel);
    if (this.row.timeLabel.length > 0) parts.push(this.row.timeLabel);
    if (this.row.excerpt.length > 0) parts.push(this.row.excerpt);
    return parts.join('，');
  }

  build() {
    Row({ space: 0 }) {
      Row().width(2).alignSelf(ItemAlign.Stretch).constraintSize({ minHeight: 48 }).borderRadius(1)
        .backgroundColor(readerAppColor('TOK_ACCENT', this.scheme))
        .accessibilityLevel('no');
      Column({ space: 5 }) {
        Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center, space: { main: LengthMetrics.vp(6) } }) {
          Text(this.row.chapterTitle).flexGrow(1).width(this.systemFontScale >= 1.6 ? '100%' : 64)
            .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM).fontWeight(FontWeight.Medium)
            .fontSize(13.5).lineHeight('18fp')
            .fontColor(readerAppColor('TOK_READ_INK', this.scheme)).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
          if (this.row.identityStatus === 'pendingConfirmation' || this.row.positionStatus === 'unverified') {
            Text('待确认').fontSize(11).lineHeight('15fp').fontColor(readerAppColor('TOK_READ_MUTED', this.scheme));
          }
          if (this.row.positionLabel.length > 0) {
            Text(this.row.positionLabel).fontSize(11).lineHeight('15fp').fontFeature('"tnum" 1')
              .fontColor(readerAppColor('TOK_READ_PRIMARY', this.scheme))
              .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
          }
          if (this.row.timeLabel.length > 0) {
            Text(this.row.timeLabel).fontSize(11).lineHeight('15fp').fontFeature('"tnum" 1')
              .fontColor(readerAppColor('TOK_READ_MUTED', this.scheme))
              .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
          }
        }.width('100%');
        if (this.row.excerpt.length > 0) {
          Text(this.row.excerpt).fontSize(12).lineHeight('17fp')
            .fontColor(readerAppColor('TOK_READ_MUTED', this.scheme))
            .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis });
        }
      }.layoutWeight(1).alignItems(HorizontalAlign.Start).padding({ left: 10, right: 12, top: 10, bottom: 10 });
    }.width('100%').constraintSize({ minHeight: 68 })
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.scheme) })
      .borderRadius(12).clip(true)
      .scale(readerPressScale(this.pressed, this.reduceMotion))
      .opacity(readerPressOpacity(this.pressed, this.reduceMotion))
      .alignItems(VerticalAlign.Center)
      .responseRegion(readerActionTouchRegion('100%', '100%'))
      .attributeModifier(new ReaderActionAccessibility(this.accessibleLabel(), this.selectable(), false, true,
        new ReaderPressFeedback(readerAppColor('TOK_READ_STRIP', this.scheme), this.scheme, 12, 12, this.selectable(), this.pressed, false)))
      .onTouch((event: TouchEvent): void => { this.press.observe(event, this.row.bookmarkId, this.selectable()); })
      .onClick((): void => {
        if (this.selectable()) this.onSelectBookmark(this.row.bookmarkId, this.row.chapterIndex, this.row.chapterOffset, this.row.positionScope);
      });
  }
}
