import { bookCoverDisplayUrl, bookCoverKindLabel } from '../../../app/library/BookCoverDisplay';
import { isReaderRealtimeBlurEnabled, type ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import type { BookAcquisitionCoordinator } from '../../reading/application/BookAcquisitionCoordinator';
import { ReaderActionAccessibility } from '../../../ui/controls/ReaderActionAccessibility';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderOptionGroup, type ReaderOptionChoice } from '../../../ui/controls/ReaderOptionGroup';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderPostLayoutFrame } from '../../../ui/layout/ReaderPostLayoutFrame';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { ReaderDelayedRowPress, readerAnimatePress } from '../../../ui/foundation/ReaderPressMotion';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { NoCoverCover, noCoverGlyph } from '../../../ui/patterns/NoCoverCover';
import { ReaderBottomSheet } from '../../../ui/surfaces/ReaderBottomSheet';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { readerFrostedPanelMaterial } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import type { SearchSnapshot } from '../application/SearchHost';
import type { SearchBook } from '../application/SearchGateway';
import { LibrarySearchPresentation } from '../presentation/LibrarySearchPresentation';
import { groupedSearchResults, type SearchContentType, type SearchResultRow } from '../presentation/SearchResults';

interface PaintedResult {
  row: SearchResultRow;
  renderKey: string;
  cover: string | undefined;
}

interface FilterEvidence {
  owner: number;
  page: number;
  queryRevision: number;
  category: string;
  contentType: SearchContentType;
  rowCount: number;
}

const SOURCE_CHOICES: ReaderOptionChoice[] = [
  { id: '全部', label: '全部' }, { id: '本地', label: '本地' },
  { id: '在线', label: '在线', controlId: 'reader-search-filter-online' },
];
const TYPE_CHOICES: ReaderOptionChoice[] = [
  { id: '全部类型', label: '全部' }, { id: '小说', label: '小说' }, { id: '漫画', label: '漫画' },
];

@Component
struct LibrarySearchResultCard {
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @Prop item: PaintedResult;
  @Prop interactive: boolean = true;
  @Prop pressed: boolean = false;
  @Prop focusId: string = '';
  @State private coverFailed: boolean = false;
  onSelect: (item: PaintedResult) => void = (_item: PaintedResult): void => {};
  onRowAppear: () => void = (): void => {};
  onRowFocus: () => void = (): void => {};
  observeTouch: (event: TouchEvent) => void = (_event: TouchEvent): void => {};

  build() {
    Row({ space: 12 }) {
      if (this.item.cover !== undefined && !this.coverFailed) {
        Image(this.item.cover).width(56).height(76).borderRadius(6).objectFit(ImageFit.Cover)
          .accessibilityLevel('no').onError((): void => { this.coverFailed = true; });
      } else {
        NoCoverCover({ coverWidth: 56, coverHeight: 76, glyph: noCoverGlyph(this.item.row.book.title),
          author: this.item.row.book.author, kindLabel: bookCoverKindLabel(this.item.row.book.sourceId,
            this.item.row.book.category === 'comic' ? 'manga' : 'text', this.item.row.book.kind) });
      }
      Column({ space: 5 }) {
        Text(this.item.row.book.title).fontSize(17).fontWeight(FontWeight.Medium).maxLines(2)
          .textOverflow({ overflow: TextOverflow.Ellipsis }).fontColor(readerAppColor('TOK_INK', this.scheme));
        if (this.item.row.book.author.length > 0) {
          Text(this.item.row.book.author).fontSize(14).fontColor(readerAppColor('TOK_MUTED', this.scheme));
        }
        Text(this.sourceLabel()).fontSize(12).maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis }).fontColor(readerAppColor('TOK_MUTED', this.scheme));
        if (this.item.row.book.latestChapterTitle !== undefined) {
          Text(this.item.row.book.latestChapterTitle).fontSize(12).maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis }).fontColor(readerAppColor('TOK_MUTED', this.scheme));
        }
      }.layoutWeight(1).alignItems(HorizontalAlign.Start);
      if (this.item.row.inBookshelf) {
        Text('已在书架').fontSize(12).fontColor(readerAppColor('TOK_PRIMARY_DARK', this.scheme))
          .backgroundColor(readerAppColor('TOK_PRIMARY_SOFT', this.scheme)).borderRadius(8).padding(5);
      }
    }.width('100%').padding(12).borderRadius(12).backgroundColor(readerAppColor(this.pressed ? 'TOK_PRIMARY_SOFT' : 'app.search.panelSurface', this.scheme))
      .id(this.focusId).enabled(this.interactive).focusable(true)
      .attributeModifier(new ReaderActionAccessibility(this.item.row.book.title, this.interactive))
      .onAppear(this.onRowAppear).onFocus(this.onRowFocus).onTouch(this.observeTouch)
      .onClick((): void => { if (this.interactive) this.onSelect(this.item); });
  }

  private sourceLabel(): string {
    const row = this.item.row;
    const count = new Set<string>(row.variants.map((book: SearchBook): string => book.sourceId)).size;
    return count > 1 ? `${row.book.sourceName} 等 ${count} 个书源` : row.book.sourceName;
  }
}

@Component
export struct LibrarySearchResults {
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences') private appearance: ReaderNavigationPreferences = defaultNavigationPreferences();
  @ObjectLink presentation: LibrarySearchPresentation;
  @Prop @Watch('visibilityChanged') presented: boolean = true;
  @Prop @Watch('syncRows') publicationRevision: number = 0;
  @Prop headerBottom: number = 56;
  @Prop reduceMotion: boolean = false;
  @Prop expandedLayout: boolean = false;
  @State private view: SearchSnapshot = { kind: 'idle', keyword: '', results: [], running: false,
    retrying: false, stopped: false, scanned: 0, total: 0, failedSourceCount: 0, skippedSourceCount: 0,
    hasMore: false, localFailed: false };
  @State private count: number = 0;
  @State private sourceFilter: string = '全部';
  @State private mediaFilter: SearchContentType = '全部类型';
  @State @Watch('prepareVisible') private panel: 'none' | 'filter' | 'tasks' = 'none';
  private readonly data: ReaderArrayDataSource<PaintedResult> = new ReaderArrayDataSource<PaintedResult>();
  private readonly latestRows: Map<string, PaintedResult> = new Map<string, PaintedResult>();
  private readonly scroller: Scroller = new Scroller();
  @State private pressedKey: string = '';
  private readonly rowPress: ReaderDelayedRowPress = new ReaderDelayedRowPress((key: string): void => {
    if (key.length === 0) this.pressedKey = '';
    else readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.pressedKey = key; });
  });
  private visibleStart = 0;
  private visibleEnd = 0;
  private pendingKey = '';
  private mounted = false;
  private temporaryBack: () => boolean = (): boolean => this.closePanel();
  coordinator: BookAcquisitionCoordinator | undefined;
  isCurrent: () => boolean = (): boolean => false;
  isVisible: () => boolean = (): boolean => false;
  onManageSources: () => void = (): void => {};
  onResult: (book: SearchBook, variants: SearchBook[], cover?: string, focusKey?: string) => void =
    (_book: SearchBook, _variants: SearchBook[], _cover?: string, _focusKey?: string): void => {};

  aboutToAppear(): void {
    const view = this.presentation.host.viewState;
    this.sourceFilter = view.category;
    this.mediaFilter = view.contentType;
    this.mounted = true;
    this.presentation.model.temporaryBack = this.temporaryBack;
    this.syncRows();
    this.restorePosition();
  }
  aboutToDisappear(): void {
    this.mounted = false;
    this.rowPress.cancel();
    if (this.presentation.model.temporaryBack === this.temporaryBack) this.presentation.model.temporaryBack = undefined;
    this.coordinator?.setPreparationVisible(false);
  }
  private accepting(): boolean { return this.mounted && this.presented && this.isCurrent() && this.isVisible(); }
  private visibilityChanged(): void {
    if (!this.mounted) return;
    if (this.presented) { this.syncRows(); this.restorePosition(); }
    else { this.panel = 'none'; this.coordinator?.setPreparationVisible(false); }
  }
  private closePanel(): boolean {
    if (!this.accepting() || this.panel === 'none') return false;
    this.panel = 'none';
    return true;
  }
  private syncRows(): void {
    if (!this.mounted || !this.isCurrent()) return;
    const host = this.presentation.host, own = host.viewState;
    this.view = host.presentation();
    const filtered = this.view.results.filter((book: SearchBook): boolean =>
      (this.sourceFilter === '全部' || (this.sourceFilter === '本地') === (book.sourceId === 'local')) &&
      (this.mediaFilter === '全部类型' || (this.mediaFilter === '漫画') === (book.category === 'comic')));
    const rows = groupedSearchResults(filtered, host.shelfMembership() ?? [], this.view.keyword, own.shownKeys);
    own.shownKeys = rows.map((row: SearchResultRow): string => row.key);
    this.latestRows.clear();
    this.data.replaceRows(rows.map((row: SearchResultRow): PaintedResult => {
      const cover = bookCoverDisplayUrl(row.book.coverUrl) ?? row.variants.map((book: SearchBook): string | undefined =>
        bookCoverDisplayUrl(book.coverUrl)).find((url: string | undefined): boolean => url !== undefined);
      const sourceCount = new Set<string>(row.variants.map((book: SearchBook): string => book.sourceId)).size;
      const painted: PaintedResult = {
        row,
        cover,
        renderKey: JSON.stringify([row.key, row.inBookshelf, row.book.sourceId, row.book.sourceName,
          sourceCount, row.book.latestChapterTitle, row.book.title, row.book.author, cover]),
      };
      this.latestRows.set(row.key, painted);
      return painted;
    }));
    this.count = rows.length;
    this.prepareVisible();
  }

  private applyFilter(source: string, media: SearchContentType): void {
    if (!this.accepting()) return;
    this.sourceFilter = source;
    this.mediaFilter = media;
    const own = this.presentation.host.viewState;
    own.category = source;
    own.contentType = media;
    own.shownKeys = [];
    own.anchorIndex = 0;
    this.visibleStart = 0;
    this.visibleEnd = 0;
    this.syncRows();
    if (this.count > 0) this.scroller.scrollToIndex(0);
    const probe = this.presentation.model.verification;
    if (probe?.enabled() === true) {
      const payload: FilterEvidence = { owner: this.presentation.model.currentOwner(), page: own.pageRevision,
        queryRevision: own.revision, category: source, contentType: media, rowCount: this.count };
      probe.emit('search-filter-applied', 'business', payload);
    }
  }
  private restorePosition(): void {
    if (!this.accepting()) return;
    const own = this.presentation.host.viewState;
    const returning = own.takeReturningResult();
    if (returning.length > 0) this.pendingKey = returning;
    const key = this.pendingKey;
    const at = key.length > 0 ? own.shownKeys.indexOf(key) : own.anchorIndex;
    if (this.count <= 0 || at < 0) return;
    const index = Math.min(at, this.count - 1);
    try {
      const ui = this.getUIContext();
      ui.postFrameCallback(new ReaderPostLayoutFrame(ui, (): void => {
        if (!this.accepting() || index >= this.count) return;
        try { this.scroller.scrollToIndex(index, false); } catch (_) { /* Scroller may be retired before post-layout delivery. */ }
        if (key.length > 0) this.focusReturned(key);
      }));
    } catch (_) { /* A detached search list has no active native scroller. */ }
  }
  private focusReturned(key: string): void {
    if (this.pendingKey !== key) return;
    try {
      const ui = this.getUIContext();
      ui.postFrameCallback(new ReaderPostLayoutFrame(ui, (): void => {
        if (!this.accepting() || this.pendingKey !== key) return;
        try {
          ui.getFocusController().requestFocus(this.rowId(key));
        } catch (_) { /* Focus target may wait for List virtualization. */ }
      }));
    } catch (_) { /* Detached search viewport cannot schedule post-layout focus. */ }
  }
  private rowId(key: string): string {
    return `reader-search-result:${this.presentation.host.viewState.revision}:${key}`;
  }
  private onViewport(start: number, end: number): void {
    if (!this.accepting() || start < 0) return;
    this.visibleStart = start;
    this.visibleEnd = end;
    this.presentation.host.viewState.anchorIndex = start;
    this.prepareVisible();
    if (start > 0 && end >= this.count - 2) this.presentation.host.needMoreResults();
  }

  private prepareVisible(): void {
    const coordinator = this.coordinator;
    if (!this.accepting() || coordinator === undefined || this.count === 0) return;
    const groups: SearchBook[][] = [];
    for (let index = this.visibleStart; index < Math.min(this.count, Math.max(this.visibleEnd + 1, this.visibleStart + 3)); index += 1) {
      if (groups.length === 6) break;
      groups.push(this.data.getData(index).row.variants);
    }
    this.presentation.prepareGroups(coordinator, groups, this.panel === 'none');
  }
  private retry(): void {
    if (!this.accepting()) return;
    this.coordinator?.beginSearch();
    this.presentation.host.retry();
  }

  @Builder
  private filterSheetHeader() {
    Text('筛选').fontSize(16).fontWeight(FontWeight.Medium).fontColor(readerAppColor('TOK_INK', this.scheme))
      .padding({ left: 16, right: 16, top: 12, bottom: 8 });
  }

  @Builder
  private filters() {
    Column({ space: 6 }) {
      ReaderOptionGroup({ variant: 'chips', choices: TYPE_CHOICES, selectedId: this.mediaFilter, groupAccessibilityLabel: '内容',
        onSelect: (id: string): void => this.applyFilter(this.sourceFilter, id as SearchContentType) });
      ReaderOptionGroup({ variant: 'chips', choices: SOURCE_CHOICES, selectedId: this.sourceFilter, groupAccessibilityLabel: '来源',
        onSelect: (id: string): void => this.applyFilter(id, this.mediaFilter) });
      ReaderButton({ specId: 'search-secondary', label: '重置',
        onAction: (): void => this.applyFilter('全部', '全部类型') });
    }.width('100%').padding({ left: 16, right: 16, top: 4, bottom: 8 });
  }

  @Builder
  private taskSheetHeader() {
    Text('搜索任务').fontSize(16).fontWeight(FontWeight.Medium).fontColor(readerAppColor('TOK_INK', this.scheme))
      .padding({ left: 16, right: 16, top: 12, bottom: 8 });
  }

  @Builder
  private tasks() {
    Column({ space: 4 }) {
      Text(`已搜索 ${this.view.scanned} / ${this.view.total} 个书源`).fontColor(readerAppColor('TOK_INK', this.scheme));
      if (this.view.failedSourceCount > 0 || this.view.skippedSourceCount > 0) {
        Text(`失败 ${this.view.failedSourceCount} · 跳过 ${this.view.skippedSourceCount}`)
          .fontColor(readerAppColor('TOK_MUTED', this.scheme));
      }
      if (this.view.localFailed) Text('本地书架读取未完成').fontColor(readerAppColor('TOK_MUTED', this.scheme));
      Row({ space: 8 }) {
        ReaderButton({ specId: 'search-secondary', label: this.view.running ? '停止' : '重试',
          actionEnabled: !this.view.retrying || this.view.running,
          onAction: (): void => {
            if (!this.accepting()) return;
            if (this.view.running) { this.presentation.host.stop(); this.coordinator?.endSearch(); }
            else this.retry();
          } });
        ReaderButton({ specId: 'search-secondary', label: '管理书源',
          onAction: (): void => { if (this.accepting()) this.onManageSources(); } });
      };
    }.width('100%').padding({ left: 16, right: 16, top: 4, bottom: 8 });
  }
  @Builder
  private tools() {
    Column() {
      Row({ space: 8 }) {
        Text(`${this.count} 项结果`).fontSize(13).fontColor(readerAppColor('TOK_MUTED', this.scheme));
        Blank();
        ReaderButton({ specId: 'search-secondary', label: '筛选', focusId: 'reader-search-filter',
          onAction: (): void => { if (this.accepting()) this.panel = this.panel === 'filter' ? 'none' : 'filter'; } });
        ReaderButton({ specId: 'search-secondary', label: this.view.running ? '搜索中' : '任务', focusId: 'reader-search-task',
          onAction: (): void => { if (this.accepting()) this.panel = this.panel === 'tasks' ? 'none' : 'tasks'; } });
      }.width('100%');
    }.width('100%').padding({ left: 16, right: 16 }).backgroundColor(readerAppColor('TOK_PAPER', this.scheme))
      .backgroundEffect(isReaderRealtimeBlurEnabled(this.appearance) ? readerFrostedPanelMaterial(this.scheme) : undefined);
  }

  @Builder
  private content() {
    if (this.count > 0) {
      List({ scroller: this.scroller, space: 8 }) {
        LazyForEach(this.data, (item: PaintedResult): void => {
          ListItem() {
            LibrarySearchResultCard({ item, focusId: this.rowId(item.row.key),
              interactive: this.presented, pressed: this.pressedKey === item.row.key,
              onRowAppear: (): void => this.focusReturned(item.row.key),
              onRowFocus: (): void => { if (this.pendingKey === item.row.key) this.pendingKey = ''; },
              observeTouch: (event: TouchEvent): void => { this.rowPress.observe(event, item.row.key, this.accepting()); },
              onSelect: (selected: PaintedResult): void => {
                if (!this.accepting()) return;
                const latest = this.latestRows.get(selected.row.key) ?? selected;
                this.onResult(latest.row.book, latest.row.variants, latest.cover, latest.row.key);
              },
            });
          }
        }, (item: PaintedResult): string => item.renderKey);
        if (this.view.hasMore && !this.view.running && !this.view.stopped) {
          ListItem() {
            ReaderButton({ specId: 'search-retry-progress', label: '加载更多',
              onAction: (): void => { if (this.accepting()) this.presentation.host.needMoreResults(); } });
          }
        }
      }.width('100%').layoutWeight(1).padding({ left: this.expandedLayout ? 24 : 16, right: this.expandedLayout ? 24 : 16, bottom: 16 })
        .onScrollStart((): void => this.rowPress.cancel())
        .onScrollIndex((start: number, end: number): void => this.onViewport(start, end))
        .id(`reader-search-result-list:${this.presentation.host.viewState.revision}`);
    } else {
      ReaderPageState({
        loading: this.view.running, loadingActive: !this.reduceMotion,
        title: this.view.running ? '搜索中' : this.emptyTitle(),
        message: !this.view.running && this.view.kind === 'empty' && !this.filtered() && !this.view.stopped ?
          `已搜索 ${this.view.scanned} 个书源，未找到「${this.view.keyword}」的相关结果` : '',
        actionLabel: this.filtered() ? '重置筛选' : '重试', actionFocusId: 'reader-search-retry',
        secondaryActionLabel: this.filtered() ? '' : '管理书源',
        onAction: (): void => { if (this.filtered()) this.applyFilter('全部', '全部类型'); else this.retry(); },
        onSecondaryAction: (): void => { if (this.accepting()) this.onManageSources(); },
      });
    }
  }

  private filtered(): boolean { return this.sourceFilter !== '全部' || this.mediaFilter !== '全部类型'; }
  private emptyTitle(): string {
    if (this.view.stopped) return '已停止搜索';
    if (this.view.kind === 'error') return '搜索未完成';
    return this.filtered() ? '没有符合筛选条件的结果' : '没有找到相关书籍';
  }

  build() {
    Stack() {
      Column() { this.tools(); this.content(); }
        .width('100%').height('100%').padding({ top: this.headerBottom })
        .backgroundColor(readerAppColor('TOK_PAPER', this.scheme));
      ReaderBottomSheet({
        visible: this.presented && this.panel === 'filter',
        specId: 'search-result-filter',
        nativeId: 'reader-search-sheet:filter',
        scheme: this.scheme,
        reduceMotion: this.reduceMotion,
        hasHeader: true,
        header: (): void => { this.filterSheetHeader(); },
        content: (): void => { this.filters(); },
        onRequestClose: (): void => { this.closePanel(); },
      });
      ReaderBottomSheet({
        visible: this.presented && this.panel === 'tasks',
        specId: 'search-task-status',
        nativeId: 'reader-search-sheet:task',
        scheme: this.scheme,
        reduceMotion: this.reduceMotion,
        hasHeader: true,
        header: (): void => { this.taskSheetHeader(); },
        content: (): void => { this.tasks(); },
        onRequestClose: (): void => { this.closePanel(); },
      });
    }.width('100%').height('100%')
      .hitTestBehavior(this.presented ? HitTestMode.Default : HitTestMode.None)
      .accessibilityLevel(this.presented ? 'auto' : 'no-hide-descendants');
  }
}
