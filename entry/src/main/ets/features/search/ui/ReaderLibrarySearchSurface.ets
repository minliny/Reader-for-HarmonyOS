import { readerSearchControlHeight, readerSearchControlVisualHeight, readerSearchHistoryRowHeight }
  from '../../../ui/foundation/ReaderSearchControlGeometry';
import { indexedListRows, type IndexedListRow } from '../../../ui/foundation/ReaderKeyedListDiff';
import inputMethod from '@ohos.inputMethod';
import type { ShelfBook } from '../../../app/ReaderCoreGatewayTypes';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { isReaderNativeChromeStyle, type ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import { ReaderActionAccessibility } from '../../../ui/controls/ReaderActionAccessibility';
import { ReaderFloatingGlassButton } from '../../../ui/controls/ReaderFloatingGlassButton';
import { readerMoreSymbol, readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { readerMorePresentation } from '../../../ui/foundation/ReaderUiSymbolCatalog';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { ReaderSearchField, type ReaderSearchEditorEvent, type ReaderSearchEditorObservation } from '../../../ui/controls/ReaderSearchField';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { consumeReaderControlKeyboardBack, hideReaderControlKeyboard, type ReaderControlKeyboardHost } from '../../../ui/foundation/ReaderKeyboardBack';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { AppTopBar, ReaderClassicFloatingPillModifier } from '../../../ui/chrome/AppTopBar';
import { APP_FLOATING_HEADER_TOP_GAP } from '../../../ui/foundation/ReaderHeaderMetrics';
import {
  TYPE_APP_PRIMARY_ACTION,
  TYPE_APP_ROW_DETAIL,
  TYPE_APP_SECTION_LABEL,
  TYPE_SEARCH_HISTORY_KEYWORD,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { readerInteractiveSafeLeft, readerInteractiveSafeRight, readerStableContentSafeTop } from '../../../ui/foundation/ReaderWindowMetrics';
import { ReaderFixedHeaderHost } from '../../../ui/layout/ReaderFixedHeaderHost';
import { ReaderHeaderFrameStyle } from '../../../ui/layout/ReaderFrameStyle';
import { READER_STANDARD_FLOATING_HEADER_INSET } from '../../../ui/layout/ReaderPageGeometry';
import { resolveReaderPageChromeFrameStyle } from '../../../ui/layout/ReaderPageChromeFrame';
import { readerLayoutCarrierResponseRegion } from '../../../ui/layout/ReaderPageNativeAttributes';
import { READER_PRIMARY_ACTION_TOP_GAP_VP, readerPrimaryActionRightInset } from '../../../ui/layout/ReaderScrollLayout';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { READER_LAYOUT_DEBUG_BUILD, READER_LAYOUT_INVARIANT_PROPERTY } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import type { LayoutInvariantTag } from '../../../ui/layout/LayoutInvariantEvaluator';
import type { SearchReadState } from '../application/SearchHost';
import { LibrarySearchPresentation, type LibrarySearchMode } from '../presentation/LibrarySearchPresentation';

interface HeaderEvidence {
  editorId: string;
  identity: number;
  navigation: number;
  mounting: number;
  owner: number;
  stacked: boolean;
  mode: LibrarySearchMode;
  length?: number;
  focused?: boolean;
  beforeLength?: number;
  start?: number;
  end?: number;
  semantic?: string;
  enabled?: boolean;
  historyStatus?: SearchReadState | 'empty';
  stage?: 'opening-end' | 'viewport';
  feedbackEligible?: boolean;
}

@Component
struct LibrarySearchSubmitButton {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @ObjectLink presentation: LibrarySearchPresentation;
  @Prop mode: LibrarySearchMode = 'idle';
  @Prop interactive: boolean = true;
  @Prop hasDraft: boolean = false;
  onSubmit: () => void = (): void => {};

  private isRunning(): boolean {
    this.presentation.publicationRevision;
    return this.mode === 'results' && this.presentation.host.presentation().running;
  }

  private submitRadius(): number {
    return readerSearchControlVisualHeight(this.systemFontScale) / 2;
  }

  private enabledState(): boolean {
    return this.interactive && (this.isRunning() || this.hasDraft);
  }

  build() {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Row() {
        Text(this.isRunning() ? '停止' : '搜索')
          .fontFamily(TYPE_APP_PRIMARY_ACTION.fontFamily)
          .fontWeight(TYPE_APP_PRIMARY_ACTION.fontWeight)
          .fontSize(TYPE_APP_PRIMARY_ACTION.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_APP_PRIMARY_ACTION.lineHeightFp, TYPE_APP_PRIMARY_ACTION.fontSizeFp))
          .fontColor(readerAppColor('TOK_ON_PRIMARY', this.scheme))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
      }
      .height(readerSearchControlVisualHeight(this.systemFontScale))
      .constraintSize({ minWidth: 56 })
      .padding({ left: this.systemFontScale >= 1.6 ? 8 : 14, right: this.systemFontScale >= 1.6 ? 8 : 14 })
      .borderRadius(this.submitRadius())
      .alignItems(VerticalAlign.Center)
      .justifyContent(FlexAlign.Center)
      .opacity(this.enabledState() ? 1 : 0.45)
      .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_PRIMARY_DARK', this.scheme), this.scheme, this.submitRadius(), this.submitRadius(), this.enabledState()))
      .hitTestBehavior(HitTestMode.None);
    }
    .height(readerSearchControlHeight(this.systemFontScale))
    .constraintSize({ minWidth: 56 })
    .padding(0)
    .backgroundColor(Color.Transparent)
    .borderRadius(0)
    .id('reader-bookshelf-search-submit')
    .enabled(this.enabledState())
    .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
      ? { role: 'key-control', id: 'library-search-submit', unavailable: !this.enabledState() } as LayoutInvariantTag
      : undefined)
    .onClick((): void => { if (this.enabledState()) this.onSubmit(); });
  }
}

@Component
struct LibrarySearchHistoryBody {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;
  @ObjectLink @Watch('refreshHistory') presentation: LibrarySearchPresentation;
  @Prop mode: LibrarySearchMode = 'idle';
  @Prop identity: number = 0;
  @Prop navigationGeneration: number = 0;
  @Prop mounting: number = 0;
  @Prop @Watch('scopeUpdated') scopeKey: string = '';
  @Prop expandedLayout: boolean = false;
  @Prop interactive: boolean = true;
  @State private historyCount: number = 0;
  @State private historyState: SearchReadState = 'loading';
  @State private sourceState: SearchReadState = 'loading';
  private mounted = false;
  private readonly historyRows = new ReaderArrayDataSource<IndexedListRow<string>>();
  onSubmitHistory: (word: string) => void = (_word: string): void => {};
  onManageSources: () => void = (): void => {};

  aboutToAppear(): void {
    this.mounted = true;
    this.refreshHistory();
    this.scheduleOpeningHistory();
  }
  aboutToDisappear(): void {
    this.mounted = false;
  }
  private eligible(): boolean { return this.mounted && this.interactive && this.mode === 'input'; }
  private scopeUpdated(): void {
    if (!this.mounted) return;
    this.scheduleOpeningHistory();
  }
  private scheduleOpeningHistory(): void {
    const key = this.scopeKey;
    setTimeout((): void => {
      if (this.mounted && key === this.scopeKey && this.mode === 'input') this.observeHistory('opening-end');
    }, 0);
  }
  private refreshHistory(): void {
    if (!this.mounted) return;
    this.presentation.publicationRevision;
    this.historyState = this.presentation.host.historyState;
    this.sourceState = this.presentation.host.sourceState;
    const history = this.presentation.host.history;
    this.historyRows.syncRows(indexedListRows(history, (word: string): string => word),
      (row: IndexedListRow<string>): string => row.id,
      (prev: IndexedListRow<string>, next: IndexedListRow<string>): boolean => prev.index !== next.index);
    this.historyCount = history.length;
    if (this.mode === 'input') this.observeHistory('viewport');
  }
  private observeHistory(stage: 'opening-end' | 'viewport'): void {
    const probe = this.presentation.model.verification;
    if (probe?.enabled() !== true) return;
    const state = this.presentation.host.historyState;
    const facts: HeaderEvidence = { editorId: this.scopeKey, identity: this.identity, navigation: this.navigationGeneration,
      mounting: this.mounting, owner: this.presentation.model.currentOwner(), stacked: false, mode: this.mode,
      stage, historyStatus: state === 'ready' && this.historyCount === 0 ? 'empty' : state,
      feedbackEligible: state !== 'ready' || this.historyCount === 0 };
    probe.emit('search-entry-history-state', 'business', facts);
  }
  private horizontal(left: boolean): number {
    this.metricsRevision;
    const metrics = ReaderWindowCoordinator.metrics();
    const safe = left ? readerInteractiveSafeLeft(metrics) : readerInteractiveSafeRight(metrics);
    return Math.max(this.expandedLayout ? 24 : 16, safe);
  }

  build() {
    Column() {
      if (this.sourceState === 'failed') {
        ReaderPageState({ variant: 'inline', title: '暂时无法读取书源', actionLabel: '重试',
          actionFocusId: 'reader-search-source-recovery-primary', secondaryActionLabel: '管理书源',
          onAction: (): void => { if (this.eligible()) this.presentation.host.retry(); },
          onSecondaryAction: (): void => { if (this.eligible()) this.onManageSources(); } });
      }
      if (this.historyState === 'loading' && this.historyCount === 0) {
        ReaderPageState({ variant: 'inline', loading: true, loadingProgressId: 'reader-search-history-loading', message: '读取搜索历史' });
      } else if (this.historyState === 'failed') {
        ReaderPageState({ variant: 'inline', title: '搜索历史暂不可用', actionLabel: '重试',
          onAction: (): void => { if (this.eligible()) this.presentation.host.retryHistory(); } });
      } else if (this.historyCount === 0) {
        ReaderPageState({ variant: 'inline', title: '暂无搜索历史', message: '可输入书名或作者搜索本地与在线书籍' });
      }
      if (this.historyCount > 0) {
        Row({ space: 8 }) {
          Text('最近搜索')
            .fontFamily(TYPE_APP_SECTION_LABEL.fontFamily)
            .fontWeight(FontWeight.Medium)
            .fontSize(13).lineHeight('18fp')
            .fontColor(readerAppColor('TOK_INK', this.scheme));
          Blank();
          Button({ type: ButtonType.Normal, stateEffect: false }) {
            Row({ space: 4 }) {
              ReaderSymbolIcon({
                symbol: readerUiSymbol('trash'),
                iconSize: 13,
                iconColor: readerAppColor('TOK_MUTED', this.scheme),
                iconOpacity: 0.65,
              });
              Text('清空')
                .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily)
                .fontWeight(FontWeight.Medium)
                .fontSize(12).lineHeight('16fp')
                .fontColor(readerAppColor('TOK_MUTED', this.scheme));
            }.alignItems(VerticalAlign.Center);
          }.constraintSize({ minHeight: 44 }).padding({ left: 8, right: 4 }).borderRadius(16)
            .backgroundColor(Color.Transparent)
            .accessibilityText('清空搜索历史')
            .onClick((): void => { if (this.eligible()) this.presentation.host.clearHistory(); });
        }.width('100%').padding({ left: this.horizontal(true), right: this.horizontal(false), top: 8, bottom: 6 });
        List() {
          LazyForEach(this.historyRows, (row: IndexedListRow<string>): void => {
            ListItem() {
              Column() {
                Row({ space: 8 }) {
                  Button({ type: ButtonType.Normal, stateEffect: false }) {
                    Row({ space: 8 }) {
                      ReaderSymbolIcon({
                        symbol: readerUiSymbol('clock'),
                        iconSize: 14,
                        iconColor: readerAppColor('TOK_MUTED', this.scheme),
                        iconOpacity: 0.55,
                      });
                      Text(row.value)
                        .fontFamily(TYPE_SEARCH_HISTORY_KEYWORD.fontFamily)
                        .fontWeight(TYPE_SEARCH_HISTORY_KEYWORD.fontWeight)
                        .fontSize(TYPE_SEARCH_HISTORY_KEYWORD.fontSizeFp)
                        .lineHeight(readerLineHeightFp(TYPE_SEARCH_HISTORY_KEYWORD.lineHeightFp, TYPE_SEARCH_HISTORY_KEYWORD.fontSizeFp))
                        .fontColor(readerAppColor('TOK_INK', this.scheme))
                        .maxLines(this.systemFontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis })
                        .layoutWeight(1);
                    }.width('100%').constraintSize({ minHeight: 44 }).alignItems(VerticalAlign.Center);
                  }.layoutWeight(1).constraintSize({ minHeight: Math.max(44, readerSearchHistoryRowHeight(this.systemFontScale)) })
                    .padding(0).backgroundColor(Color.Transparent)
                    .id(`reader-search-history-item-${row.index}`)
                    .onClick((): void => this.onSubmitHistory(row.value));

                  Button({ type: ButtonType.Normal, stateEffect: false }) {
                    ReaderSymbolIcon({
                      symbol: readerUiSymbol('close'),
                      iconSize: 13,
                      iconColor: readerAppColor('TOK_MUTED', this.scheme),
                      iconOpacity: 0.6,
                    });
                  }.width(44).height(44).padding(0).borderRadius(16)
                    .backgroundColor(Color.Transparent)
                    .accessibilityText(`删除搜索历史 ${row.value}`)
                    .id(`reader-search-history-delete-${row.index}`)
                    .onClick((): void => { if (this.eligible()) void this.presentation.host.deleteHistory(row.value); });
                }.width('100%').constraintSize({ minHeight: 44 }).alignItems(VerticalAlign.Center);
                if (row.index < this.historyCount - 1) {
                  Column().width('100%').height(TOK_BORDER_W)
                    .backgroundColor(readerAppColor('TOK_LINE', this.scheme))
                    .hitTestBehavior(HitTestMode.None).accessibilityLevel('no');
                }
              }.width('100%');
            }
          }, (row: IndexedListRow<string>): string => this.historyRows.renderKey(row));
        }.width('100%').layoutWeight(1).padding({ left: this.horizontal(true), right: this.horizontal(false) });
      }
    }.width('100%').layoutWeight(1).id('reader-search-history-viewport');
  }
}

@Component
export struct ReaderLibrarySearchSurface {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerSystemScheme') private systemScheme: string = 'day';
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;
  @StorageProp('readerNavigationAppearancePreferences') @Watch('onAppearanceChanged')
  private appearance: ReaderNavigationPreferences = defaultNavigationPreferences();
  @ObjectLink presentation: LibrarySearchPresentation;
  @Prop @Watch('scopeChanged') mode: LibrarySearchMode = 'idle';
  @Prop @Watch('scopeChanged') identity: number = 0;
  @Prop @Watch('scopeChanged') navigationGeneration: number = 0;
  @Prop @Watch('scopeChanged') mounting: number = 0;
  @Prop animateOnAppear: boolean = true;
  @Prop expandedLayout: boolean = false;
  @Prop headerTopSafeInset: number = -1;
  @Prop interactive: boolean = true;
  @Prop rootTitleBarActionsActive: boolean = false;
  @Prop moreIdentity: string = '';
  @Prop continueReading: ShelfBook | undefined = undefined;
  @State private draft: string = '';
  @State private measurement: number = 0;
  @State private scopeKey: string = '';
  private mounted = false;
  private keyboardBack: () => boolean = (): boolean => this.consumeKeyboardBack();

  onHistoryCoverageChanged: (suppressed: boolean, identity: number, generation: number, mounting: number) => void =
    (_suppressed: boolean, _identity: number, _generation: number, _mounting: number): void => {};
  onOpen: (identity: number, generation: number, mounting: number) => void = (_id: number, _generation: number, _mounting: number): void => {};
  onBack: (identity: number, generation: number, mounting: number) => void = (_id: number, _generation: number, _mounting: number): void => {};
  onInputRequested: (identity: number, generation: number, mounting: number) => void =
    (_id: number, _generation: number, _mounting: number): void => {};
  onMore: (identity: number, generation: number, mounting: number, moreIdentity: string) => void =
    (_id: number, _generation: number, _mounting: number, _more: string): void => {};
  onHeaderBottom: (height: number, identity: number, measurement: number, generation: number, mounting: number) => void =
    (_height: number, _id: number, _measurement: number, _generation: number, _mounting: number): void => {};
  onSettled: (mode: LibrarySearchMode, identity: number, generation: number, mounting: number) => void =
    (_mode: LibrarySearchMode, _id: number, _generation: number, _mounting: number): void => {};
  onQuery: (keyword: string) => void = (_keyword: string): void => {};
  onStop: () => void = (): void => {};
  onManageSources: () => void = (): void => {};
  @BuilderParam results: () => void = this.emptySlot;
  @Builder private emptySlot() {}

  aboutToAppear(): void {
    this.mounted = true;
    this.presentation.model.keyboardBack = this.keyboardBack;
    this.scopeChanged();
  }
  aboutToDisappear(): void {
    this.mounted = false;
    if (this.presentation.model.keyboardBack === this.keyboardBack) this.presentation.model.keyboardBack = undefined;
  }
  private eligible(): boolean { return this.mounted && this.interactive && this.mode !== 'idle'; }
  private keyboardHost(): ReaderControlKeyboardHost {
    return {
      hideTextInput: (): Promise<void> => {
        try { this.getUIContext().getFocusController().clearFocus(); } catch (_error) { /* The keyboard controller is independent of focus. */ }
        return inputMethod.getController().hideTextInput();
      },
      onFailure: (): void => {},
    };
  }
  private consumeKeyboardBack(): boolean {
    return this.eligible() && consumeReaderControlKeyboardBack(ReaderWindowCoordinator.metrics(), this.keyboardHost());
  }

  private scopeChanged(): void {
    if (!this.mounted) return;
    const key = JSON.stringify([this.identity, this.navigationGeneration, this.mounting, this.mode]);
    if (this.scopeKey === key) return;
    this.scopeKey = key;
    this.measurement += 1;
    if (this.mode !== 'idle') this.presentation.model.claim();
    this.draft = this.presentation.host.viewState.keywordDraft;
    const mode = this.mode, identity = this.identity, navigation = this.navigationGeneration, mounting = this.mounting;
    setTimeout((): void => {
      if (!this.mounted || key !== this.scopeKey) return;
      this.onHistoryCoverageChanged(mode !== 'idle' && this.presentation.hasContinueCard(navigation, mounting, this.continueReading),
        identity, navigation, mounting);
      this.onSettled(mode, identity, navigation, mounting);
    }, 0);
  }

  private evidence(): HeaderEvidence {
    return { editorId: this.scopeKey, identity: this.identity, navigation: this.navigationGeneration,
      mounting: this.mounting, owner: this.presentation.model.currentOwner(), stacked: false, mode: this.mode };
  }
  private editorObserver(): ((event: ReaderSearchEditorEvent, facts: ReaderSearchEditorObservation) => void) | undefined {
    const probe = this.presentation.model.verification;
    if (probe?.enabled() !== true) return undefined;
    const snapshot = this.evidence();
    return (event: ReaderSearchEditorEvent, state: ReaderSearchEditorObservation): void => {
      if (event !== 'unmounted' && (!this.eligible() || snapshot.editorId !== this.scopeKey)) return;
      snapshot.length = state.length;
      snapshot.beforeLength = state.beforeLength;
      snapshot.focused = state.focused;
      snapshot.start = state.start;
      snapshot.end = state.end;
      probe.emit(`search-editor-${event}`, 'input', snapshot);
    };
  }
  private updateDraft(value: string): void {
    if (this.eligible() && this.mode === 'input') {
      this.draft = value;
      this.presentation.host.viewState.keywordDraft = value;
    }
  }
  private clear(): void {
    if (!this.eligible()) return;
    if (this.mode === 'results') this.onInputRequested(this.identity, this.navigationGeneration, this.mounting);
    this.presentation.host.viewState.keywordDraft = '';
    this.draft = '';
  }
  private submit(keyword: string, origin: 'ime' | 'button' | 'history'): void {
    if (!this.eligible()) return;
    const current = this.presentation.host.presentation();
    const stop = origin === 'button' && this.mode === 'results' && current.running;
    const probe = this.presentation.model.verification;
    const query = keyword.trim();
    if (probe?.enabled() === true) {
      const facts = this.evidence();
      facts.length = query.length;
      facts.enabled = stop || query.length > 0;
      facts.semantic = stop ? 'stop' : 'search';
      probe.emit(stop ? 'search-stop-intent' : `search-${origin}-intent`, 'input', facts);
    }
    if (stop) this.onStop();
    else if (origin !== 'button' || this.mode === 'input') {
      if (query.length > 0) {
        hideReaderControlKeyboard(this.keyboardHost());
        this.onQuery(query);
      }
    } else this.onInputRequested(this.identity, this.navigationGeneration, this.mounting);
  }

  private onAppearanceChanged(): void {
    if (this.mounted) this.measurement += 1;
  }

  private nativeChrome(): boolean {
    return isReaderNativeChromeStyle(this.appearance);
  }

  private floatingHorizontalInset(left: boolean): number {
    this.metricsRevision;
    const metrics = ReaderWindowCoordinator.metrics();
    const safe = left ? readerInteractiveSafeLeft(metrics) : readerInteractiveSafeRight(metrics);
    return Math.max(READER_STANDARD_FLOATING_HEADER_INSET, safe);
  }

  private floatingActionRightInset(): number {
    this.metricsRevision;
    return readerPrimaryActionRightInset(readerInteractiveSafeRight(ReaderWindowCoordinator.metrics()));
  }

  private headerFrameStyle(): ReaderHeaderFrameStyle {
    if (!this.nativeChrome()) {
      return new ReaderHeaderFrameStyle(true, '', 0, '', '', 1, 1, 0);
    }
    if (this.mode === 'input') {
      return new ReaderHeaderFrameStyle(false, readerAppColor('TOK_PAPER', this.scheme), 0, '', '', 1, 1, this.topInset());
    }
    return resolveReaderPageChromeFrameStyle({
      appThemeScheme: this.scheme,
      navigationPreferences: this.appearance,
      backgroundColor: readerAppColor('TOK_PAPER', this.scheme),
      floatingHeader: true,
      scrolled: this.mode !== 'idle',
      topSafeInset: this.topInset(),
      edgeToEdgeNativeTop: true,
    }).header;
  }

  private topInset(): number {
    return this.headerTopSafeInset >= 0 ? this.headerTopSafeInset :
      this.metricsRevision >= 0 ? readerStableContentSafeTop(ReaderWindowCoordinator.metrics()) : 0;
  }
  private horizontal(left: boolean): number {
    const metrics = ReaderWindowCoordinator.metrics();
    const safe = left ? readerInteractiveSafeLeft(metrics) : readerInteractiveSafeRight(metrics);
    return Math.max(this.expandedLayout ? 24 : 16, safe);
  }
  private measure(height: number, measurement: number): void {
    if (!this.mounted || measurement !== this.measurement) return;
    this.onHeaderBottom(height, this.identity, measurement, this.navigationGeneration, this.mounting);
  }

  @Builder
  private librarySearchAction() {
    Button({ type: ButtonType.Circle, stateEffect: false }) {
      ReaderSymbolIcon({
        symbol: readerUiSymbol('search'),
        iconSize: 20,
        iconColor: readerAppColor('TOK_INK', this.scheme),
      });
    }
    .width(44).height(44).padding(0).borderRadius(22)
    .id('reader-bookshelf-search-entry')
    .attributeModifier(new ReaderActionAccessibility('搜索书籍', this.interactive, false, true,
      new ReaderPressFeedback(Color.Transparent, this.scheme, 22, 22, this.interactive), 'nativeButton'))
    .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
      ? { role: 'key-control', id: 'bookshelf-search-entry' } as LayoutInvariantTag : undefined)
    .onClick((): void => { if (this.interactive) this.onOpen(this.identity, this.navigationGeneration, this.mounting); });
  }

  @Builder
  private libraryMoreAction() {
    Button({ type: ButtonType.Circle, stateEffect: false }) {
      ReaderSymbolIcon({
        symbol: readerMoreSymbol(isReaderNativeChromeStyle(this.appearance)),
        iconSize: 20,
        iconColor: readerAppColor('TOK_INK', this.scheme),
        presentation: readerMorePresentation(isReaderNativeChromeStyle(this.appearance)),
      });
    }
    .width(44).height(44).padding(0).borderRadius(22)
    .id(this.moreIdentity)
    .attributeModifier(new ReaderActionAccessibility('更多操作', this.interactive && this.moreIdentity.length > 0, false, true,
      new ReaderPressFeedback(Color.Transparent, this.scheme, 22, 22, this.interactive && this.moreIdentity.length > 0), 'nativeButton'))
    .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD && this.moreIdentity.length > 0
      ? { role: 'key-control', id: 'bookshelf-more' } as LayoutInvariantTag : undefined)
    .onClick((): void => {
      if (this.interactive && this.moreIdentity.length > 0) this.onMore(this.identity, this.navigationGeneration, this.mounting, this.moreIdentity);
    });
  }

  @Builder
  private floatingIdleActions() {
    Stack({ alignContent: Alignment.TopEnd }) {
      Row({ space: 2 }) {
        ReaderFloatingGlassButton({
          symbol: readerUiSymbol('search'),
          identity: 'reader-bookshelf-search-entry', label: '搜索书籍', actionEnabled: this.interactive,
          scheme: this.scheme, systemScheme: this.systemScheme, navigationPreferences: this.appearance,
          onAction: (): void => this.onOpen(this.identity, this.navigationGeneration, this.mounting),
        });
        ReaderFloatingGlassButton({
          symbol: readerMoreSymbol(isReaderNativeChromeStyle(this.appearance)),
          presentation: readerMorePresentation(isReaderNativeChromeStyle(this.appearance)),
          identity: this.moreIdentity, label: '更多操作', actionEnabled: this.interactive && this.moreIdentity.length > 0,
          scheme: this.scheme, systemScheme: this.systemScheme, navigationPreferences: this.appearance,
          onAction: (): void => this.onMore(this.identity, this.navigationGeneration, this.mounting, this.moreIdentity),
        });
      }.margin({ top: this.topInset() + READER_PRIMARY_ACTION_TOP_GAP_VP, right: this.floatingActionRightInset() })
        .hitTestBehavior(HitTestMode.Transparent).responseRegion(readerLayoutCarrierResponseRegion(false));
    }
    .width('100%').height('100%')
    .hitTestBehavior(HitTestMode.Transparent).responseRegion(readerLayoutCarrierResponseRegion(false));
  }

  @Builder
  private classicLibraryBar() {
    AppTopBar({
      title: '书架',
      floating: true,
      centered: true,
      floatingContentMaxWidth: 0,
      headerInvariantId: 'bookshelf-search-header',
      headerInvariantScope: 'bookshelf',
      titleInvariantId: 'bookshelf-title',
      leading: (): void => { this.librarySearchAction(); },
      trailing: (): void => { this.libraryMoreAction(); },
    });
  }

  @Builder
  private searchBarContent() {
    Button({ type: ButtonType.Circle, stateEffect: false }) {
      ReaderSymbolIcon({
        symbol: readerUiSymbol('back'),
        iconSize: 20,
        iconColor: readerAppColor('TOK_INK', this.scheme),
      });
    }
    .width(44).height(44).padding(0).borderRadius(22)
    .id('reader-library-search-back')
    .attributeModifier(new ReaderActionAccessibility('返回', true, false, true,
      new ReaderPressFeedback(Color.Transparent, this.scheme, 22, 22, true), 'nativeButton'))
    .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
      ? { role: 'key-control', id: 'library-search-back' } as LayoutInvariantTag : undefined)
    .onClick((): void => this.onBack(this.identity, this.navigationGeneration, this.mounting));
    Row() {
      ForEach([this.scopeKey], (key: string): void => {
        ReaderSearchField({
          variant: 'bookPanel', mode: 'submit',
          text: this.draft, placeholder: '搜索书名或作者', colorScheme: this.scheme,
          clearable: true, bookPanelFrameId: 'reader-bookshelf-search-field',
          focusOnAppear: false, bookKeyboardOnFocus: this.mode === 'input',
          submitEnabled: this.mode === 'input' && this.draft.trim().length > 0, expandedLayout: this.expandedLayout,
          editingCurrent: (): boolean => this.eligible() && key === this.scopeKey,
          onTextChange: (value: string): void => this.updateDraft(value),
          onSubmit: (): void => this.submit(this.draft, 'ime'),
          onBookClear: (): void => this.clear(),
          onFocusChanged: (focused: boolean): void => {
            if (focused && this.mode === 'results' && this.eligible()) {
              this.onInputRequested(this.identity, this.navigationGeneration, this.mounting);
            }
          },
          observeBookEditor: this.editorObserver(),
        }).onClick((): void => {
          if (this.mode === 'results' && this.eligible()) this.onInputRequested(this.identity, this.navigationGeneration, this.mounting);
        });
      }, (key: string): string => key);
    }
      .layoutWeight(1)
      .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
        ? { role: 'header-content', id: 'library-search-field' } as LayoutInvariantTag : undefined);
    LibrarySearchSubmitButton({
      presentation: this.presentation, mode: this.mode,
      interactive: this.interactive, hasDraft: this.draft.trim().length > 0,
      onSubmit: (): void => this.submit(this.draft, 'button'),
    });
  }

  private searchBarHeight(): number {
    return Math.max(56, readerSearchControlHeight(this.systemFontScale) + 12);
  }

  @Builder
  private searchBar() {
    Row({ space: 8 }) {
      this.searchBarContent();
    }
    .width('100%')
    .constraintSize({ minHeight: this.searchBarHeight(), maxWidth: this.nativeChrome() ? undefined : 580 })
    .padding({ left: this.nativeChrome() ? this.horizontal(true) : 8, right: this.nativeChrome() ? this.horizontal(false) : 8 })
    .alignItems(VerticalAlign.Center)
    .attributeModifier(new ReaderClassicFloatingPillModifier(this.scheme, this.searchBarHeight() / 2, !this.nativeChrome()))
    .hitTestBehavior(HitTestMode.Default)
    .onTouch((): void => {})
    .id('reader-bookshelf-search-bar')
    .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
      ? { role: this.nativeChrome() ? 'fixed-header' : 'floating-header', id: 'bookshelf-search-header',
        scope: this.nativeChrome() ? undefined : 'bookshelf',
        expectedHeightVp: this.searchBarHeight(), expectedTopGapVp: this.nativeChrome() ? 0 : APP_FLOATING_HEADER_TOP_GAP } as LayoutInvariantTag : undefined);
  }

  @Builder
  private headerBar() {
    if (this.nativeChrome()) {
      this.searchBar();
    } else {
      Column() {
        if (this.mode === 'idle') this.classicLibraryBar();
        else this.searchBar();
      }
      .width('100%')
      .alignItems(HorizontalAlign.Center)
      .padding({ top: APP_FLOATING_HEADER_TOP_GAP, left: this.floatingHorizontalInset(true), right: this.floatingHorizontalInset(false) })
      .hitTestBehavior(HitTestMode.Transparent);
    }
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      if (this.nativeChrome() && this.mode === 'idle') {
        if (!this.rootTitleBarActionsActive) {
          this.floatingIdleActions();
        }
      } else {
        if (this.mode === 'results') this.results();
        Column() {
          ReaderFixedHeaderHost({
            style: this.headerFrameStyle(),
            measurementKey: this.measurement,
            onHeightChange: (height: number, key: number): void => this.measure(height, key),
            content: (): void => { this.headerBar(); },
          });
          if (this.mode === 'input') {
            LibrarySearchHistoryBody({
              presentation: this.presentation,
              mode: this.mode,
              identity: this.identity,
              navigationGeneration: this.navigationGeneration,
              mounting: this.mounting,
              scopeKey: this.scopeKey,
              expandedLayout: this.expandedLayout,
              interactive: this.interactive,
              onSubmitHistory: (word: string): void => this.submit(word, 'history'),
              onManageSources: (): void => this.onManageSources(),
            });
          }
        }
        .width('100%').height(this.mode === 'input' ? '100%' : undefined)
        .expandSafeArea(this.nativeChrome() && this.topInset() > 0 ? [SafeAreaType.SYSTEM, SafeAreaType.CUTOUT] : [],
          this.nativeChrome() && this.topInset() > 0 ? [SafeAreaEdge.TOP] : [])
        .backgroundColor(this.mode === 'input' ? readerAppColor('TOK_PAPER', this.scheme) : Color.Transparent)
        .hitTestBehavior(this.mode === 'input' ? HitTestMode.Default : HitTestMode.Transparent);
      }
    }.width('100%').height('100%').hitTestBehavior(HitTestMode.Transparent);
  }
}
