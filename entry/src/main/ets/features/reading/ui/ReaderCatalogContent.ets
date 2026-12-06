import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { RemoteReadingPositionScope } from '../../../common/reading/RemoteReadingPositionMigration';
import type { ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import { ReaderDirectoryDataPublication, sameReaderDirectoryData } from '../../../common/reading/ReaderDirectoryDataSnapshot';
import { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import { ReaderActionAccessibility, readerActionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { ReaderDelayedRowPress } from '../../../ui/foundation/ReaderPressMotion';
import { ReaderDirectoryList } from '../../../ui/patterns/ReaderDirectoryList';
import { MangaDirectoryEntryRow } from '../../../app/composition/MangaDirectoryEntryRowBridge';
import { mangaDirectoryContextEntries } from '../../../ui/patterns/MangaDirectoryState';
import { mangaDirectoryEntryRows, type MangaDirectoryLayoutRow } from '../../../ui/patterns/MangaDirectoryLayout';
import { mangaDirectoryPresentation, mangaDirectoryVisibleEntries, type MangaDirectoryRowPresentation } from '../../../common/MangaDirectoryPresentation';
import {
  readerDirectoryScopeKey,
  readerDirectorySignalScrollCommand,
  readerDirectorySignalScrollIntent,
  type ReaderDirectoryNavigationPortFactory,
} from '../application/ReaderDirectoryNavigation';
import {
  projectReaderDirectoryEntries,
  readerDirectoryEntryRanks,
  readerDirectorySheetToolbarBudget,
  readerDirectoryToolbarBudget,
} from '../presentation/ReaderDirectoryProjection';
import {
  readerBookmarkEmptyCopy,
  projectReaderBookmarkRows,
  readerBookmarkLoadState,
  type ReaderBookIdentity,
  type ReaderBookmarkRowModel,
  type ReaderDirectoryChapterStartBookmarkRequest,
} from '../presentation/ReaderBookmarkProjection';
import { ReaderDirectoryNavigationSurface } from './ReaderDirectoryNavigationSurface';
import { ReaderSearchField } from '../../../ui/controls/ReaderSearchField';
import { LengthMetrics } from '@kit.ArkUI';
import { ReaderDirectoryChapterRow } from './ReaderDirectoryChapterRow';
import { readerControlNearestBookmarkRow, type ReaderControlBookmarkPosition } from './ReaderControlListPositioning';

@Component
export struct ReaderCatalogContent {
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @Prop @Watch('onRowsChanged') entries: LocalReadingTocEntry[] = [];
  ownerPublication: ReaderDirectoryDataPublication | undefined = undefined;
  @Prop @Watch('onRowsChanged') ownerRevision: number = 0;
  @Prop @Watch('reset') opening: string = '';
  @Prop @Watch('changeTab') tab: string = 'directory';
  @Prop @Watch('onRowsChanged') bookmarkIdentity: ReaderBookIdentity | undefined = undefined;
  @Prop @Watch('onRowsChanged') catalogComplete: boolean = true;
  @Prop catalogBusy: boolean = false;
  @Prop catalogMessage: string = '';
  @Prop bookmarkLoadFailed: boolean = false;
  @Prop bookmarkLoadMessage: string = '';
  @Prop mangaSearch: boolean = false;
  @Prop manga: boolean = false;
  @Prop compact: boolean = false;
  @Prop showLocate: boolean = true;
  @Prop showTools: boolean = true;
  @Prop sourceId: string = '';
  @Prop bookId: string = '';
  @Prop prepareLocalTxt: boolean = false;
  @Prop navigationRevision: number = 0;
  @Prop @Watch('onRowsChanged') currentChapterIndex: number = -1;
  @Prop rowHeight: number = 44;
  @Prop @Watch('onRowsChanged') availableWidth: number = 0;
  @Prop interactionEnabled: boolean = true;
  @Prop downloadEnabled: boolean = false;
  @Prop bookmarkWriteEnabled: boolean = false;
  @Prop bookmarkCreationEnabled: boolean = false;
  @Prop verificationActions: boolean = false;
  navigationPortFactory?: ReaderDirectoryNavigationPortFactory;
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
  @State private query: string = '';
  @State private ascending: boolean = true;
  @State private locateRevision: number = 0;
  @State private directoryEntriesRevision: number = 0;
  @State private visible: LocalReadingTocEntry[] = [];
  @State private bookmarkCount: number = 0;
  @State private collapsedBranches: number[] = [];
  @State private bookmarkLoading: boolean = false;
  @State private navigationActive: boolean = false;
  private readonly editingHost = new ReaderEditingVisibility();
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
  private pointerMoved: boolean = false;

  aboutToAppear(): void { this.active = true; this.reset(); }
  aboutToDisappear(): void { this.active = false; this.rowRevision += 1; }

  private reset(): void {
    this.query = '';
    this.ascending = true;
    this.collapsedBranches = [];
    this.changeTab();
  }

  private changeTab(): void {
    this.layoutReady = false;
    this.positioned = false;
    this.pointerMoved = false;
    this.navigationActive = false;
    this.updateRows(this.query, this.ascending, false, true);
  }

  private onRowsChanged(): void { this.updateRows(); }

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
      this.bookmarkRows.replaceRows(marks);
      this.bookmarkCount = marks.length;
      this.bookmarkLoading = readerBookmarkLoadState(entries) === 'loading';
    }
    if (scrollTop && this.layoutReady) {
      try {
        (tab === 'bookmarks' ? this.bookmarks : this.chapters).scrollEdge(Edge.Top);
      } catch (_error) {
        // Scroller may be detached during tab transition.
      }
    } else if (this.deferredEdge !== undefined && this.catalogComplete && tab === 'directory' && this.layoutReady) {
      const edge = this.deferredEdge;
      this.deferredEdge = undefined;
      try {
        this.chapters.scrollEdge(edge);
      } catch (_error) {
        // Scroller may still be attaching before first layout.
      }
    } else this.placeFlatList();
  }

  private updateRows(query: string = this.query, ascending: boolean = this.ascending,
    scrollTop: boolean = false, synchronous: boolean = false): void {
    if (!this.active) return;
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
    this.query = query;
    if (this.tab === 'directory' && !this.catalogComplete && !this.navigationActive) this.onRequireCatalog();
    this.updateRows(query, this.ascending, true);
  }

  private sort(): void {
    if (!this.current()) return;
    const ascending = !this.ascending;
    this.ascending = ascending;
    if (!this.catalogComplete && !this.navigationActive) this.onRequireCatalog();
    this.updateRows(this.query, ascending, true);
  }

  private locate(): void {
    if (!this.current() || this.currentChapterIndex < 0) return;
    this.query = '';
    this.pointerMoved = false;
    this.positioned = false;
    this.locateRevision += 1;
    this.updateRows('');
  }

  private scrollEdge(edge: Edge): void {
    if (!this.current()) return;
    if (!this.catalogComplete && !this.navigationActive) {
      this.deferredEdge = edge;
      this.onRequireCatalog();
      return;
    }
    this.pointerMoved = true;
    if (!this.layoutReady) {
      this.deferredEdge = edge;
      return;
    }
    const scope = readerDirectoryScopeKey(this.sourceId, this.bookId);
    readerDirectorySignalScrollIntent(scope);
    try {
      this.chapters.scrollEdge(edge);
    } catch (_error) {
      // List scroller can detach during rapid tab/sheet transitions.
    }
    readerDirectorySignalScrollCommand(scope);
  }

  private placeFlatList(): void {
    if (!this.active || !this.layoutReady || this.pointerMoved || this.positioned || this.navigationActive ||
      this.currentChapterIndex < 0 || this.manga && this.locateRevision === 0) return;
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
      ReaderDirectoryChapterRow({ entry, rowHeight: this.rowHeight, currentChapterIndex: this.currentChapterIndex,
        variant: this.compact ? 'control' : 'standalone', compactSheet: this.compact,
        chapterDownloadEnabled: this.downloadEnabled, bookmarkActionsEnabled: this.bookmarkWriteEnabled,
        chapterStartBookmarkCreationEnabled: this.bookmarkCreationEnabled,
        selectionFocusId: this.verificationActions && entry.index !== this.currentChapterIndex ? `reader-control-directory-chapter:${entry.index}` : '',
        canActOnEntry: (): boolean => this.chapterCurrent(entry),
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

  @Builder
  private flatChapters() {
    ReaderDirectoryList({ entries: this.visible, scroller: this.chapters, rowHeight: this.rowHeight,
      naturalRowHeight: this.manga, edgeEffectMode: EdgeEffect.Spring,
      onFirstLayout: (): void => { this.layoutReady = true; this.placeFlatList(); }, onUserScrollIntent: (): void => { this.pointerMoved = true; },
      rowBuilder: (item: RepeatItem<LocalReadingTocEntry>): void => this.chapterRow(item.item),
      emptyBuilder: (): void => this.emptyChapters() }).width('100%').height('100%');
  }

  @Builder
  private chapterList() {
    if (this.bookId.length > 0) {
      ReaderDirectoryNavigationSurface({ sourceId: this.sourceId, bookId: this.bookId, openRevision: this.opening,
        query: this.query, ascending: this.ascending, currentChapterIndex: this.currentChapterIndex,
        locateCurrentRevision: this.locateRevision, refreshRevision: this.navigationRevision,
        prepareLocalTxt: this.prepareLocalTxt, navigationPortFactory: this.navigationPortFactory,
        interactionEnabled: this.interactionEnabled, inputCurrent: (): boolean => this.current(),
        scroller: this.chapters, rowHeight: this.rowHeight, compactSheet: this.compact,
        mangaDisplay: this.manga, mangaFullCatalog: this.manga && !this.compact, mangaCatalogDisplay: this.manga,
        directoryPublication: this.publication(), directoryEntriesRevision: this.directoryEntriesRevision,
        chapterInputCurrent: (entry: LocalReadingTocEntry): boolean => this.chapterCurrent(entry),
        verificationChapterActions: this.verificationActions,
        chapterDownloadEnabled: this.downloadEnabled, chapterDownloadActionsEnabled: this.manga && this.downloadEnabled,
        chapterStartBookmarkCreationEnabled: this.bookmarkCreationEnabled, bookmarkActionsEnabled: this.bookmarkWriteEnabled,
        onDownloadChapter: this.onDownloadChapter, onDeleteBookmarks: this.onDeleteBookmarks,
        onCreateChapterStartBookmark: this.onCreateBookmark, onSelectTarget: this.onSelectTarget,
        onTreeStateChange: (active: boolean): void => { this.navigationActive = active; },
        onUserScrollIntent: (): void => { this.pointerMoved = true; },
        onClearSearch: (): void => this.submit(''), fallbackBuilder: (): void => this.flatChapters(),
      }).width('100%').height('100%');
    } else {
      this.flatChapters();
    }
  }

  @Builder
  private bookmarkList() {
    if (this.bookmarkCount === 0 || this.bookmarkLoadFailed) {
      ReaderPageState({ variant: 'readingBookmark', loading: this.bookmarkLoading && !this.bookmarkLoadFailed,
        title: this.bookmarkLoadFailed ? '书签载入失败' : readerBookmarkEmptyCopy(this.query.length > 0).title,
        message: this.bookmarkLoadFailed ? this.bookmarkLoadMessage : readerBookmarkEmptyCopy(this.query.length > 0).message,
        actionLabel: this.bookmarkLoadFailed ? '重试' : readerBookmarkEmptyCopy(this.query.length > 0).action,
        onAction: (): void => {
          if (!this.current()) return;
          if (this.bookmarkLoadFailed) this.onRetryBookmarks();
          else if (this.query.length > 0) this.submit('');
          else this.onReturnDirectory();
        } });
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
        }, (row: ReaderBookmarkRowModel): string => JSON.stringify([row.bookmarkId, row.excerpt, row.positionStatus]));
      }.width('100%').height('100%').scrollBar(BarState.Auto)
        .onAreaChange((_old: Area, area: Area): void => { if (Number(area.height) > 0) { this.layoutReady = true; this.placeFlatList(); } })
        .onWillStartDragging((): void => { this.pointerMoved = true; });
    }
  }

  private toolStacked(): boolean {
    return this.compact ? readerDirectorySheetToolbarBudget(this.availableWidth, this.tab === 'directory', 38, 94).stacked :
      readerDirectoryToolbarBudget(this.availableWidth, this.tab === 'directory', 44, 94, 0,
        this.manga, this.onOpenCacheManagement !== undefined).stacked;
  }

  @Builder
  private catalogTools() {
    Flex({ direction: this.toolStacked() ? FlexDirection.Column : FlexDirection.Row, alignItems: ItemAlign.Center,
      space: { main: LengthMetrics.vp(4) } }) {
      ReaderSearchField({ editingHost: this.editingHost,
        editingCurrent: (): boolean => this.editorAllowed(), variant: 'readerDirectory', mode: 'live',
        compactSheet: this.compact, readingPalette: !this.manga, text: this.query,
        placeholder: this.tab === 'bookmarks' ? '搜索书签' : '搜索章节名称', clearable: true,
        submitEnabled: this.editorAllowed(), directoryFocusId: this.focusId(), directoryFocusAllowed: this.editorAllowed(),
        directoryFocusCurrent: (id: string): boolean => id === this.focusId() && this.editorAllowed(),
        onDirectoryFocusChanged: (_id: string, focused: boolean): void => this.onEditorChanged(focused),
        onTextChange: (value: string): void => this.submit(value, true),
        onSubmit: (): void => this.submit(this.query, true),
      }).width(this.toolStacked() ? '100%' : undefined).flexGrow(this.toolStacked() ? 0 : 1);
      if (this.tab === 'directory') {
        Row({ space: 4 }) {
          if (this.onOpenCacheManagement !== undefined) {
            ReaderButton({ label: '缓存管理', scheme: this.scheme, actionEnabled: this.current(), controlHeight: 44,
              onAction: (): void => { if (this.current()) this.onOpenCacheManagement?.(); } });
          }
          if (!this.compact && !this.manga) {
            ReaderButton({ label: '顶部', scheme: this.scheme, actionEnabled: this.current(), controlHeight: 44,
              actionAccessibilityLabel: '回到目录顶部', onAction: (): void => this.scrollEdge(Edge.Top) });
            ReaderButton({ label: '底部', scheme: this.scheme, actionEnabled: this.current(), controlHeight: 44,
              actionAccessibilityLabel: '前往目录底部', onAction: (): void => this.scrollEdge(Edge.Bottom) });
          }
          ReaderButton({ label: this.ascending ? '正序' : '倒序', scheme: this.scheme, actionEnabled: this.current(),
            actionAccessibilityLabel: this.ascending ? '按章节倒序排列' : '按章节正序排列',
            selectionSemantic: true, primary: !this.ascending, onAction: (): void => this.sort() });
        }.flexShrink(0).justifyContent(FlexAlign.End);
      }
    }.width('100%');
  }

  build() {
    Column({ space: 4 }) {
      if (this.showTools) this.catalogTools();
      if (this.tab === 'directory' && !this.catalogComplete && !this.navigationActive) {
        ReaderPageState({ loading: this.catalogBusy, variant: 'inline', padded: false,
          message: this.catalogMessage || (this.catalogBusy ? '正在加载完整目录' : '目录尚未加载完整'),
          actionLabel: this.catalogBusy ? '' : '加载完整目录',
          onAction: (): void => { if (this.current()) this.onRequireCatalog(); } });
      }
      Column() {
        if (this.tab === 'bookmarks') this.bookmarkList();
        else this.chapterList();
      }.width('100%').layoutWeight(1);
      if (this.showLocate && this.tab === 'directory' && this.currentChapterIndex >= 0) {
        ReaderButton({ label: '定位当前章节', scheme: this.scheme, actionEnabled: this.current(), onAction: (): void => this.locate() });
      }
    }.width('100%').height('100%').padding({ left: 8, right: 8 })
      .backgroundColor(readerAppColor('TOK_READ_SURFACE', this.scheme));
  }
}

@Component
export struct ReaderBookmarkRow {
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @Prop @Watch('cancelPress') row: ReaderBookmarkRowModel = {
    bookmarkId: '', identityStatus: 'confirmed', chapterIndex: 0, chapterOffset: 0,
    chapterTitle: '', excerpt: '', positionLabel: '', timeLabel: '',
  };
  @Prop actionEnabled: boolean = true;
  onSelectBookmark: (id: string, chapter: number, offset: number, scope?: RemoteReadingPositionScope) => void = (): void => {};
  @State private pressed: boolean = false;
  private readonly press = new ReaderDelayedRowPress((key: string): void => { this.pressed = key.length > 0; });

  aboutToDisappear(): void { this.cancelPress(); }
  private cancelPress(): void { this.press.cancel(); }
  private selectable(): boolean {
    return this.actionEnabled;
  }

  build() {
    Column({ space: 4 }) {
      Row({ space: 6 }) {
        Text(this.row.chapterTitle).layoutWeight(1).fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor('TOK_READ_INK', this.scheme)).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
        if (this.row.identityStatus === 'pendingConfirmation' || this.row.positionStatus === 'unverified') {
          Text('待确认').fontColor(readerAppColor('TOK_READ_MUTED', this.scheme)).fontSize(11);
        }
        Text(this.row.positionLabel).fontColor(readerAppColor('TOK_READ_MUTED', this.scheme)).fontSize(11);
        Text(this.row.timeLabel).fontColor(readerAppColor('TOK_READ_MUTED', this.scheme)).fontSize(11);
      }.width('100%');
      if (this.row.excerpt.length > 0) {
        Text(this.row.excerpt).fontColor(readerAppColor('TOK_READ_MUTED', this.scheme))
          .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis });
      }
    }.width('100%').alignItems(HorizontalAlign.Start).constraintSize({ minHeight: 44 })
      .padding({ left: 8, right: 8, top: 6, bottom: 6 })
      .backgroundColor(this.pressed ? readerAppColor('TOK_READ_ACTIVE_SOFT', this.scheme) : Color.Transparent)
      .responseRegion(readerActionTouchRegion('100%', '100%'))
      .attributeModifier(new ReaderActionAccessibility(this.row.chapterTitle, this.selectable(), false))
      .onTouch((event: TouchEvent): void => { this.press.observe(event, this.row.bookmarkId, this.selectable()); })
      .onClick((): void => {
        if (this.selectable()) this.onSelectBookmark(this.row.bookmarkId, this.row.chapterIndex, this.row.chapterOffset, this.row.positionScope);
      });
  }
}
