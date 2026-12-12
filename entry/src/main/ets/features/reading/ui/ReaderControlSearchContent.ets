import { readerActionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { readerScaledBarHeight } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerPressOpacity, readerPressScale, readerAnimatePress, ReaderDelayedRowPress, readerPressAnimation, readerPressTarget, ReaderPressTarget }
  from '../../../ui/foundation/ReaderPressMotion';
import { ReaderFormField } from '../../../ui/controls/ReaderFormField';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { READER_FONT_NOTO_SANS_SC_UI_MEDIUM } from '../../../ui/foundation/ReaderFontFamilies';
import { registerReaderFonts } from '../../../ui/foundation/ReaderFonts';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { ReaderRectVp } from '../../../ui/foundation/ReaderWindowMetrics';
import type { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import type { ReadingContentSearchResult } from '../application/ReadingSessionContracts';
import {
  ReaderContentSearchPublication,
  type ReaderQuickSearchResultsState,
  type ReaderQuickSearchState,
} from '../presentation/ReaderContentSearchPublication';
import { splitReaderSearchSnippet, type ReaderSearchSnippetParts } from '../presentation/ReaderSearchHighlight';
import { ReaderContentSearchDataSource, readerContentSearchResultKey } from './ReaderContentSearchDataSource';
import type { ReaderControlTemporaryInputKind } from '../presentation/ReaderControlState';

const SEARCH_ROW_HEIGHT = 68;
let nextSearchField = 0;

function searchResultTitle(row: ReadingContentSearchResult): string {
  const title = row.chapterTitle.trim();
  return title.length > 0 ? title : `第 ${row.chapterIndex + 1} 章`;
}

function searchStatusText(state: ReaderQuickSearchState, onlineBook: boolean): string {
  if (state.kind === 'loading') return onlineBook ? '正在搜索已缓存章节…' : '正在搜索正文…';
  if (state.kind === 'error') return state.message.length > 0 ? state.message : '搜索失败，请重试';
  if (state.kind === 'empty') return onlineBook ? '已缓存章节中未找到匹配内容' : '未找到匹配内容';
  return onlineBook ? '输入关键词搜索已缓存正文' : '输入关键词搜索正文内容';
}

@Component
struct ReaderControlSearchResultRow {
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @State private pressedKey: string = '';
  private readonly rowPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.pressedKey = key; });
  });
  aboutToDisappear(): void { this.rowPress.cancel(); }
  @StorageProp('readerAppScheme') private appScheme: string = 'day';
  @Prop row: ReadingContentSearchResult;
  @Prop index: number = 0;
  @Prop scope: number = 0;
  @Prop actionable: boolean = true;
  onSelect: (row: ReadingContentSearchResult, index: number, scope: number) => void =
    (_row: ReadingContentSearchResult, _index: number, _scope: number): void => {};

  private snippet(): ReaderSearchSnippetParts {
    return splitReaderSearchSnippet(this.row.snippet, this.row.snippetStart, this.row.chapterOffset, this.row.matchLength);
  }

  build() {
    ListItem() {
      Button({ type: ButtonType.Normal, stateEffect: false }) {
        Column({ space: 4 }) {
          Text(searchResultTitle(this.row)).fontSize(14.5).lineHeight('20fp').fontWeight(FontWeight.Medium)
            .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
            .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
          Text() {
            Span(this.snippet().prefix).fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme))
            Span(this.snippet().match).fontWeight(FontWeight.Bold).fontColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
            Span(this.snippet().suffix).fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme))
          }.fontSize(12.5).lineHeight('17fp').maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
        }.width('100%').alignItems(HorizontalAlign.Start)
      }.id(`reader-control-search-result:${this.scope}:${this.index}`).width('100%').constraintSize({ minHeight: SEARCH_ROW_HEIGHT })
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appScheme) })
        .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_READ_STRIP', this.appScheme),
          this.appScheme, 12, 12, this.actionable, this.pressedKey === 'result', false))
        .scale(readerPressScale(this.pressedKey === 'result', this.reduceMotion))
        .opacity(readerPressOpacity(this.pressedKey === 'result', this.reduceMotion))
        .onTouch((event: TouchEvent): void => { this.rowPress.observe(event, 'result', this.actionable); })
        .padding({ left: 12, right: 12, top: 8, bottom: 8 }).margin({ bottom: 6 })
        .accessibilityText(`${searchResultTitle(this.row)}，搜索结果`).enabled(this.actionable)
        .onClick((): void => this.onSelect(this.row, this.index, this.scope))
    }
  }
}

@Component
export struct ReaderControlSearchContent {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @StorageProp('readerAppScheme') private appScheme: string = 'day';
  @Prop motionProgress: number = 0;
  @Prop availableWidth: number = 286;
  @Prop availableHeight: number = 190;
  @Prop fullContentHeight: number = 666;
  @Prop quickContentHeight: number = 190;
  @Prop @Watch('inputChanged') interactionEnabled: boolean = true;
  @Prop @Watch('dismissEditor') dismissTemporaryRevision: number = 0;
  @Prop query: string = '';
  @Prop onlineBook: boolean = false;
  @Prop @Watch('observePublication') searchRevision: number = 0;
  editingHost?: ReaderEditingVisibility;
  inputCurrent?: () => boolean;
  editorInputCurrent?: () => boolean;
  searchPublication: ReaderContentSearchPublication = new ReaderContentSearchPublication();
  onTemporaryLayerChange: (active: boolean, kind?: ReaderControlTemporaryInputKind, endEditing?: () => void | Promise<void>) => void =
    (_active: boolean, _kind?: ReaderControlTemporaryInputKind, _endEditing?: () => void | Promise<void>): void => {};
  onBack: () => void = (): void => {};
  onQueryChange: (query: string) => void = (_query: string): void => {};
  onSearch: () => void = (): void => {};
  onLoadMore: () => void = (): void => {};
  onNeedMore: () => void = (): void => {};
  onSelectResult: (row: ReadingContentSearchResult, scope: number, ordinal: number) => void =
    (_row: ReadingContentSearchResult, _scope: number, _ordinal: number): void => {};
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @State private pressTarget: ReaderPressTarget | undefined = undefined;
  @State private resultScope: number = 0;
  private visit: number = 0;
  private mounted: boolean = false;
  private editing: boolean = false;
  private listMounted: boolean = false;
  private retainedFailure: boolean = false;
  private visibleStart: number = -1;
  private visibleEnd: number = -1;
  private readonly source: ReaderContentSearchDataSource = new ReaderContentSearchDataSource();
  private readonly inputId: string = `reader-content-search-input-${++nextSearchField}`;
  private readonly controller: TextInputController = new TextInputController();
  private readonly scroller: Scroller = new Scroller();

  aboutToAppear(): void {
    registerReaderFonts(this.getUIContext().getFont());
    this.mounted = true;
    this.visit = this.searchPublication.attachResultScroll();
    this.observePublication();
  }

  aboutToDisappear(): void {
    this.pressTarget = undefined;
    this.dismissEditor();
    this.recordAnchor();
    this.listMounted = false;
    this.searchPublication.detachResultScroll(this.visit);
    this.mounted = false;
  }

  private state(): ReaderQuickSearchState { return this.searchPublication.stateAt(this.searchRevision); }

  private results(): ReaderQuickSearchResultsState | undefined {
    const state = this.state();
    return state.kind === 'results' ? state : undefined;
  }

  private actionable(): boolean {
    return this.mounted && this.interactionEnabled && (this.inputCurrent?.() ?? true);
  }

  private editorCurrent(): boolean {
    return this.mounted && (this.editorInputCurrent?.() ?? this.actionable());
  }

  private inputChanged(): void {
    if (!this.editorCurrent()) this.dismissEditor();
  }

  private dismissEditor(): void {
    if (!this.editing) return;
    this.editing = false;
    this.controller.stopEditing();
    this.onTemporaryLayerChange(false);
  }

  private editingChanged(editing: boolean): void {
    if (!this.mounted || this.editing === editing) return;
    if (editing && !this.editorCurrent()) {
      this.controller.stopEditing();
      return;
    }
    this.editing = editing;
    this.onTemporaryLayerChange(editing, 'inlineEditor', (): void => this.dismissEditor());
  }

  private observePublication(): void {
    if (!this.mounted) return;
    const state = this.state();
    const scope = this.searchPublication.resultScrollScopeFor(state);
    const resetScroll = scope !== this.resultScope;
    if (resetScroll) {
      this.visibleStart = -1;
      this.visibleEnd = -1;
    }
    this.resultScope = scope;
    if (state.kind === 'results') {
      if (state.loadMoreError !== undefined || state.paginationRetired === true) this.retainedFailure = true;
      else if (state.loadingMore !== true) this.retainedFailure = false;
      this.source.publish(state.keyword, state.results);
      if (resetScroll && this.listMounted) {
        const anchor = Math.floor(this.searchPublication.resultScrollAnchor(this.visit, scope));
        try {
          this.scroller.scrollToIndex(anchor, false);
        } catch (_error) {
          // Guard against List scroller detachment during rapid scope reset.
        }
      }
    } else {
      this.retainedFailure = false;
      this.source.publish('', []);
    }
  }

  private recordAnchor(): void {
    // Native rows grow with snippet wrapping. Their minimum height is not a scroll stride.
    if (!this.listMounted || this.visibleStart < 0) return;
    this.searchPublication.rememberResultScroll(this.visit, this.resultScope, this.visibleStart);
  }

  private canSubmit(): boolean {
    return this.query.trim().length > 0 && this.state().kind !== 'loading' && (this.actionable() || this.editorCurrent());
  }

  private submit(): void {
    if (!this.canSubmit()) return;
    this.dismissEditor();
    this.onSearch();
  }

  private actOnContinuation(scope: number, retry: boolean): void {
    const state = this.results();
    if (!this.actionable() || scope <= 0 || scope !== this.resultScope || state === undefined || state.loadingMore === true) return;
    if (retry) {
      if (state.continuationRetryable === true) this.onLoadMore();
      else this.submit();
      return;
    }
    if (state.hasMore === true && state.loadMoreError === undefined && state.paginationRetired !== true &&
      this.visibleEnd >= 0 && this.visibleEnd + 5 >= state.results.length) this.onNeedMore();
  }

  private observeVisibleRows(first: number, last: number): void {
    this.visibleStart = first;
    this.visibleEnd = last;
    const scope = this.resultScope;
    void Promise.resolve().then((): void => this.actOnContinuation(scope, false));
  }

  private select(row: ReadingContentSearchResult, index: number, scope: number): void {
    const current = this.results()?.results[index];
    if (!this.actionable() || scope <= 0 || scope !== this.resultScope || current === undefined ||
      readerContentSearchResultKey(current) !== readerContentSearchResultKey(row)) return;
    this.onSelectResult(current, scope, index);
  }

  private searchHeight(): number {
    return readerScaledBarHeight(36, 18, this.systemFontScale, 5);
  }

  @Builder
  private SearchBar() {
    Row({ space: 6 }) {
      if (this.motionProgress === 0) {
        Button({ type: ButtonType.Circle, stateEffect: false }) {
          ReaderSymbolIcon({
            symbol: readerUiSymbol('back'), iconSize: 16,
            iconColor: readerAppColor('TOK_READ_INK', this.appScheme),
          });
        }
          .width(36).height(36).padding(0)
          .responseRegion({ x: -4, y: -4, width: 44, height: 44 })
          .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appScheme) })
          .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_READ_STRIP', this.appScheme),
            this.appScheme, 18, 18, this.actionable(), this.pressTarget?.key === 'back', false))
          .scale(readerPressScale(this.pressTarget?.key === 'back', this.reduceMotion))
          .opacity(readerPressOpacity(this.pressTarget?.key === 'back', this.reduceMotion))
          .animation(readerPressAnimation(this.reduceMotion))
          .onTouch((event: TouchEvent): void => { this.pressTarget = readerPressTarget(event, this.pressTarget, 'back', this.actionable()); })
          .enabled(this.actionable()).accessibilityText('返回')
          .onClick((): void => { if (this.actionable()) this.onBack(); })
      }
      ReaderFormField({
        editingHost: this.editingHost, specId: 'reader-content-search', scheme: this.appScheme,
        editingContext: (field: ReaderRectVp): ReaderRectVp => new ReaderRectVp(field.left - 6, field.top - 6,
          Math.max(field.width, this.availableWidth - 12), Math.max(field.height + 12, this.availableHeight)),
        naturalInputHeightVp: this.searchHeight(), text: this.query, placeholder: '搜索正文内容', inputController: this.controller,
        inputIdentity: this.inputId, fieldAccessibilityLabel: '搜索正文内容',
        onTextChange: (text: string): void => { if (this.editorCurrent()) this.onQueryChange(text); },
        onEditingChange: (editing: boolean): void => this.editingChanged(editing), onSubmit: (): void => this.submit(),
      }).layoutWeight(1).id('reader-control-search-field')
      if (this.query.length > 0) {
        Button({ type: ButtonType.Circle, stateEffect: false }) {
          ReaderSymbolIcon({
            symbol: readerUiSymbol('close'), iconSize: 12,
            iconColor: readerAppColor('TOK_READ_INK', this.appScheme),
          });
        }
          .width(32).height(32).padding(0)
          .responseRegion({ x: -6, y: -6, width: 44, height: 44 })
          .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appScheme) })
          .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_READ_STRIP', this.appScheme),
            this.appScheme, 16, 16, this.editorCurrent(), this.pressTarget?.key === 'clear', false))
          .scale(readerPressScale(this.pressTarget?.key === 'clear', this.reduceMotion))
          .opacity(readerPressOpacity(this.pressTarget?.key === 'clear', this.reduceMotion))
          .animation(readerPressAnimation(this.reduceMotion))
          .onTouch((event: TouchEvent): void => { this.pressTarget = readerPressTarget(event, this.pressTarget, 'clear', this.editorCurrent()); })
          .accessibilityText('清空正文搜索').enabled(this.editorCurrent())
          .onClick((): void => { if (this.editorCurrent()) this.onQueryChange(''); })
      }
      Button('搜索', { type: ButtonType.Normal, stateEffect: false }).id('reader-control-search-submit').accessibilityText('搜索正文')
        .height(this.searchHeight()).padding({ left: 14, right: 14 }).borderRadius(18)
        .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM).fontSize(13).fontWeight(FontWeight.Medium)
        .fontColor(readerAppColor('TOK_ON_PRIMARY', this.appScheme))
        .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_READ_PRIMARY', this.appScheme),
          this.appScheme, 18, 18, this.canSubmit(), this.pressTarget?.key === 'submit', false))
        .scale(readerPressScale(this.pressTarget?.key === 'submit', this.reduceMotion))
        .opacity(readerPressOpacity(this.pressTarget?.key === 'submit', this.reduceMotion))
        .animation(readerPressAnimation(this.reduceMotion))
        .onTouch((event: TouchEvent): void => { this.pressTarget = readerPressTarget(event, this.pressTarget, 'submit', this.canSubmit()); })
        .responseRegion(readerActionTouchRegion('100%', this.searchHeight()))
        .enabled(this.canSubmit()).onClick((): void => this.submit())
    }.width('100%').padding(6).borderRadius(14)
      .backgroundColor(readerAppColor('TOK_READ_STRIP', this.appScheme))
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appScheme) })
  }

  build() {
    Column({ space: 6 }) {
      this.SearchBar()
      if (this.results() !== undefined) {
        List({ scroller: this.scroller, initialIndex: Math.floor(this.searchPublication.resultScrollAnchor(this.visit, this.resultScope)) }) {
          LazyForEach(this.source, (row: ReadingContentSearchResult, index: number): void => {
            ReaderControlSearchResultRow({
              row,
              index,
              scope: this.resultScope,
              actionable: this.actionable(),
              onSelect: (item: ReadingContentSearchResult, itemIndex: number, itemScope: number): void =>
                this.select(item, itemIndex, itemScope),
            })
          }, (row: ReadingContentSearchResult): string => `${this.resultScope}:${readerContentSearchResultKey(row)}`)
        }.width('100%').layoutWeight(1).cachedCount(5).maintainVisibleContentPosition(true)
          .onAppear((): void => { this.listMounted = true; })
          .onDisAppear((): void => { this.listMounted = false; })
          .onScrollIndex((start: number, end: number): void => this.observeVisibleRows(start, end))
          .onScrollStop((): void => this.recordAnchor())
        if (this.retainedFailure || this.results()?.cacheScope !== undefined) {
          Scroll() {
            Column({ space: 6 }) {
              if (this.retainedFailure) {
                Row({ space: 8 }) {
                  Text(this.results()?.paginationRetired === true ? '需重新搜索才能加载更多' : '后续结果加载失败')
                    .fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme)).layoutWeight(1)
                  Button(this.results()?.continuationRetryable === true ? '重试' : '重新搜索', { type: ButtonType.Normal, stateEffect: false })
                    .height(44).constraintSize({ minWidth: 44 })
                    .fontColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
                    .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_READ_ACTIVE_SOFT', this.appScheme),
                      this.appScheme, 22, 22, this.actionable() && this.results()?.loadingMore !== true, this.pressTarget?.key === 'retry', false))
                    .scale(readerPressScale(this.pressTarget?.key === 'retry', this.reduceMotion))
                    .opacity(readerPressOpacity(this.pressTarget?.key === 'retry', this.reduceMotion))
                    .animation(readerPressAnimation(this.reduceMotion))
                    .onTouch((event: TouchEvent): void => { this.pressTarget = readerPressTarget(event, this.pressTarget, 'retry', this.actionable() && this.results()?.loadingMore !== true); })
                    .enabled(this.actionable() && this.results()?.loadingMore !== true)
                    .onClick((): void => this.actOnContinuation(this.resultScope, true))
                }.width('100%')
              }
              if (this.results()?.cacheScope !== undefined) {
                Text(`已缓存 ${this.results()?.cacheScope?.cachedChapters ?? 0} / ${this.results()?.cacheScope?.totalChapters ?? 0} 章`)
                  .fontSize(12).fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme)).width('100%')
              }
            }.width('100%');
          }.width('100%').constraintSize({ maxHeight: Math.max(44, this.availableHeight / 3) })
            .scrollBar(BarState.Auto);
        }
      } else {
        Scroll() {
          Text(searchStatusText(this.state(), this.onlineBook)).fontSize(14)
            .fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme)).width('100%')
        }.align(Alignment.TopStart).width('100%').layoutWeight(1)
      }
    }.id('reader-control-module-search').width('100%').height(this.availableHeight).padding(6).clip(true)
  }
}
