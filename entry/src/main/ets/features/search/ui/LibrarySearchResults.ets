import { LengthMetrics } from '@kit.ArkUI';
import { bookCoverDisplayUrl, bookCoverKindLabel } from '../../../app/library/BookCoverDisplay';
import { isReaderNativeChromeStyle, type ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import type { BookAcquisitionCoordinator } from '../../reading/application/BookAcquisitionCoordinator';
import { ReaderActionAccessibility } from '../../../ui/controls/ReaderActionAccessibility';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderOptionGroup, type ReaderOptionChoice } from '../../../ui/controls/ReaderOptionGroup';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderPostLayoutFrame } from '../../../ui/layout/ReaderPostLayoutFrame';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { ReaderDelayedRowPress, readerAnimatePress } from '../../../ui/foundation/ReaderPressMotion';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import {
  TYPE_SEARCH_RESULT_AUTHOR,
  TYPE_SEARCH_RESULT_CHAPTER,
  TYPE_SEARCH_RESULT_INTRO,
  TYPE_SEARCH_RESULT_TAG,
  TYPE_SEARCH_RESULT_TITLE,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import { NoCoverCover, noCoverGlyph } from '../../../ui/patterns/NoCoverCover';
import { ReaderBottomSheet } from '../../../ui/surfaces/ReaderBottomSheet';
import { ReaderBoundedSurface } from '../../../ui/surfaces/ReaderBoundedSurface';
import { ReaderBoundedSurfaceHeader } from '../../../ui/surfaces/ReaderBoundedSurfaceHeader';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { readerNativeScrolledHeaderSolid, resolveSheetSpec } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import type { SearchSnapshot } from '../application/SearchHost';
import type { SearchBook } from '../application/SearchGateway';
import { LibrarySearchPresentation } from '../presentation/LibrarySearchPresentation';
import { groupedSearchResults, type SearchContentType, type SearchResultRow } from '../presentation/SearchResults';

interface PaintedResult {
  row: SearchResultRow;
  signature: string;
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

interface SearchTagChipParams {
  text: string;
  accent: boolean;
}

@Component
struct LibrarySearchResultCard {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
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

  @Builder
  private tagChip($$: SearchTagChipParams) {
    Text($$.text)
      .fontFamily(TYPE_SEARCH_RESULT_TAG.fontFamily)
      .fontWeight(FontWeight.Medium)
      .fontSize(11).lineHeight('14fp')
      .fontColor(readerAppColor($$.accent ? 'TOK_GREEN' : 'TOK_MUTED', this.scheme))
      .padding({ left: 6, right: 6, top: 2, bottom: 2 })
      .backgroundColor(readerAppColor($$.accent ? 'TOK_PRIMARY_SOFT' : 'TOK_FIELD_SURFACE', this.scheme))
      .borderRadius(6)
      .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
  }

  build() {
    Row({ space: 12 }) {
      Stack() {
        if (this.item.cover !== undefined && !this.coverFailed) {
          Image(this.item.cover).width(60).height(90).borderRadius(6).objectFit(ImageFit.Cover)
            .accessibilityLevel('no').onError((): void => { this.coverFailed = true; });
        } else {
          NoCoverCover({ coverWidth: 60, coverHeight: 90, glyph: noCoverGlyph(this.item.row.book.title),
            author: this.item.row.book.author, kindLabel: bookCoverKindLabel(this.item.row.book.sourceId,
              this.item.row.book.category === 'comic' ? 'manga' : 'text', this.item.row.book.kind), cornerRadius: 6 });
        }
      }
      .width(60).height(90).borderRadius(6).clip(true)
      .border(this.item.cover !== undefined && !this.coverFailed ?
        { width: 0.7, color: readerAppColor('TOK_LINE_STRONG', this.scheme) } : undefined);

      Column({ space: 4 }) {
        Flex({ direction: this.systemFontScale >= 1.6 ? FlexDirection.Column : FlexDirection.Row,
          alignItems: ItemAlign.Start, space: { main: LengthMetrics.vp(6) } }) {
          Text(this.item.row.book.title)
            .flexGrow(this.systemFontScale >= 1.6 ? 0 : 1).flexShrink(1)
            .fontFamily(TYPE_SEARCH_RESULT_TITLE.fontFamily)
            .fontWeight(FontWeight.Bold)
            .fontSize(TYPE_SEARCH_RESULT_TITLE.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_SEARCH_RESULT_TITLE.lineHeightFp, TYPE_SEARCH_RESULT_TITLE.fontSizeFp))
            .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontColor(readerAppColor('TOK_INK', this.scheme));
          if (this.item.row.inBookshelf) {
            Text('已在书架')
              .flexShrink(0)
              .fontFamily(TYPE_SEARCH_RESULT_TAG.fontFamily)
              .fontWeight(FontWeight.Medium)
              .fontSize(11).lineHeight('14fp')
              .fontColor(readerAppColor('TOK_GREEN', this.scheme))
              .backgroundColor(readerAppColor('TOK_PRIMARY_SOFT', this.scheme))
              .borderRadius(6).padding({ left: 6, right: 6, top: 2, bottom: 2 });
          }
        }.width('100%');

        if (this.item.row.book.author.length > 0) {
          Text(this.item.row.book.author)
            .fontFamily(TYPE_SEARCH_RESULT_AUTHOR.fontFamily)
            .fontSize(TYPE_SEARCH_RESULT_AUTHOR.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_SEARCH_RESULT_AUTHOR.lineHeightFp, TYPE_SEARCH_RESULT_AUTHOR.fontSizeFp))
            .fontColor(readerAppColor('TOK_MUTED', this.scheme))
            .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
        }
        if (this.item.row.book.latestChapterTitle !== undefined && this.item.row.book.latestChapterTitle.trim().length > 0) {
          Text(this.item.row.book.category === 'comic' ?
            `最新 · ${this.item.row.book.latestChapterTitle}` : this.item.row.book.latestChapterTitle)
            .fontFamily(TYPE_SEARCH_RESULT_CHAPTER.fontFamily)
            .fontSize(TYPE_SEARCH_RESULT_CHAPTER.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_SEARCH_RESULT_CHAPTER.lineHeightFp, TYPE_SEARCH_RESULT_CHAPTER.fontSizeFp))
            .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontColor(readerAppColor('TOK_MUTED', this.scheme));
        }
        if ((this.item.row.book.intro ?? '').trim().length > 0) {
          Text((this.item.row.book.intro ?? '').trim())
            .fontFamily(TYPE_SEARCH_RESULT_INTRO.fontFamily)
            .fontSize(TYPE_SEARCH_RESULT_INTRO.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_SEARCH_RESULT_INTRO.lineHeightFp, TYPE_SEARCH_RESULT_INTRO.fontSizeFp))
            .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontColor(readerAppColor('TOK_MUTED', this.scheme));
        }
        Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(6), cross: LengthMetrics.vp(4) } }) {
          this.tagChip({ text: this.item.row.book.category === 'comic' ? '漫画' : '小说', accent: false });
          this.tagChip({ text: this.item.row.book.sourceName, accent: this.item.row.book.sourceId !== 'local' });
          if (this.sourceCount() > 1) {
            this.tagChip({ text: `等 ${this.sourceCount()} 个书源`, accent: true });
          }
        }.width('100%').margin({ top: 2 });
      }.layoutWeight(1).alignItems(HorizontalAlign.Start);
    }.width('100%').padding(12).borderRadius(14)
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
      .backgroundColor(readerAppColor(this.pressed ? 'TOK_PRIMARY_SOFT' : 'TOK_CARD_BG', this.scheme))
      .alignItems(VerticalAlign.Top)
      .id(this.focusId).enabled(this.interactive).focusable(true)
      .attributeModifier(new ReaderActionAccessibility(this.item.row.book.title, this.interactive))
      .onAppear(this.onRowAppear).onFocus(this.onRowFocus).onTouch(this.observeTouch)
      .onClick((): void => { if (this.interactive) this.onSelect(this.item); });
  }

  private sourceCount(): number {
    return new Set<string>(this.item.row.variants.map((book: SearchBook): string => book.sourceId)).size;
  }
}

@Component
export struct LibrarySearchResults {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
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
  private restoreRequest = 0;
  private queryRevision = -1;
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
    this.cancelRestore();
    this.rowPress.cancel();
    if (this.presentation.model.temporaryBack === this.temporaryBack) this.presentation.model.temporaryBack = undefined;
    this.coordinator?.setPreparationVisible(false);
  }
  private accepting(): boolean { return this.mounted && this.presented && this.isCurrent() && this.isVisible(); }
  private visibilityChanged(): void {
    if (!this.mounted) return;
    if (this.presented) { this.syncRows(); this.restorePosition(); }
    else { this.cancelRestore(); this.panel = 'none'; this.coordinator?.setPreparationVisible(false); }
  }
  private closePanel(): boolean {
    if (!this.accepting() || this.panel === 'none') return false;
    this.panel = 'none';
    return true;
  }
  private syncRows(): void {
    if (!this.mounted || !this.isCurrent()) return;
    const host = this.presentation.host, own = host.viewState;
    if (this.queryRevision !== own.revision) {
      this.cancelRestore();
      this.queryRevision = own.revision;
    }
    this.view = host.presentation();
    const filtered = this.view.results.filter((book: SearchBook): boolean =>
      (this.sourceFilter === '全部' || (this.sourceFilter === '本地') === (book.sourceId === 'local')) &&
      (this.mediaFilter === '全部类型' || (this.mediaFilter === '漫画') === (book.category === 'comic')));
    const rows = groupedSearchResults(filtered, host.shelfMembership() ?? [], this.view.keyword, own.shownKeys);
    own.updateShownKeys(rows.map((row: SearchResultRow): string => row.key));
    this.latestRows.clear();
    this.data.syncRows(rows.map((row: SearchResultRow): PaintedResult => {
      const cover = bookCoverDisplayUrl(row.book.coverUrl) ?? row.variants.map((book: SearchBook): string | undefined =>
        bookCoverDisplayUrl(book.coverUrl)).find((url: string | undefined): boolean => url !== undefined);
      const sourceCount = new Set<string>(row.variants.map((book: SearchBook): string => book.sourceId)).size;
      const painted: PaintedResult = {
        row,
        cover,
        signature: JSON.stringify([row.inBookshelf, row.book.category, row.book.kind, row.book.intro, row.book.sourceId, row.book.sourceName,
          sourceCount, row.book.latestChapterTitle, row.book.title, row.book.author, cover]),
      };
      this.latestRows.set(row.key, painted);
      return painted;
    }), (item: PaintedResult): string => item.row.key,
      (prev: PaintedResult, next: PaintedResult): boolean => prev.signature !== next.signature);
    this.count = rows.length;
    this.prepareVisible();
  }

  private applyFilter(source: string, media: SearchContentType): void {
    if (!this.accepting()) return;
    this.cancelRestore();
    this.sourceFilter = source;
    this.mediaFilter = media;
    const own = this.presentation.host.viewState;
    own.category = source;
    own.contentType = media;
    own.updateShownKeys([]);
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
  private cancelRestore(): void {
    this.restoreRequest += 1;
    this.pendingKey = '';
  }
  private restoreCurrent(request: number, key: string): boolean {
    return this.accepting() && this.queryRevision === this.presentation.host.viewState.revision &&
      request === this.restoreRequest && this.pendingKey === key;
  }
  private restorePosition(): void {
    if (!this.accepting()) return;
    const own = this.presentation.host.viewState;
    const returning = own.takeReturningResult();
    if (returning.length > 0) this.pendingKey = returning;
    const key = this.pendingKey;
    const request = ++this.restoreRequest;
    const anchor = key.length > 0 ? key : own.anchorIndex > 0 ? own.shownKeys[own.anchorIndex] : undefined;
    if (this.count <= 0) return;
    try {
      const ui = this.getUIContext();
      ui.postFrameCallback(new ReaderPostLayoutFrame(ui, (): void => {
        if (!this.restoreCurrent(request, key)) return;
        const index = anchor === undefined ? 0 : own.shownKeys.indexOf(anchor);
        if (index < 0 || index >= this.count) return;
        try { this.scroller.scrollToIndex(index, false); } catch (_) { /* Scroller may be retired before post-layout delivery. */ }
        if (key.length > 0) this.focusReturned(key);
      }));
    } catch (_) { /* A detached search list has no active native scroller. */ }
  }
  private focusReturned(key: string): void {
    if (this.pendingKey !== key) return;
    const request = this.restoreRequest;
    try {
      const ui = this.getUIContext();
      ui.postFrameCallback(new ReaderPostLayoutFrame(ui, (): void => {
        if (!this.restoreCurrent(request, key)) return;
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
    ReaderBoundedSurfaceHeader({
      specId: 'search-result-filter',
      title: '筛选结果',
      showCloseButton: true,
      onClose: (): void => { this.closePanel(); },
    });
  }

  @Builder
  private filters() {
    Column({ space: 10 }) {
      ReaderOptionGroup({ variant: 'chips', choices: TYPE_CHOICES, selectedId: this.mediaFilter, groupAccessibilityLabel: '内容',
        onSelect: (id: string): void => this.applyFilter(this.sourceFilter, id as SearchContentType) });
      ReaderOptionGroup({ variant: 'chips', choices: SOURCE_CHOICES, selectedId: this.sourceFilter, groupAccessibilityLabel: '来源',
        onSelect: (id: string): void => this.applyFilter(id, this.mediaFilter) });
      ReaderButton({ variant: 'tonal', label: '重置', layout: 'full',
        onAction: (): void => this.applyFilter('全部', '全部类型') });
    }.width('100%').padding({
      left: resolveSheetSpec('search-result-filter').horizontalInset,
      right: resolveSheetSpec('search-result-filter').horizontalInset,
      top: 4,
      bottom: 12,
    });
  }

  @Builder
  private filterSheetSurface() {
    ReaderBoundedSurface({
      specId: 'search-result-filter',
      header: (): void => { this.filterSheetHeader(); },
      actions: (): void => { this.filters(); },
    });
  }

  @Builder
  private taskSheetHeader() {
    ReaderBoundedSurfaceHeader({
      specId: 'search-task-status',
      title: '搜索任务',
      showCloseButton: true,
      onClose: (): void => { this.closePanel(); },
    });
  }

  @Builder
  private tasks() {
    Column({ space: 8 }) {
      Text(`已搜索 ${this.view.scanned} / ${this.view.total} 个书源`)
        .fontFamily(TYPE_SEARCH_RESULT_AUTHOR.fontFamily)
        .fontSize(14).lineHeight('20fp')
        .fontColor(readerAppColor('TOK_INK', this.scheme));
      if (this.view.failedSourceCount > 0 || this.view.skippedSourceCount > 0) {
        Text(`失败 ${this.view.failedSourceCount} · 跳过 ${this.view.skippedSourceCount}`)
          .fontFamily(TYPE_SEARCH_RESULT_AUTHOR.fontFamily)
          .fontSize(12).lineHeight('16fp')
          .fontColor(readerAppColor('TOK_MUTED', this.scheme));
      }
      if (this.view.localFailed) {
        Text('本地书架读取未完成')
          .fontFamily(TYPE_SEARCH_RESULT_AUTHOR.fontFamily)
          .fontSize(12).lineHeight('16fp')
          .fontColor(readerAppColor('TOK_MUTED', this.scheme));
      }
      Row({ space: 8 }) {
        ReaderButton({ variant: 'primary', label: this.view.running ? '停止' : '重试', layout: 'equal',
          actionEnabled: !this.view.retrying || this.view.running,
          onAction: (): void => {
            if (!this.accepting()) return;
            if (this.view.running) { this.presentation.host.stop(); this.coordinator?.endSearch(); }
            else this.retry();
          } });
        ReaderButton({ variant: 'tonal', label: '管理书源', layout: 'equal',
          onAction: (): void => { if (this.accepting()) this.onManageSources(); } });
      }.width('100%').padding({ top: 4 });
    }.width('100%').alignItems(HorizontalAlign.Start).padding({
      left: resolveSheetSpec('search-task-status').horizontalInset,
      right: resolveSheetSpec('search-task-status').horizontalInset,
      top: 4,
      bottom: 12,
    });
  }

  @Builder
  private taskSheetSurface() {
    ReaderBoundedSurface({
      specId: 'search-task-status',
      header: (): void => { this.taskSheetHeader(); },
      actions: (): void => { this.tasks(); },
    });
  }

  @Builder
  private tools() {
    Column() {
      Row({ space: 8 }) {
        Button({ type: ButtonType.Normal, stateEffect: false }) {
          Row({ space: 4 }) {
            Text(this.view.running ?
              `正在搜索 · ${this.view.scanned}/${this.view.total} 个书源` :
              `找到 ${this.count} 本 · 已搜索 ${this.view.scanned}/${this.view.total} 个书源`)
              .fontFamily(TYPE_SEARCH_RESULT_TAG.fontFamily)
              .fontSize(12).lineHeight('16fp')
              .fontColor(readerAppColor('TOK_MUTED', this.scheme))
              .layoutWeight(1).maxLines(this.systemFontScale >= 1.6 ? 2 : 1)
              .textOverflow({ overflow: TextOverflow.Ellipsis });
            ReaderSymbolIcon({
              symbol: readerUiSymbol('chevronRight'),
              iconSize: 10,
              iconColor: readerAppColor('TOK_MUTED', this.scheme),
            });
          }.width('100%').alignItems(VerticalAlign.Center);
        }
        .layoutWeight(1)
        .constraintSize({ minHeight: 44 })
        .padding(0)
        .backgroundColor(Color.Transparent)
        .id('reader-search-task')
        .accessibilityText(`查看搜索任务详情，已搜索 ${this.view.scanned} / ${this.view.total} 个书源，找到 ${this.count} 本`)
        .onClick((): void => { if (this.accepting()) this.panel = this.panel === 'tasks' ? 'none' : 'tasks'; });

        Button({ type: ButtonType.Circle, stateEffect: false }) {
          ReaderSymbolIcon({
            symbol: readerUiSymbol('filter'),
            iconSize: 16,
            iconColor: readerAppColor(this.panel === 'filter' || this.filtered() ? 'TOK_PRIMARY_DARK' : 'TOK_INK', this.scheme),
          });
        }
        .width(34).height(34).padding(0).borderRadius(17)
        .responseRegion({ x: -5, y: -5, width: 44, height: 44 })
        .border({ width: TOK_BORDER_W, color: readerAppColor(this.filtered() ? 'TOK_PRIMARY_BORDER' : 'TOK_LINE', this.scheme) })
        .attributeModifier(new ReaderPressFeedback(
          readerAppColor(this.filtered() ? 'TOK_PRIMARY_SOFT' : 'TOK_CARD_BG', this.scheme),
          this.scheme, 17, 17, this.accepting()))
        .id('reader-search-filter')
        .accessibilityText('筛选结果')
        .onClick((): void => { if (this.accepting()) this.panel = this.panel === 'filter' ? 'none' : 'filter'; });
      }.width('100%').alignItems(VerticalAlign.Center);
    }.width('100%')
      .padding({ left: this.expandedLayout ? 24 : 16, right: this.expandedLayout ? 24 : 16, top: 8, bottom: 10 })
      .margin({ bottom: 8 })
      .border({ width: { bottom: TOK_BORDER_W }, color: readerAppColor('TOK_LINE', this.scheme) })
      .backgroundColor(isReaderNativeChromeStyle(this.appearance)
        ? readerNativeScrolledHeaderSolid(this.scheme) : readerAppColor('TOK_PAPER', this.scheme));
  }

  @Builder
  private content() {
    if (this.count > 0) {
      List({ scroller: this.scroller, space: 10 }) {
        LazyForEach(this.data, (item: PaintedResult): void => {
          ListItem() {
            Column() {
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
            }.padding({ left: this.expandedLayout ? 5 : 0, right: this.expandedLayout ? 5 : 0 });
          }
        }, (item: PaintedResult): string => this.data.renderKey(item));
        if (this.view.hasMore && !this.view.running && !this.view.stopped) {
          ListItem() {
            ReaderButton({ specId: 'search-retry-progress', label: '加载更多',
              onAction: (): void => { if (this.accepting()) this.presentation.host.needMoreResults(); } });
          }
        }
      }.lanes(this.expandedLayout ? 2 : 1).width('100%').layoutWeight(1)
        .padding({ left: this.expandedLayout ? 19 : 16, right: this.expandedLayout ? 19 : 16, bottom: 16 })
        .maintainVisibleContentPosition(true)
        .onScrollStart((): void => this.rowPress.cancel())
        .onWillStartDragging((): void => this.cancelRestore())
        .onWillScroll((_offset: number, _state: ScrollState, source: ScrollSource): void => {
          if (source === ScrollSource.DRAG || source === ScrollSource.FLING || source === ScrollSource.OTHER_USER_INPUT ||
            source === ScrollSource.SCROLL_BAR || source === ScrollSource.SCROLL_BAR_FLING) this.cancelRestore();
        })
        .onScrollIndex((start: number, end: number): void => this.onViewport(start, end))
        .id(`reader-search-result-list:${this.presentation.host.viewState.revision}`);
    } else {
      Column() {
        Column() {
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
        .width('100%')
        .padding(16)
        .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
        .borderRadius(14);
      }.width('100%').layoutWeight(1).padding({ left: this.expandedLayout ? 24 : 16, right: this.expandedLayout ? 24 : 16, top: 12 });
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
        surfaceWidth: resolveSheetSpec('search-result-filter').maxWidth,
        nativeId: 'reader-search-sheet:filter',
        scheme: this.scheme,
        reduceMotion: this.reduceMotion,
        content: (): void => { this.filterSheetSurface(); },
        onRequestClose: (): void => { this.closePanel(); },
      });
      ReaderBottomSheet({
        visible: this.presented && this.panel === 'tasks',
        specId: 'search-task-status',
        surfaceWidth: resolveSheetSpec('search-task-status').maxWidth,
        nativeId: 'reader-search-sheet:task',
        scheme: this.scheme,
        reduceMotion: this.reduceMotion,
        content: (): void => { this.taskSheetSurface(); },
        onRequestClose: (): void => { this.closePanel(); },
      });
    }.width('100%').height('100%')
      .hitTestBehavior(this.presented ? HitTestMode.Default : HitTestMode.None)
      .accessibilityLevel(this.presented ? 'auto' : 'no-hide-descendants');
  }
}
