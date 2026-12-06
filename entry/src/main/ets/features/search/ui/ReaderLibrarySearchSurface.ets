import inputMethod from '@ohos.inputMethod';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { isReaderRealtimeBlurEnabled, type ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderSearchField, type ReaderSearchEditorEvent, type ReaderSearchEditorObservation } from '../../../ui/controls/ReaderSearchField';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { consumeReaderControlKeyboardBack, hideReaderControlKeyboard, type ReaderControlKeyboardHost } from '../../../ui/foundation/ReaderKeyboardBack';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { readerInteractiveSafeLeft, readerInteractiveSafeRight, readerStableContentSafeTop } from '../../../ui/foundation/ReaderWindowMetrics';
import { ReaderFixedHeaderHost } from '../../../ui/layout/ReaderFixedHeaderHost';
import { ReaderHeaderFrameStyle } from '../../../ui/layout/ReaderFrameStyle';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { readerFrostedBarMaterial } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import type { ReaderSurfaceRect } from '../../../ui/layout/ReaderSurfaceRect';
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
  @ObjectLink presentation: LibrarySearchPresentation;
  @Prop mode: LibrarySearchMode = 'idle';
  @Prop interactive: boolean = true;
  @Prop hasDraft: boolean = false;
  onSubmit: () => void = (): void => {};

  private isRunning(): boolean {
    this.presentation.publicationRevision;
    return this.mode === 'results' && this.presentation.host.presentation().running;
  }

  build() {
    ReaderButton({ specId: 'search-primary', label: this.isRunning() ? '停止' : '搜索',
      focusId: 'reader-bookshelf-search-submit', primary: true,
      actionEnabled: this.interactive && this.hasDraft,
      layoutInvariantTag: typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
        ? { role: 'key-control', id: 'library-search-submit', unavailable: !(this.interactive && this.hasDraft) } as LayoutInvariantTag
        : undefined,
      onAction: (): void => this.onSubmit() });
  }
}

@Component
struct LibrarySearchHistoryBody {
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
  private historyRows: ReaderArrayDataSource<string> = new ReaderArrayDataSource<string>();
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
    this.historyRows.replaceRows(history);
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
        Row() {
          Text('搜索历史').fontWeight(FontWeight.Medium).fontColor(readerAppColor('TOK_INK', this.scheme));
          Blank();
          ReaderButton({ specId: 'search-secondary', label: '清空',
            onAction: (): void => { if (this.eligible()) this.presentation.host.clearHistory(); } });
        }.width('100%').padding({ left: this.horizontal(true), right: this.horizontal(false) });
        List() {
          LazyForEach(this.historyRows, (word: string, index: number): void => {
            ListItem() {
              Row({ space: 12 }) {
                ReaderButton({ specId: 'search-history-keyword', label: word,
                  focusId: `reader-search-history-item-${index}`,
                  onAction: (): void => this.onSubmitHistory(word) }).layoutWeight(1);
                ReaderButton({ specId: 'search-secondary', label: '删除', actionAccessibilityLabel: `删除搜索历史 ${word}`,
                  focusId: `reader-search-history-delete-${index}`,
                  onAction: (): void => { if (this.eligible()) void this.presentation.host.deleteHistory(word); } });
              }.width('100%');
            }
          }, (word: string, index: number): string => `${index}:${word}`);
        }.width('100%').layoutWeight(1).padding({ left: this.horizontal(true), right: this.horizontal(false) });
      }
    }.width('100%').layoutWeight(1).id('reader-search-history-viewport');
  }
}

@Component
export struct ReaderLibrarySearchSurface {
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;
  @StorageProp('readerNavigationAppearancePreferences') private appearance: ReaderNavigationPreferences = defaultNavigationPreferences();
  @ObjectLink presentation: LibrarySearchPresentation;
  @Prop @Watch('scopeChanged') mode: LibrarySearchMode = 'idle';
  @Prop @Watch('scopeChanged') identity: number = 0;
  @Prop @Watch('scopeChanged') navigationGeneration: number = 0;
  @Prop @Watch('scopeChanged') mounting: number = 0;
  @Prop animateOnAppear: boolean = true;
  @Prop expandedLayout: boolean = false;
  @Prop headerTopSafeInset: number = -1;
  @Prop interactive: boolean = true;
  @Prop moreIdentity: string = '';
  @Prop headerScrolled: boolean = false;
  @Prop continueCardRect: ReaderSurfaceRect | undefined = undefined;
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
      this.onHistoryCoverageChanged(mode !== 'idle' && this.continueCardRect !== undefined, identity, navigation, mounting);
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
  private libraryBar() {
    Row({ space: 12 }) {
      Text('书架').fontSize(28).fontWeight(FontWeight.Bold).fontColor(readerAppColor('TOK_INK', this.scheme))
        .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
          ? { role: 'header-content', id: 'bookshelf-title' } as LayoutInvariantTag : undefined);
      Blank();
      ReaderButton({ specId: 'shelf-action', label: '搜索', focusId: 'reader-bookshelf-search-entry',
        actionEnabled: this.interactive,
        layoutInvariantTag: typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
          ? { role: 'key-control', id: 'bookshelf-search-entry' } as LayoutInvariantTag : undefined,
        onAction: (): void => this.onOpen(this.identity, this.navigationGeneration, this.mounting) });
      ReaderButton({ specId: 'shelf-action', label: '更多', focusId: this.moreIdentity,
        actionEnabled: this.interactive && this.moreIdentity.length > 0,
        layoutInvariantTag: typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD && this.moreIdentity.length > 0
          ? { role: 'key-control', id: 'bookshelf-more' } as LayoutInvariantTag : undefined,
        onAction: (): void => this.onMore(this.identity, this.navigationGeneration, this.mounting, this.moreIdentity) });
    }.width('100%').constraintSize({ minHeight: 56 }).padding({ left: this.horizontal(true), right: this.horizontal(false) })
      .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
        ? { role: 'fixed-header', id: 'bookshelf-search-header', scope: 'bookshelf', expectedHeightVp: 56, expectedTopGapVp: 0 } as LayoutInvariantTag : undefined);
  }

  @Builder
  private searchBar() {
    Row({ space: 8 }) {
      ReaderButton({ specId: 'search-secondary', label: '返回', focusId: 'reader-library-search-back',
        layoutInvariantTag: typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
          ? { role: 'key-control', id: 'library-search-back' } as LayoutInvariantTag : undefined,
        onAction: (): void => this.onBack(this.identity, this.navigationGeneration, this.mounting) });
      Row() {
        ForEach([this.scopeKey], (key: string): void => {
          ReaderSearchField({
            variant: 'bookPanel', mode: 'submit',
            text: this.draft, placeholder: '搜索书名或作者', colorScheme: this.scheme,
            clearable: true, bookPanelFrameId: 'reader-bookshelf-search-field',
            focusOnAppear: this.mode === 'input' && this.animateOnAppear, bookKeyboardOnFocus: this.mode === 'input',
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
    }.width('100%').constraintSize({ minHeight: 56 }).padding({ left: this.horizontal(true), right: this.horizontal(false) })
      .id('reader-bookshelf-search-bar')
      .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
        ? { role: 'fixed-header', id: 'bookshelf-search-header', expectedHeightVp: 56, expectedTopGapVp: 0 } as LayoutInvariantTag : undefined);
  }

  @Builder
  private headerBar() {
    if (this.mode === 'idle') this.libraryBar();
    else this.searchBar();
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      if (this.mode === 'results') this.results();
      Column() {
        ReaderFixedHeaderHost({
          style: new ReaderHeaderFrameStyle(true, '', 0, '', '', 1, 1, this.topInset()),
          measurementKey: this.measurement,
          onHeightChange: (height: number, key: number): void => this.measure(height, key),
          content: (): void => { this.headerBar(); },
        }).backgroundColor(this.mode !== 'idle' || this.headerScrolled ? readerAppColor('app.search.panelSurface', this.scheme) : Color.Transparent)
          .backgroundEffect((this.mode !== 'idle' || this.headerScrolled) && isReaderRealtimeBlurEnabled(this.appearance) ?
            readerFrostedBarMaterial(this.scheme) : undefined);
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
      }.width('100%').height(this.mode === 'input' ? '100%' : undefined)
        .backgroundColor(this.mode === 'input' ? readerAppColor('TOK_PAPER', this.scheme) : Color.Transparent)
        .hitTestBehavior(this.mode === 'input' ? HitTestMode.Default : HitTestMode.Transparent);
    }.width('100%').height('100%').hitTestBehavior(HitTestMode.Transparent);
  }
}
