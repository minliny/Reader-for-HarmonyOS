import { LengthMetrics } from '@kit.ArkUI';
import { bookCoverKindLabel } from '../../../app/library/BookCoverDisplay';
import { BookCoverFailureCache } from '../../../app/library/BookCoverFailureCache';
import type { BookAcquisitionCoordinator } from '../../reading/application/BookAcquisitionCoordinator';
import { ReaderActionAccessibility, readerUnionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderOptionGroup, type ReaderOptionChoice } from '../../../ui/controls/ReaderOptionGroup';
import { MESSAGE_ACTION } from '../../../ui/foundation/ReaderMessageStyle';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderPostLayoutFrame } from '../../../ui/layout/ReaderPostLayoutFrame';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { ReaderDelayedRowPress, readerAnimatePress, readerPressAnimation, readerPressOpacity, readerPressScale } from '../../../ui/foundation/ReaderPressMotion';
import { readerMotionAnimateParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import {
  SEARCH_FILTER_AXIS_GAP, SEARCH_FILTER_AXIS_LABEL_WIDTH, SEARCH_FILTER_CARD_GAP, SEARCH_FILTER_CARD_PADDING,
  SEARCH_FILTER_LABEL_GAP, SEARCH_PROGRESS_BAR_HEIGHT, SEARCH_RESULTS_LIST_GAP, SEARCH_RESULTS_TAIL_IDLE,
  SEARCH_RESULT_CARD_PADDING, SEARCH_RESULT_COVER_HEIGHT, SEARCH_TOOLS_GAP, SearchFilterCounts,
  SearchFilterOpening, SearchResultListLayout, buildSearchFilterSourceChoices, buildSearchFilterTypeChoices,
  searchFilterAxisChipsWidth, searchFilterAxisInline, searchFilterBudgetSourceChoices, searchFilterBudgetTypeChoices,
  searchFilterContentWidth, searchFilterInset, searchFiltersFitInline, searchFilterSummary,
  searchResultsContentEndOffset, searchResultsContentStartOffset,
} from '../presentation/SearchFilterLayout';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import {
  TYPE_SHELF_FILTER_LABEL,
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
import { resolveSheetSpec } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import type { SearchContentType, SearchSnapshot } from '../application/SearchHost';
import type { SearchBook } from '../application/SearchGateway';
import {
  LibrarySearchPresentation, projectSearchResultsStatus, type SearchResultsStatusProjection,
} from '../presentation/LibrarySearchPresentation';
import { groupedSearchResults, resolveSearchRowCoverUrl, type SearchResultRow } from '../presentation/SearchResults';
import {
  SEARCH_RESULT_COLUMN_GAP,
  SEARCH_RESULT_SOURCE_MARGIN_TOP,
  SEARCH_RESULT_STACKED_FONT_SCALE,
  SEARCH_RESULT_TAG_COLUMN_GAP,
  resolveSearchResultRowSlots,
  type SearchResultRowSlots,
} from '../presentation/SearchResultRowLayout';

type SearchResultAction = 'reset' | 'retry' | 'sources' | 'more';

interface PaintedResult {
  row: SearchResultRow;
  sourceCount: number;
  intro: string;
  renderKey: string;
  renderRevision: number;
  cover: string | undefined;
}

function countUniqueSearchSources(variants: readonly SearchBook[]): number {
  if (variants.length <= 1) return variants.length;
  const first = variants[0].sourceId;
  let seenDistinct = false;
  for (let i = 1; i < variants.length; i += 1) {
    if (variants[i].sourceId !== first) {
      seenDistinct = true;
      break;
    }
  }
  if (!seenDistinct) return 1;
  const unique = new Set<string>();
  for (const book of variants) unique.add(book.sourceId);
  return unique.size;
}

function samePaintedResult(prev: PaintedResult, row: SearchResultRow, sourceCount: number, intro: string,
  cover: string | undefined): boolean {
  return prev.row.inBookshelf === row.inBookshelf &&
    prev.row.book.category === row.book.category &&
    prev.row.book.kind === row.book.kind &&
    prev.intro === intro &&
    prev.row.book.sourceId === row.book.sourceId &&
    prev.row.book.sourceName === row.book.sourceName &&
    prev.sourceCount === sourceCount &&
    prev.row.book.latestChapterTitle === row.book.latestChapterTitle &&
    prev.row.book.title === row.book.title &&
    prev.row.book.author === row.book.author &&
    prev.cover === cover;
}

interface FilterEvidence {
  owner: number;
  page: number;
  queryRevision: number;
  category: string;
  contentType: SearchContentType;
  rowCount: number;
}

interface ResultLine {
  items: PaintedResult[];
  key: string;
  rowKeys: string;
}

interface SearchViewport {
  width: number;
  height: number;
}

interface FilterAxisParams {
  opening: SearchFilterOpening;
  kind: 'type' | 'source';
  horizontalAxis: boolean;
  surfaceContext: 'card' | 'paper';
}

interface FilterSectionParams {
  opening: SearchFilterOpening;
  horizontalAxis: boolean;
  surfaceContext: 'card' | 'paper';
}

interface FilterLabelParams {
  label: string;
  labelWidth: number;
}

interface SearchResultActionParams {
  action: SearchResultAction;
  label: string;
  focusId: string;
}

@Component
struct LibrarySearchResultCard {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @Prop item: PaintedResult;
  @Prop interactive: boolean = true;
  @Prop pressed: boolean = false;
  @Prop reduceMotion: boolean = false;
  @Prop focusId: string = '';
  @State private coverFailed: boolean = false;
  onSelect: (item: PaintedResult) => void = (_item: PaintedResult): void => {};
  onCoverError: (url: string) => void = (_url: string): void => {};
  onRowAppear: () => void = (): void => {};
  onRowFocus: () => void = (): void => {};
  observeTouch: (event: TouchEvent) => void = (_event: TouchEvent): void => {};

  private hasCover(): boolean {
    return this.item.cover !== undefined && !this.coverFailed;
  }

  private stacksMetadata(): boolean {
    return this.systemFontScale >= SEARCH_RESULT_STACKED_FONT_SCALE;
  }

  private rowSlots(): SearchResultRowSlots {
    return resolveSearchResultRowSlots({
      systemFontScale: this.systemFontScale,
      inBookshelf: this.item.row.inBookshelf,
      title: this.item.row.book.title,
      intro: this.item.intro,
      chapter: this.item.row.book.latestChapterTitle ?? '',
      sourceCount: this.item.sourceCount,
    });
  }

  build() {
    Row({ space: 12 }) {
      Stack() {
        if (this.hasCover()) {
          Image(this.item.cover ?? '').width(60).height(84).borderRadius(6).objectFit(ImageFit.Cover)
            .autoResize(true).sourceSize({ width: 60, height: 84 })
            .accessibilityLevel('no').onError((): void => {
              this.coverFailed = true;
              if (this.item.cover !== undefined) this.onCoverError(this.item.cover);
            });
        } else {
          NoCoverCover({ coverWidth: 60, coverHeight: 84, glyph: noCoverGlyph(this.item.row.book.title),
            author: this.item.row.book.author, kindLabel: bookCoverKindLabel(this.item.row.book.sourceId,
              this.item.row.book.category === 'comic' ? 'manga' : 'text', this.item.row.book.kind), cornerRadius: 6 });
        }
      }
      .width(60).height(84).borderRadius(6).clip(true)
      .backgroundColor(readerAppColor(this.hasCover() ? 'app.cover.placeholder' : 'TOK_META_BG', this.scheme))
      .border(this.hasCover() ?
        { width: 0.7, color: readerAppColor('TOK_LINE_STRONG', this.scheme) } : undefined);

      Column({ space: SEARCH_RESULT_COLUMN_GAP }) {
        Flex({ direction: this.stacksMetadata() ? FlexDirection.Column : FlexDirection.Row,
          alignItems: ItemAlign.Start, space: { main: LengthMetrics.vp(SEARCH_RESULT_TAG_COLUMN_GAP) } }) {
          Text(this.item.row.book.title)
            .flexGrow(this.stacksMetadata() ? 0 : 1).flexShrink(1)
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
              .fontSize(TYPE_SEARCH_RESULT_TAG.fontSizeFp)
              .lineHeight(readerLineHeightFp(TYPE_SEARCH_RESULT_TAG.lineHeightFp, TYPE_SEARCH_RESULT_TAG.fontSizeFp))
              .fontColor(readerAppColor('TOK_GREEN', this.scheme))
              .backgroundColor(readerAppColor('TOK_PRIMARY_SOFT', this.scheme))
              .borderRadius(6).padding({ left: 6, right: 6, top: 2, bottom: 2 });
          }
        }.width('100%').constraintSize({ minHeight: this.rowSlots().titleSlotHeight });

        Text(this.authorLine())
          .fontFamily(TYPE_SEARCH_RESULT_AUTHOR.fontFamily)
          .fontSize(TYPE_SEARCH_RESULT_AUTHOR.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_SEARCH_RESULT_AUTHOR.lineHeightFp, TYPE_SEARCH_RESULT_AUTHOR.fontSizeFp))
          .fontColor(readerAppColor('TOK_MUTED', this.scheme))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          .constraintSize({ minHeight: this.rowSlots().authorSlotHeight });

        Column() {
          if (this.excerptText().length > 0) {
            Text(this.excerptText())
              .fontFamily(this.item.intro.length > 0 ? TYPE_SEARCH_RESULT_INTRO.fontFamily : TYPE_SEARCH_RESULT_CHAPTER.fontFamily)
              .fontSize(this.item.intro.length > 0 ? TYPE_SEARCH_RESULT_INTRO.fontSizeFp : TYPE_SEARCH_RESULT_CHAPTER.fontSizeFp)
              .lineHeight(this.item.intro.length > 0
                ? readerLineHeightFp(TYPE_SEARCH_RESULT_INTRO.lineHeightFp, TYPE_SEARCH_RESULT_INTRO.fontSizeFp)
                : readerLineHeightFp(TYPE_SEARCH_RESULT_CHAPTER.lineHeightFp, TYPE_SEARCH_RESULT_CHAPTER.fontSizeFp))
              .maxLines(this.item.intro.length > 0 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis })
              .fontColor(readerAppColor('TOK_MUTED', this.scheme));
          }
        }.width('100%').alignItems(HorizontalAlign.Start)
          .constraintSize({ minHeight: this.rowSlots().excerptSlotHeight });

        Flex({ direction: this.stacksMetadata() ? FlexDirection.Column : FlexDirection.Row,
          alignItems: this.stacksMetadata() ? ItemAlign.Start : ItemAlign.Center,
          space: { main: LengthMetrics.vp(SEARCH_RESULT_TAG_COLUMN_GAP) } }) {
          Text(this.item.row.book.sourceName)
            .flexShrink(this.stacksMetadata() ? 0 : 1)
            .fontFamily(TYPE_SEARCH_RESULT_TAG.fontFamily)
            .fontWeight(TYPE_SEARCH_RESULT_TAG.fontWeight)
            .fontSize(TYPE_SEARCH_RESULT_TAG.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_SEARCH_RESULT_TAG.lineHeightFp, TYPE_SEARCH_RESULT_TAG.fontSizeFp))
            .fontColor(readerAppColor('TOK_MUTED', this.scheme))
            .padding({ left: 6, right: 6, top: 2, bottom: 2 })
            .backgroundColor(readerAppColor(this.scheme === 'night' ? 'TOK_SURFACE_ELEVATED' : 'TOK_FIELD_SURFACE', this.scheme))
            .borderRadius(6)
            .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
            .constraintSize({ minWidth: 0,
              maxWidth: !this.stacksMetadata() && this.item.sourceCount > 1 ? '68%' : '100%' });
          if (this.item.sourceCount > 1) {
            Text(`等 ${this.item.sourceCount} 个书源`)
              .flexShrink(0)
              .constraintSize({ maxWidth: this.stacksMetadata() ? '100%' : '60%' })
              .fontFamily(TYPE_SEARCH_RESULT_TAG.fontFamily)
              .fontWeight(FontWeight.Regular)
              .fontSize(TYPE_SEARCH_RESULT_TAG.fontSizeFp)
              .lineHeight(readerLineHeightFp(TYPE_SEARCH_RESULT_TAG.lineHeightFp, TYPE_SEARCH_RESULT_TAG.fontSizeFp))
              .fontColor(readerAppColor('TOK_MUTED', this.scheme))
              .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
          }
        }.width('100%').margin({ top: SEARCH_RESULT_SOURCE_MARGIN_TOP })
          .constraintSize({ minHeight: this.rowSlots().sourceRowHeight });
      }.layoutWeight(1).alignItems(HorizontalAlign.Start)
        .constraintSize({ minHeight: this.rowSlots().contentHeight });
    }.width('100%').padding(SEARCH_RESULT_CARD_PADDING).borderRadius(14)
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
      .scale(readerPressScale(this.pressed, this.reduceMotion))
      .opacity(readerPressOpacity(this.pressed, this.reduceMotion))
      .alignItems(VerticalAlign.Top)
      .id(this.focusId).enabled(this.interactive).focusable(true)
      .attributeModifier(new ReaderActionAccessibility(this.item.row.book.title, this.interactive, false, true,
        new ReaderPressFeedback(readerAppColor('TOK_CARD_BG', this.scheme), this.scheme, 14, 14,
          this.interactive, this.pressed, false)))
      .onAppear(this.onRowAppear).onFocus(this.onRowFocus).onTouch(this.observeTouch)
      .onClick((): void => { if (this.interactive) this.onSelect(this.item); });
  }

  private authorLine(): string {
    const media = this.item.row.book.category === 'comic' ? '漫画' : '小说';
    const author = this.item.row.book.author.trim();
    return author.length > 0 ? `${author} · ${media}` : media;
  }

  private excerptText(): string {
    const intro = this.item.intro;
    if (intro.length > 0) return intro;
    const chapter = (this.item.row.book.latestChapterTitle ?? '').trim();
    return chapter.length > 0 ? `最新 · ${chapter}` : '';
  }
}

@Component
export struct LibrarySearchResults {
  @StorageProp('readerSystemFontScale') @Watch('filterLayoutChanged') private systemFontScale: number = 1;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerAppForeground') private appForeground: boolean = true;
  @ObjectLink presentation: LibrarySearchPresentation;
  @Prop @Watch('visibilityChanged') presented: boolean = true;
  @Prop @Watch('syncRows') publicationRevision: number = 0;
  @Prop @Watch('filterLayoutChanged') headerBottom: number = 56;
  @Prop reduceMotion: boolean = false;
  @Prop @Watch('layoutChanged') expandedLayout: boolean = false;
  @State @Watch('filterLayoutChanged') private viewport: SearchViewport = { width: 0, height: 0 };
  @State private counts: SearchFilterCounts = new SearchFilterCounts();
  @State private view: SearchSnapshot = { kind: 'idle', keyword: '', results: [], running: false,
    retrying: false, stopped: false, scanned: 0, total: 0, failedSourceCount: 0, skippedSourceCount: 0,
    hasMore: false, localFailed: false, sourcesFailed: false };
  @State private count: number = 0;
  @State private sourceFilter: string = '全部';
  @State private mediaFilter: SearchContentType = '全部类型';
  @State private filterOpening: SearchFilterOpening = new SearchFilterOpening(0, false);
  @State @Watch('panelChanged') private panel: 'none' | 'filter' | 'tasks' = 'none';
  private readonly data: ReaderArrayDataSource<ResultLine> = new ReaderArrayDataSource<ResultLine>();
  private layout = new SearchResultListLayout(false);
  private restoreRequest = 0;
  private queryRevision = -1;
  private readonly latestRows: Map<string, PaintedResult> = new Map<string, PaintedResult>();
  private readonly scroller: Scroller = new Scroller();
  @State private pressedKey: string = '';
  private readonly rowPress: ReaderDelayedRowPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.pressedKey = key; });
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
    this.layout = new SearchResultListLayout(this.expandedLayout);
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
    else {
      this.rowPress.cancel();
      this.cancelRestore();
      this.panel = 'none';
      this.coordinator?.setPreparationVisible(false);
    }
  }
  private closePanel(): boolean {
    if (!this.accepting() || this.panel === 'none') return false;
    this.setPanel('none');
    return true;
  }

  private layoutChanged(): void {
    const own = this.presentation.host.viewState;
    const anchor = own.anchorIndex > 0 ? own.shownKeys[own.anchorIndex] : undefined;
    this.layout = new SearchResultListLayout(this.expandedLayout);
    this.syncRows();
    this.restorePosition(anchor);
    this.filterLayoutChanged();
  }

  private inlineFilterChipsWidth(): number {
    const contentWidth = searchFilterContentWidth(this.viewport.width, this.expandedLayout, TOK_BORDER_W);
    return Math.max(0, searchFilterAxisChipsWidth(contentWidth, this.systemFontScale));
  }

  private sheetFilterFormWidth(): number {
    const spec = resolveSheetSpec('search-result-filter');
    const sheetWidth = this.viewport.width > 0 ? Math.min(spec.maxWidth, this.viewport.width) : spec.maxWidth;
    return Math.max(0, sheetWidth - 2 * spec.horizontalInset);
  }

  private inlineFilterAxis(): boolean {
    const contentWidth = searchFilterContentWidth(this.viewport.width, this.expandedLayout, TOK_BORDER_W);
    return searchFilterAxisInline(contentWidth, this.systemFontScale, this.typeChoices(), this.sourceChoices(),
      searchFilterBudgetTypeChoices(), searchFilterBudgetSourceChoices());
  }

  private inlineFilters(): boolean {
    const width = searchFilterContentWidth(this.viewport.width, this.expandedLayout, TOK_BORDER_W);
    return searchFiltersFitInline(width, this.viewport.height - this.headerBottom, this.systemFontScale,
      this.typeChoices(), this.sourceChoices(), TOK_BORDER_W,
      searchFilterBudgetTypeChoices(), searchFilterBudgetSourceChoices());
  }

  private panelChanged(): void {
    if (this.panel === 'filter') this.filterOpening = new SearchFilterOpening(this.filterOpening.generation + 1, this.inlineFilters());
    this.prepareVisible();
  }

  private filterLayoutChanged(): void {
    if (this.panel !== 'filter') return;
    const opening = this.filterOpening.fit(this.inlineFilters());
    if (opening === this.filterOpening) return;
    this.rowPress.cancel();
    this.filterOpening = opening;
    this.prepareVisible();
  }

  private filterCurrent(opening: SearchFilterOpening): boolean {
    return this.accepting() && opening.accepts(this.panel === 'filter', this.filterOpening, this.inlineFilters());
  }

  private canReset(opening: SearchFilterOpening): boolean {
    return this.filtered() && this.filterCurrent(opening);
  }

  private resetFilters(opening: SearchFilterOpening): void {
    if (this.canReset(opening)) this.applyFilter('全部', '全部类型');
  }

  private setPanel(next: 'none' | 'filter' | 'tasks'): void {
    if (!this.accepting() || next === this.panel) return;
    this.rowPress.cancelActive();
    if (this.reduceMotion || !this.inlineFilters() || (next !== 'filter' && this.panel !== 'filter')) {
      this.panel = next;
      return;
    }
    try {
      this.getUIContext().animateTo(readerMotionAnimateParam('search.filters.toggle', false),
        (): void => { this.panel = next; });
    } catch (_) { this.panel = next; }
  }

  private filterTransition(): TransitionEffect {
    const effect = this.reduceMotion ? TransitionEffect.OPACITY :
      TransitionEffect.OPACITY.combine(TransitionEffect.translate({ y: -8 }));
    return effect.animation(readerMotionAnimateParam('search.filters.toggle', this.reduceMotion));
  }

  private syncRows(): void {
    if (!this.mounted || !this.presented || !this.isCurrent()) return;
    const host = this.presentation.host, own = host.viewState;
    if (this.queryRevision !== own.revision) {
      this.cancelRestore();
      this.queryRevision = own.revision;
    }
    this.view = host.presentation();
    const counts = new SearchFilterCounts();
    const rows = groupedSearchResults(this.view.results, host.shelfMembership() ?? [], this.view.keyword, own.shownKeys)
      .filter((row: SearchResultRow): boolean =>
        counts.include(row.book.sourceId, row.book.category === 'comic', this.sourceFilter, this.mediaFilter));
    own.updateShownKeys(rows.map((row: SearchResultRow): string => row.key));
    const previousRows = new Map<string, PaintedResult>(this.latestRows);
    this.latestRows.clear();
    const failedCovers = new Set<string>(BookCoverFailureCache.snapshotUrls());
    const items = rows.map((row: SearchResultRow): PaintedResult => {
      const cover = resolveSearchRowCoverUrl(row, failedCovers);
      const sourceCount = countUniqueSearchSources(row.variants);
      const intro = (row.book.intro ?? '').trim();
      const prev = previousRows.get(row.key);
      const unchanged = prev !== undefined && samePaintedResult(prev, row, sourceCount, intro, cover);
      const renderRevision = prev === undefined ? 1 : (unchanged ? prev.renderRevision : prev.renderRevision + 1);
      const renderKey = unchanged ? prev.renderKey : `${row.key}#${renderRevision}`;
      const painted: PaintedResult = {
        row,
        cover,
        sourceCount,
        intro,
        renderKey,
        renderRevision,
      };
      this.latestRows.set(row.key, painted);
      return painted;
    });
    const lines: ResultLine[] = [];
    for (let at = 0; at < items.length; at += this.layout.columns) {
      const cells = items.slice(at, at + this.layout.columns);
      let rowKeys = cells[0].row.key;
      for (let i = 1; i < cells.length; i += 1) {
        rowKeys += '\u0000' + cells[i].row.key;
      }
      lines.push(this.buildResultLine(cells, rowKeys));
    }
    this.data.syncRows(lines, (line: ResultLine): string => line.rowKeys,
      (prev: ResultLine, next: ResultLine): boolean => prev.key !== next.key);
    this.count = rows.length;
    this.counts = counts;
    this.prepareVisible();
  }

  private buildResultLine(items: PaintedResult[], rowKeys: string): ResultLine {
    let key = items[0].renderKey;
    for (let i = 1; i < items.length; i += 1) {
      key += '\u0000' + items[i].renderKey;
    }
    return { items, rowKeys, key };
  }

  private recordCoverFailure(url: string): void {
    if (url.length === 0) return;
    const failedCovers = new Set<string>(BookCoverFailureCache.recordFailure(url));
    if (!this.mounted || !this.presented || !this.isCurrent()) return;
    const count = this.data.totalCount();
    if (count === 0) return;
    let changed = false;
    const nextLines: ResultLine[] = [];
    for (let lineIndex = 0; lineIndex < count; lineIndex += 1) {
      const line = this.data.getData(lineIndex);
      let lineChanged = false;
      const nextItems = line.items.map((item: PaintedResult): PaintedResult => {
        if (item.cover !== url) return item;
        const nextCover = resolveSearchRowCoverUrl(item.row, failedCovers);
        if (nextCover === item.cover) return item;
        const nextRevision = item.renderRevision + 1;
        const updated: PaintedResult = {
          row: item.row,
          sourceCount: item.sourceCount,
          intro: item.intro,
          renderKey: `${item.row.key}#${nextRevision}`,
          renderRevision: nextRevision,
          cover: nextCover,
        };
        this.latestRows.set(item.row.key, updated);
        lineChanged = true;
        return updated;
      });
      if (!lineChanged) {
        nextLines.push(line);
        continue;
      }
      changed = true;
      nextLines.push(this.buildResultLine(nextItems, line.rowKeys));
    }
    if (!changed) return;
    this.data.syncRows(nextLines, (line: ResultLine): string => line.rowKeys,
      (prev: ResultLine, next: ResultLine): boolean => prev.key !== next.key);
    this.prepareVisible();
  }

  private applyFilter(source: string, media: SearchContentType): void {
    if (!this.accepting()) return;
    this.rowPress.cancelActive();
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
    if (this.count > 0) this.restorePosition();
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
  private restorePosition(layoutAnchor?: string): void {
    if (!this.accepting()) return;
    const own = this.presentation.host.viewState;
    const returning = own.takeReturningResult();
    if (returning.length > 0) this.pendingKey = returning;
    const key = this.pendingKey;
    const request = ++this.restoreRequest;
    const anchor = key.length > 0 ? key : layoutAnchor ?? (own.anchorIndex > 0 ? own.shownKeys[own.anchorIndex] : undefined);
    if (this.count <= 0) return;
    try {
      const ui = this.getUIContext();
      ui.postFrameCallback(new ReaderPostLayoutFrame(ui, (): void => {
        if (!this.restoreCurrent(request, key)) return;
        if (anchor === undefined) {
          try { this.scroller.scrollToIndex(0, false); } catch (_) { /* Scroller may be retired before post-layout delivery. */ }
          return;
        }
        const itemIndex = own.shownKeys.indexOf(anchor);
        if (itemIndex < 0 || itemIndex >= this.count) return;
        const listIndex = this.layout.listIndex(itemIndex);
        try { this.scroller.scrollToIndex(listIndex, false); } catch (_) { /* Scroller may be retired before post-layout delivery. */ }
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
    if (!this.accepting() || start < 0 || this.count === 0 || end < 1) return;
    start = Math.min(this.count - 1, this.layout.firstItem(start));
    end = this.layout.lastItem(end, this.count);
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
      const line = this.data.getData(Math.floor(index / this.layout.columns));
      groups.push(line.items[index % this.layout.columns].row.variants);
    }
    this.presentation.prepareGroups(coordinator, groups,
      this.panel === 'none' || (this.panel === 'filter' && this.inlineFilters()));
  }
  private retry(): void {
    if (!this.accepting()) return;
    this.coordinator?.beginSearch();
    this.presentation.retryOrResearch();
  }

  private resultsStatus(): SearchResultsStatusProjection {
    return projectSearchResultsStatus(this.view, this.count);
  }

  private onlineSourceRecoveryEnabled(): boolean {
    return this.accepting() && !this.view.running &&
      (this.panel === 'none' || (this.panel === 'filter' && this.inlineFilters()));
  }

  private canRecoverOnlineSources(expectedRevision: number): boolean {
    return this.onlineSourceRecoveryEnabled() && expectedRevision === this.presentation.host.viewState.revision;
  }

  private typeChoices(): ReaderOptionChoice[] {
    return buildSearchFilterTypeChoices(this.counts);
  }
  private sourceChoices(): ReaderOptionChoice[] {
    return buildSearchFilterSourceChoices(this.counts, 'reader-search-filter-online');
  }
  private statusSummaryText(): string {
    return this.resultsStatus().summaryText;
  }

  @Builder
  private filterSheetHeader(opening: SearchFilterOpening) {
    ReaderBoundedSurfaceHeader({
      specId: 'search-result-filter',
      title: '筛选结果',
      showCloseButton: true,
      onClose: (): void => { if (this.filterCurrent(opening)) this.closePanel(); },
    });
  }

  @Builder
  private filterAxisOptions($$: FilterAxisParams) {
    ReaderOptionGroup({
      variant: 'chips',
      compact: true,
      surfaceContext: $$.surfaceContext,
      scrollPress: this.rowPress,
      scrollPressedKey: this.pressedKey,
      choices: $$.kind === 'type' ? this.typeChoices() : this.sourceChoices(),
      selectedId: $$.kind === 'type' ? this.mediaFilter : this.sourceFilter,
      availableWidth: $$.surfaceContext === 'paper'
        ? this.sheetFilterFormWidth()
        : ($$.horizontalAxis
          ? this.inlineFilterChipsWidth()
          : Math.max(0, searchFilterContentWidth(this.viewport.width, this.expandedLayout, TOK_BORDER_W))),
      idPrefix: $$.kind === 'type' ? 'reader-search-filter-type' : 'reader-search-filter-source',
      groupAccessibilityLabel: $$.kind === 'type' ? '类型' : '来源',
      actionEnabled: this.filterCurrent($$.opening),
      onSelect: (id: string): void => {
        if (!this.filterCurrent($$.opening)) return;
        if ($$.kind === 'type') this.applyFilter(this.sourceFilter, id as SearchContentType);
        else this.applyFilter(id, this.mediaFilter);
      },
    });
  }

  @Builder
  private filterAxisRow($$: FilterAxisParams) {
    if ($$.horizontalAxis) {
      Row({ space: SEARCH_FILTER_AXIS_GAP }) {
        this.filterLabel({
          label: $$.kind === 'type' ? '类型' : '来源',
          labelWidth: Math.ceil(SEARCH_FILTER_AXIS_LABEL_WIDTH * Math.max(1, this.systemFontScale)),
        });
        Column() {
          this.filterAxisOptions($$);
        }.layoutWeight(1).alignItems(HorizontalAlign.Start);
      }.width('100%').alignItems(VerticalAlign.Center);
    } else {
      Column({ space: SEARCH_FILTER_LABEL_GAP }) {
        this.filterLabel({ label: $$.kind === 'type' ? '类型' : '来源', labelWidth: 0 });
        this.filterAxisOptions($$);
      }.width('100%').alignItems(HorizontalAlign.Start);
    }
  }

  @Builder
  private filters($$: FilterSectionParams) {
    Column({ space: SEARCH_FILTER_CARD_GAP }) {
      this.filterAxisRow({ opening: $$.opening, kind: 'type', horizontalAxis: $$.horizontalAxis,
        surfaceContext: $$.surfaceContext });
      this.filterAxisRow({ opening: $$.opening, kind: 'source', horizontalAxis: $$.horizontalAxis,
        surfaceContext: $$.surfaceContext });
    }.width('100%');
  }

  @Builder
  private filterLabel($$: FilterLabelParams) {
    Text($$.label).fontFamily(TYPE_SHELF_FILTER_LABEL.fontFamily).fontWeight(FontWeight.Medium)
      .fontSize(TYPE_SHELF_FILTER_LABEL.fontSizeFp).lineHeight('18fp').fontColor(readerAppColor('TOK_MUTED', this.scheme))
      .width($$.labelWidth > 0 ? $$.labelWidth : undefined);
  }

  @Builder
  private filterCard(opening: SearchFilterOpening) {
    Column() {
      this.filters({ opening, horizontalAxis: this.inlineFilterAxis(), surfaceContext: 'card' });
    }.width('100%').padding(SEARCH_FILTER_CARD_PADDING).borderRadius(14)
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
      .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
      .id('reader-search-filter-card')
      .transition(this.filterTransition());
  }

  @Builder
  private filterSheetActions(opening: SearchFilterOpening) {
    Column({ space: SEARCH_FILTER_CARD_GAP }) {
      this.filters({ opening, horizontalAxis: false, surfaceContext: 'paper' });
      Button({ type: ButtonType.Normal, stateEffect: false }) {
        Text('重置').fontFamily(TYPE_SEARCH_RESULT_AUTHOR.fontFamily)
          .fontSize(14).fontColor(readerAppColor('TOK_PRIMARY_DARK', this.scheme));
      }.width('100%').constraintSize({ minHeight: 44 }).padding(0)
        .enabled(this.canReset(opening))
        .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_PRIMARY_SOFT', this.scheme), this.scheme,
          22, 22, this.canReset(opening), this.pressedKey === 'sheetReset', false))
        .scale(readerPressScale(this.pressedKey === 'sheetReset', this.reduceMotion))
        .opacity(readerPressOpacity(this.pressedKey === 'sheetReset', this.reduceMotion, this.filtered() ? 1 : 0.45))
        .onTouch((event: TouchEvent): void => {
          if (!this.filterCurrent(opening)) return;
          this.rowPress.observe(event, 'sheetReset', this.canReset(opening));
        })
        .onClick((): void => this.resetFilters(opening));
    }.width('100%').padding({
      left: resolveSheetSpec('search-result-filter').horizontalInset,
      right: resolveSheetSpec('search-result-filter').horizontalInset,
      top: 6, bottom: 12,
    });
  }

  @Builder
  private filterSheetSurface(opening: SearchFilterOpening) {
    ReaderBoundedSurface({
      specId: 'search-result-filter',
      header: (): void => { this.filterSheetHeader(opening); },
      actions: (): void => { this.filterSheetActions(opening); },
    });
  }

  @Builder
  private filterSheetContent() {
    ForEach([this.filterOpening], (opening: SearchFilterOpening): void => {
      if (!opening.inline) this.filterSheetSurface(opening);
    }, (opening: SearchFilterOpening): string => String(opening.generation));
  }

  @Builder
  private taskSheetHeader() {
    ReaderBoundedSurfaceHeader({
      specId: 'search-task-status',
      title: '搜索任务',
      showCloseButton: true,
      onClose: (): void => { if (this.panel === 'tasks') this.closePanel(); },
    });
  }

  @Builder
  private tasks() {
    Column({ space: 8 }) {
      Text(this.resultsStatus().taskSummaryText)
        .fontFamily(TYPE_SEARCH_RESULT_AUTHOR.fontFamily)
        .fontSize(14).lineHeight('20fp')
        .fontColor(readerAppColor('TOK_INK', this.scheme));
      if (this.resultsStatus().onlineSourcesFailed) {
        Text(this.resultsStatus().onlineSourceFailureMessage)
          .fontFamily(TYPE_SEARCH_RESULT_AUTHOR.fontFamily)
          .fontSize(12).lineHeight('16fp')
          .fontColor(readerAppColor('TOK_MUTED', this.scheme));
      }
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
        ReaderButton({ variant: 'primary',
          label: this.view.running ? '停止' : this.resultsStatus().taskActionLabel, layout: 'equal',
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
    Column({ space: SEARCH_TOOLS_GAP }) {
      Row({ space: 8 }) {
        Button({ type: ButtonType.Normal, stateEffect: false }) {
          Row({ space: 4 }) {
            if (this.view.running) {
              LoadingProgress()
                .width(14).height(14)
                .color(readerAppColor('TOK_PRIMARY_DARK', this.scheme))
                .enableLoading(this.appForeground && !this.reduceMotion)
                .accessibilityLevel('no')
                .hitTestBehavior(HitTestMode.None);
            }
            Text(this.statusSummaryText())
              .flexShrink(1)
              .fontFamily(TYPE_SEARCH_RESULT_AUTHOR.fontFamily)
              .fontSize(TYPE_SEARCH_RESULT_AUTHOR.fontSizeFp)
              .lineHeight(readerLineHeightFp(TYPE_SEARCH_RESULT_AUTHOR.lineHeightFp, TYPE_SEARCH_RESULT_AUTHOR.fontSizeFp))
              .fontColor(readerAppColor('TOK_MUTED', this.scheme))
              .layoutWeight(1).maxLines(this.systemFontScale >= 1.6 ? 2 : 1)
              .textOverflow({ overflow: TextOverflow.Ellipsis });
            ReaderSymbolIcon({
              symbol: readerUiSymbol('chevronRight'),
              iconSize: 10,
              iconColor: readerAppColor('TOK_MUTED', this.scheme),
            });
          }.width('100%').justifyContent(FlexAlign.Start).alignItems(VerticalAlign.Center);
        }
        .layoutWeight(1)
        .constraintSize({ minWidth: 44, minHeight: 34 })
        .padding(0)
        .responseRegion(readerUnionTouchRegion('100%', 34))
        .enabled(this.accepting())
        .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.scheme, 17, 17,
          this.accepting(), this.pressedKey === 'task', false))
        .scale(readerPressScale(this.pressedKey === 'task', this.reduceMotion))
        .opacity(readerPressOpacity(this.pressedKey === 'task', this.reduceMotion))
        .animation(readerPressAnimation(this.reduceMotion))
        .onTouch((event: TouchEvent): void => {
          this.rowPress.observe(event, 'task', this.accepting());
        })
        .id('reader-search-task')
        .accessibilityText(`查看搜索任务详情，已搜索 ${this.view.scanned} / ${this.view.total} 个书源，找到 ${this.count} 本`)
        .onClick((): void => this.setPanel(this.panel === 'tasks' ? 'none' : 'tasks'));

        if (this.filtered()) {
          Button({ type: ButtonType.Normal, stateEffect: false }) {
            Text(`${searchFilterSummary(this.sourceFilter, this.mediaFilter)} · 重置`)
              .fontFamily(TYPE_SEARCH_RESULT_TAG.fontFamily)
              .fontSize(TYPE_SEARCH_RESULT_TAG.fontSizeFp)
              .lineHeight(readerLineHeightFp(TYPE_SEARCH_RESULT_TAG.lineHeightFp, TYPE_SEARCH_RESULT_TAG.fontSizeFp))
              .fontColor(readerAppColor('TOK_PRIMARY_DARK', this.scheme))
              .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
          }.constraintSize({ minWidth: 44, minHeight: 28, maxWidth: '50%' })
            .padding({ left: 10, right: 10, top: 4, bottom: 4 })
            .responseRegion(readerUnionTouchRegion('100%', 28))
            .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_PRIMARY_SOFT', this.scheme), this.scheme,
              14, 14, this.accepting(), this.pressedKey === 'quickReset', false))
            .scale(readerPressScale(this.pressedKey === 'quickReset', this.reduceMotion))
            .opacity(readerPressOpacity(this.pressedKey === 'quickReset', this.reduceMotion))
            .animation(readerPressAnimation(this.reduceMotion))
            .enabled(this.accepting()).accessibilityText('重置筛选')
            .onTouch((event: TouchEvent): void => {
              this.rowPress.observe(event, 'quickReset', this.accepting());
            })
            .onClick((): void => this.applyFilter('全部', '全部类型'));
        }

        Stack({ alignContent: Alignment.End }) {
          Button({ type: ButtonType.Circle, stateEffect: false }) {
            ReaderSymbolIcon({
              symbol: readerUiSymbol('filter'),
              iconSize: 16,
              iconColor: readerAppColor(this.panel === 'filter' || this.filtered() ? 'TOK_PRIMARY_DARK' : 'TOK_INK', this.scheme),
            });
          }
          .width(34).height(34).padding(0).borderRadius(17)
          .responseRegion(readerUnionTouchRegion(34, 34))
          .enabled(this.accepting())
          .border({ width: TOK_BORDER_W, color: readerAppColor(this.panel === 'filter' || this.filtered() ? 'TOK_PRIMARY_BORDER' : 'TOK_LINE', this.scheme) })
          .attributeModifier(new ReaderPressFeedback(
            readerAppColor(this.panel === 'filter' || this.filtered() ? 'TOK_PRIMARY_SOFT' : 'TOK_CARD_BG', this.scheme),
            this.scheme, 17, 17, this.accepting(), this.pressedKey === 'filter', false))
          .scale(readerPressScale(this.pressedKey === 'filter', this.reduceMotion))
          .opacity(readerPressOpacity(this.pressedKey === 'filter', this.reduceMotion))
          .animation(readerPressAnimation(this.reduceMotion))
          .onTouch((event: TouchEvent): void => {
            this.rowPress.observe(event, 'filter', this.accepting());
          })
          .id('reader-search-filter')
          .accessibilityText('筛选结果')
          .accessibilitySelected(this.panel === 'filter')
          .onClick((): void => this.setPanel(this.panel === 'filter' ? 'none' : 'filter'));
          Row().width(6).height(6).borderRadius(3)
            .translate({ x: -1, y: -11 })
            .backgroundColor(readerAppColor('TOK_ACCENT', this.scheme))
            .opacity(this.filtered() ? 1 : 0)
            .accessibilityLevel('no').hitTestBehavior(HitTestMode.None);
        }.width(44).height(44).hitTestBehavior(HitTestMode.Transparent);
      }.width('100%').alignItems(VerticalAlign.Center);
      if (this.view.running && this.view.total > 0) {
        Progress({ value: this.view.scanned, total: Math.max(1, this.view.total), type: ProgressType.Linear })
          .width('100%')
          .height(2.5)
          .color(readerAppColor('TOK_PRIMARY_DARK', this.scheme))
          .backgroundColor(readerAppColor('TOK_LINE', this.scheme))
          .accessibilityLevel('no')
          .hitTestBehavior(HitTestMode.None);
      }
      if (this.panel === 'filter' && this.inlineFilters()) {
        ForEach([this.filterOpening], (opening: SearchFilterOpening): void => {
          this.filterCard(opening);
        }, (opening: SearchFilterOpening): string => String(opening.generation));
      }
    }.width('100%');
  }

  private resultActionEnabled(action: SearchResultAction): boolean {
    if (!this.accepting() || this.view.running || (this.panel !== 'none' && !(this.panel === 'filter' && this.inlineFilters()))) return false;
    if (action === 'more') return this.count > 0 && this.view.hasMore && !this.view.stopped;
    if (action === 'retry' && this.count === 0 && this.resultsStatus().onlineSourcesFailed && this.sourceFilter === '在线') {
      return true;
    }
    return this.count === 0 && (action === 'reset' ? this.filtered() : !this.filtered());
  }

  @Builder
  private resultAction($$: SearchResultActionParams) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Text($$.label).fontFamily(MESSAGE_ACTION.fontFamily).fontWeight(MESSAGE_ACTION.fontWeight)
        .fontSize(MESSAGE_ACTION.fontSizeFp).lineHeight(readerLineHeightFp(MESSAGE_ACTION.lineHeightFp, MESSAGE_ACTION.fontSizeFp))
        .textAlign(TextAlign.Center)
        .fontColor(readerAppColor($$.action === 'more' ? 'TOK_GREEN' : 'TOK_MESSAGE_SOFT_INK', this.scheme));
    }
      .id($$.focusId).accessibilityText($$.label)
      .padding({ left: 16, right: 16 }).constraintSize({ minWidth: 44, minHeight: 44, maxWidth: '100%' })
      .attributeModifier(new ReaderPressFeedback($$.action === 'more' ? Color.Transparent : readerAppColor('TOK_MESSAGE_SOFT', this.scheme),
        this.scheme, 12, 12, this.resultActionEnabled($$.action), this.pressedKey === 'action:' + $$.action, false))
      .scale(readerPressScale(this.pressedKey === 'action:' + $$.action, this.reduceMotion))
      .opacity(readerPressOpacity(this.pressedKey === 'action:' + $$.action, this.reduceMotion))
      .enabled(this.resultActionEnabled($$.action))
      .onTouch((event: TouchEvent): void => {
        this.rowPress.observe(event, 'action:' + $$.action, this.resultActionEnabled($$.action));
      })
      .onClick((): void => {
        if (!this.resultActionEnabled($$.action)) return;
        if ($$.action === 'reset') this.applyFilter('全部', '全部类型');
        else if ($$.action === 'retry') this.retry();
        else if ($$.action === 'sources') this.onManageSources();
        else this.presentation.host.needMoreResults();
      });
  }

  @Builder
  private emptyActions(focusId: string) {
    Flex({ justifyContent: FlexAlign.Center, wrap: FlexWrap.Wrap,
      space: { main: LengthMetrics.vp(10), cross: LengthMetrics.vp(10) } }) {
      if (this.filtered()) {
        this.resultAction({ action: 'reset', label: '重置筛选', focusId });
        if (this.resultsStatus().onlineSourcesFailed && this.sourceFilter === '在线') {
          this.resultAction({ action: 'retry', label: this.resultsStatus().onlineSourceRetryLabel, focusId: '' });
        }
      } else {
        this.resultAction({
          action: 'retry',
          label: this.resultsStatus().onlineSourceRetryLabel,
          focusId,
        });
        this.resultAction({ action: 'sources', label: '管理书源', focusId: '' });
      }
    }.width('100%');
  }

  @Builder
  private content() {
    if (this.count > 0 || this.view.running) {
      List({ scroller: this.scroller, space: SEARCH_RESULTS_LIST_GAP }) {
        ListItem() { this.tools(); }
        if (this.count > 0) {
          LazyForEach(this.data, (line: ResultLine): void => {
            ListItem() {
              Row({ space: 8 }) {
                ForEach(line.items, (item: PaintedResult): void => {
                  Column() {
                    LibrarySearchResultCard({ item, focusId: this.rowId(item.row.key),
                      interactive: this.presented, pressed: this.pressedKey === item.row.key, reduceMotion: this.reduceMotion,
                      onCoverError: (url: string): void => this.recordCoverFailure(url),
                      onRowAppear: (): void => this.focusReturned(item.row.key),
                      onRowFocus: (): void => { if (this.pendingKey === item.row.key) this.pendingKey = ''; },
                      observeTouch: (event: TouchEvent): void => { this.rowPress.observe(event, item.row.key, this.accepting()); },
                      onSelect: (selected: PaintedResult): void => {
                        if (!this.accepting()) return;
                        const latest = this.latestRows.get(selected.row.key) ?? selected;
                        this.onResult(latest.row.book, latest.row.variants, latest.cover, latest.row.key);
                      },
                    });
                  }.layoutWeight(1);
                }, (item: PaintedResult): string => item.renderKey);
                if (this.expandedLayout && line.items.length === 1) {
                  Blank().layoutWeight(1);
                }
              }.width('100%').alignItems(VerticalAlign.Top);
            }
          }, (line: ResultLine): string => this.data.renderKey(line));
          if (this.view.hasMore && !this.view.running && !this.view.stopped) {
            ListItem() { this.resultAction({ action: 'more', label: '加载更多', focusId: '' }); }
          }
          if (this.resultsStatus().onlineSourcesFailed) {
            ListItem() {
              Column() {
                ReaderPageState({
                  variant: 'inline',
                  padded: false,
                  title: this.resultsStatus().onlineSourceFailureTitle,
                  message: this.resultsStatus().onlineSourceFailureMessage,
                  actionLabel: this.resultsStatus().onlineSourceRetryLabel,
                  actionGeneration: this.presentation.host.viewState.revision,
                  actionFocusId: 'reader-search-results-source-recovery',
                  secondaryActionLabel: '管理书源',
                  actionEnabled: this.onlineSourceRecoveryEnabled(),
                  secondaryActionEnabled: this.onlineSourceRecoveryEnabled(),
                  onAction: (expected: number): void => {
                    if (this.canRecoverOnlineSources(expected)) this.retry();
                  },
                  onSecondaryAction: (expected: number): void => {
                    if (this.canRecoverOnlineSources(expected)) this.onManageSources();
                  },
                });
              }
              .width('100%')
              .padding(16)
              .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
              .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
              .borderRadius(14);
            }
          }
        } else {
          ListItem() {
            ReaderPageState({ padded: false, title: '正在并发检索书源…', message: '已响应结果会实时呈现在此处，也可随时点击右上角「停止」' })
              .padding(16).backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
              .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) }).borderRadius(14);
          }
        }
      }
      .width('100%').height('100%')
      .contentStartOffset(searchResultsContentStartOffset(this.headerBottom))
      .contentEndOffset(searchResultsContentEndOffset(false))
      .padding({ left: searchFilterInset(this.expandedLayout), right: searchFilterInset(this.expandedLayout) })
      .scrollBar(BarState.Off)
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
      Scroll() {
        Column({ space: SEARCH_RESULTS_LIST_GAP }) {
          this.tools();
          Column() {
            ReaderPageState({
              padded: false,
              title: this.emptyTitle(),
              message: this.emptyMessage(),
              customActions: true, actionContent: (): void => this.emptyActions('reader-search-retry'),
            });
          }
          .width('100%')
          .padding(16)
          .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
          .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
          .borderRadius(14);
        }.width('100%').padding({ top: searchResultsContentStartOffset(this.headerBottom), bottom: SEARCH_RESULTS_TAIL_IDLE });
      }.width('100%').layoutWeight(1).align(Alignment.Top)
        .onScrollStart((): void => this.rowPress.cancel())
        .padding({ left: searchFilterInset(this.expandedLayout), right: searchFilterInset(this.expandedLayout) });
    }
  }

  private filtered(): boolean { return this.sourceFilter !== '全部' || this.mediaFilter !== '全部类型'; }
  private emptyTitle(): string {
    if (this.view.stopped) return '已停止搜索';
    if (this.resultsStatus().onlineSourcesFailed && (!this.filtered() || this.sourceFilter === '在线')) {
      return this.resultsStatus().onlineSourceFailureTitle;
    }
    if (!this.view.sourcesFailed && this.view.total === 0 && !this.filtered()) {
      return this.view.localFailed ? '无可用在线书源且本地读取失败' : '无可用在线书源';
    }
    if (this.view.kind === 'error') return '搜索未完成';
    return this.filtered() ? '没有符合筛选条件的结果' : '没有找到相关书籍';
  }
  private emptyMessage(): string {
    if (this.view.stopped) return '';
    if (this.resultsStatus().onlineSourcesFailed && (!this.filtered() || this.sourceFilter === '在线')) {
      return this.resultsStatus().onlineSourceFailureMessage;
    }
    if (!this.view.sourcesFailed && this.view.total === 0 && !this.filtered()) {
      return '请前往管理书源启用支持搜索的在线书源';
    }
    if (this.view.kind === 'empty' && !this.filtered()) {
      return `已搜索 ${this.view.scanned} 个书源，未找到「${this.view.keyword}」的相关结果`;
    }
    return '';
  }

  build() {
    Stack({ alignContent: Alignment.Bottom }) {
      Column() {
        this.content();
      }
      .width('100%').height('100%')
      .backgroundColor(readerAppColor('TOK_PAPER', this.scheme));

      ReaderBottomSheet({
        visible: this.presented && this.panel === 'filter' && !this.inlineFilters(),
        specId: 'search-result-filter',
        surfaceWidth: resolveSheetSpec('search-result-filter').maxWidth,
        nativeId: 'reader-search-sheet:filter',
        scheme: this.scheme,
        reduceMotion: this.reduceMotion,
        hostTransientToast: true,
        content: (): void => { this.filterSheetContent(); },
        onRequestClose: (): void => { if (this.panel === 'filter' && !this.inlineFilters()) this.closePanel(); },
      });
      ReaderBottomSheet({
        visible: this.presented && this.panel === 'tasks',
        specId: 'search-task-status',
        surfaceWidth: resolveSheetSpec('search-task-status').maxWidth,
        nativeId: 'reader-search-sheet:task',
        scheme: this.scheme,
        reduceMotion: this.reduceMotion,
        hostTransientToast: true,
        content: (): void => { this.taskSheetSurface(); },
        onRequestClose: (): void => { if (this.panel === 'tasks') this.closePanel(); },
      });
    }.width('100%').height('100%')
      .onAreaChange((_old: Area, area: Area): void => {
        const width = readerPageAreaLength(area.width), height = readerPageAreaLength(area.height);
        if (width !== this.viewport.width || height !== this.viewport.height) {
          this.viewport = { width, height };
        }
      })
      .hitTestBehavior(this.presented ? HitTestMode.Default : HitTestMode.None)
      .accessibilityLevel(this.presented ? 'auto' : 'no-hide-descendants');
  }
}
