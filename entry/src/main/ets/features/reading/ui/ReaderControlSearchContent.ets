import { ReaderFormField } from '../../../ui/controls/ReaderFormField';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { ReaderRectVp } from '../../../ui/foundation/ReaderWindowMetrics';
import { registerReaderFonts } from '../../../ui/foundation/ReaderFonts';
import type { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import type { ReadingContentSearchResult } from '../application/ReadingSessionContracts';
import {
  ReaderContentSearchPublication, type ReaderQuickSearchResultsState, type ReaderQuickSearchState,
} from '../presentation/ReaderContentSearchPublication';
import { splitReaderSearchSnippet, type ReaderSearchSnippetParts } from '../presentation/ReaderSearchHighlight';
import { ReaderContentSearchDataSource, readerContentSearchResultKey } from './ReaderContentSearchDataSource';
import {
  readerControlSearchResultTitle, readerControlSearchStatusText, readerControlSearchMinimumFacts,
} from './ReaderControlDirectoryMinimum';
import type { ReaderControlTemporaryInputKind } from './ReaderControlSessionState';
import type { ReaderControlModuleFacts, ReaderControlPreparedModuleProfile } from './ReaderControlMinimumMeasurement';

const SEARCH_ROW_HEIGHT = 68;
let nextSearchField = 0;

@Component
export struct ReaderControlSearchContent {
  @StorageProp('readerAppScheme') private appScheme: string = 'day';
  @Prop minimumKey: string = '';
  @Prop @Watch('publishMinimum') minimumIdentity: string = '';
  @Prop preparedMinimum: ReaderControlPreparedModuleProfile | undefined = undefined;
  @Prop preparedMinimumRequired: boolean = false;
  @Prop motionProgress: number = 0;
  @Prop availableWidth: number = 286;
  @Prop availableHeight: number = 190;
  @Prop fullContentHeight: number = 666;
  @Prop quickContentHeight: number = 190;
  @Prop @Watch('inputChanged') interactionEnabled: boolean = true;
  @Prop @Watch('dismissEditor') dismissTemporaryRevision: number = 0;
  @Prop @Watch('publishMinimum') query: string = '';
  @Prop @Watch('publishMinimum') onlineBook: boolean = false;
  @Prop @Watch('observePublication') searchRevision: number = 0;
  editingHost?: ReaderEditingVisibility;
  inputCurrent?: () => boolean;
  editorInputCurrent?: () => boolean;
  searchPublication: ReaderContentSearchPublication = new ReaderContentSearchPublication();
  onMinimumFactsChanged: (identity: string, facts: ReaderControlModuleFacts) => void = (_identity: string, _facts: ReaderControlModuleFacts): void => {};
  onTemporaryLayerChange: (active: boolean, kind?: ReaderControlTemporaryInputKind, endEditing?: () => void | Promise<void>) => void =
    (_active: boolean, _kind?: ReaderControlTemporaryInputKind, _endEditing?: () => void | Promise<void>): void => {};
  onBack: () => void = (): void => {};
  onQueryChange: (query: string) => void = (_query: string): void => {};
  onSearch: () => void = (): void => {};
  onLoadMore: () => void = (): void => {};
  onNeedMore: () => void = (): void => {};
  onResultListPublished?: (scope: number, count: number) => void;
  onSelectResult: (row: ReadingContentSearchResult, scope: number, ordinal: number) => void =
    (_row: ReadingContentSearchResult, _scope: number, _ordinal: number): void => {};
  @State private resultScope: number = 0;
  private visit: number = 0;
  private boundIdentity: string = '';
  private mounted: boolean = false;
  private editing: boolean = false;
  private listMounted: boolean = false;
  private retainedFailure: boolean = false;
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
    this.dismissEditor();
    this.recordAnchor();
    this.searchPublication.detachResultScroll(this.visit);
    this.boundIdentity = '';
    this.mounted = false;
  }

  private state(): ReaderQuickSearchState { return this.searchPublication.stateAt(this.searchRevision); }

  private results(): ReaderQuickSearchResultsState | undefined {
    const state = this.state();
    return state.kind === 'results' ? state : undefined;
  }

  private actionable(): boolean {
    return this.mounted && this.interactionEnabled && (this.inputCurrent?.() ?? true) &&
      (!this.preparedMinimumRequired || this.preparedMinimum?.ownerCurrent?.() === true);
  }

  private editorCurrent(): boolean {
    return this.mounted && (this.editorInputCurrent?.() ?? this.actionable()) &&
      (!this.preparedMinimumRequired || this.preparedMinimum?.ownerCurrent?.() === true);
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
    if (resetScroll) this.visibleEnd = -1;
    this.resultScope = scope;
    if (state.kind === 'results') {
      if (state.loadMoreError !== undefined || state.paginationRetired === true) this.retainedFailure = true;
      else if (state.loadingMore !== true) this.retainedFailure = false;
      this.source.publish(state.keyword, state.results);
      if (resetScroll && this.listMounted) {
        const anchor = Math.floor(this.searchPublication.resultScrollAnchor(this.visit, scope));
        this.scroller.scrollToIndex(anchor, false);
      }
      this.onResultListPublished?.(scope, state.results.length);
    } else {
      this.retainedFailure = false;
      this.source.publish('', []);
    }
    this.publishMinimum();
  }

  private publishMinimum(): void {
    if (!this.mounted) return;
    const identity = this.minimumIdentity;
    this.boundIdentity = identity;
    if (identity.length === 0) return;
    const facts = readerControlSearchMinimumFacts({ query: this.query, state: this.state(),
      onlineBook: this.onlineBook, resultScope: this.resultScope, retainedLoadMoreFailure: this.retainedFailure });
    this.onMinimumFactsChanged(identity, { module: 'search', search: facts });
  }

  private recordAnchor(): void {
    const offset = this.scroller.currentOffset()?.yOffset ?? 0;
    this.searchPublication.rememberResultScroll(this.visit, this.resultScope, offset / SEARCH_ROW_HEIGHT);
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

  private observeVisibleRows(last: number): void {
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

  private snippet(row: ReadingContentSearchResult): ReaderSearchSnippetParts {
    return splitReaderSearchSnippet(row.snippet, row.snippetStart, row.chapterOffset, row.matchLength);
  }

  @Builder
  private Result(row: ReadingContentSearchResult, index: number, scope: number) {
    ListItem() {
      Button({ type: ButtonType.Normal, stateEffect: true }) {
        Column({ space: 4 }) {
          Text(readerControlSearchResultTitle(row)).fontSize(15).fontWeight(FontWeight.Medium).maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
          Text() {
            Span(this.snippet(row).prefix)
            Span(this.snippet(row).match).fontWeight(FontWeight.Bold).fontColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
            Span(this.snippet(row).suffix)
          }.fontSize(13).maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
        }.width('100%').alignItems(HorizontalAlign.Start)
      }.id(`reader-control-search-result:${scope}:${index}`).width('100%').height(SEARCH_ROW_HEIGHT)
        .backgroundColor(Color.Transparent).padding({ left: 8, right: 8 })
        .accessibilityText(`${readerControlSearchResultTitle(row)}，搜索结果`).enabled(this.actionable())
        .onClick((): void => this.select(row, index, scope))
    }
  }

  @Builder
  private SearchBar() {
    Row({ space: 6 }) {
      if (this.motionProgress === 0) {
        Button('返回').enabled(this.actionable()).onClick((): void => { if (this.actionable()) this.onBack(); })
      }
      ReaderFormField({
        editingHost: this.editingHost, specId: 'reader-content-search', scheme: this.appScheme,
        editingContext: (field: ReaderRectVp): ReaderRectVp => new ReaderRectVp(field.left - 6, field.top - 6,
          Math.max(field.width, this.availableWidth - 12), Math.max(field.height + 12, this.availableHeight)),
        naturalInputHeightVp: 36, text: this.query, placeholder: '搜索正文内容', inputController: this.controller,
        inputIdentity: this.inputId, fieldAccessibilityLabel: '搜索正文内容',
        onTextChange: (text: string): void => { if (this.editorCurrent()) this.onQueryChange(text); },
        onEditingChange: (editing: boolean): void => this.editingChanged(editing), onSubmit: (): void => this.submit(),
      }).layoutWeight(1).id('reader-control-search-field')
      if (this.query.length > 0) {
        Button('×').accessibilityText('清空正文搜索').enabled(this.editorCurrent())
          .onClick((): void => { if (this.editorCurrent()) this.onQueryChange(''); })
      }
      Button('搜索').id('reader-control-search-submit').accessibilityText('搜索正文')
        .enabled(this.canSubmit()).onClick((): void => this.submit())
    }.width('100%')
  }

  build() {
    Column({ space: 6 }) {
      this.SearchBar()
      if (this.results() !== undefined) {
        List({ scroller: this.scroller, initialIndex: Math.floor(this.searchPublication.resultScrollAnchor(this.visit, this.resultScope)) }) {
          LazyForEach(this.source, (row: ReadingContentSearchResult, index: number): void => {
            this.Result(row, index, this.resultScope)
          }, (row: ReadingContentSearchResult): string => `${this.resultScope}:${readerContentSearchResultKey(row)}`)
        }.width('100%').layoutWeight(1).cachedCount(5).maintainVisibleContentPosition(true)
          .onAppear((): void => { this.listMounted = true; })
          .onDisAppear((): void => { this.listMounted = false; })
          .onScrollIndex((_start: number, end: number): void => this.observeVisibleRows(end))
          .onScrollStop((): void => this.recordAnchor())
        if (this.retainedFailure) {
          Row({ space: 8 }) {
            Text(this.results()?.paginationRetired === true ? '需重新搜索才能加载更多' : '后续结果加载失败').layoutWeight(1)
            Button(this.results()?.continuationRetryable === true ? '重试' : '重新搜索')
              .enabled(this.actionable() && this.results()?.loadingMore !== true)
              .onClick((): void => this.actOnContinuation(this.resultScope, true))
          }.width('100%')
        }
      } else {
        Text(readerControlSearchStatusText(this.state(), this.onlineBook)).fontSize(14)
          .fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme)).width('100%')
      }
      if (this.results()?.cacheScope !== undefined) {
        Text(`已缓存 ${this.results()?.cacheScope?.cachedChapters ?? 0} / ${this.results()?.cacheScope?.totalChapters ?? 0} 章`)
          .fontSize(12).fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme)).width('100%')
      }
    }.id('reader-control-module-search').width('100%').height(this.availableHeight).padding(6).clip(true)
  }
}
