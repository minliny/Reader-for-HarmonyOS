import { LengthMetrics } from '@kit.ArkUI';
import { readerSearchHistoryChipMinHeight, SEARCH_HISTORY_GAP }
  from '../../../ui/foundation/ReaderSearchControlGeometry';
import inputMethod from '@ohos.inputMethod';
import type { ShelfBook } from '../../../app/ReaderCoreGatewayTypes';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { isReaderNativeChromeStyle, type ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import { ReaderActionAccessibility, readerUnionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { ReaderFloatingGlassButton } from '../../../ui/controls/ReaderFloatingGlassButton';
import { readerMoreSymbol, readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { readerMorePresentation } from '../../../ui/foundation/ReaderUiSymbolCatalog';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { ReaderSearchField, type ReaderSearchEditorEvent, type ReaderSearchEditorObservation } from '../../../ui/controls/ReaderSearchField';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderDelayedRowPress, ReaderPressTarget, readerAnimatePress, readerPressAnimation, readerPressOpacity,
  readerPressScale, readerPressTarget } from '../../../ui/foundation/ReaderPressMotion';
import { readerMotionAnimateParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { readerSurfaceElevation } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { LibrarySearchSubmitButton } from './LibrarySearchSubmitButton';
import { consumeReaderControlKeyboardBack, hideReaderControlKeyboard, type ReaderControlKeyboardHost } from '../../../ui/foundation/ReaderKeyboardBack';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { AppTopBar, ReaderClassicFloatingPillModifier } from '../../../ui/chrome/AppTopBar';
import { APP_FLOATING_HEADER_TOP_GAP, readerLibrarySearchBarHeight, SEARCH_BAR_GAP } from '../../../ui/foundation/ReaderHeaderMetrics';
import {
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
import { SearchHistoryWindow, SearchInputOpening } from '../presentation/SearchResults';
import type { SearchReadState } from '../application/SearchHost';
import { LibrarySearchPresentation, type LibrarySearchMode } from '../presentation/LibrarySearchPresentation';
import type { ReaderRootTitleBarActionHost } from '../../../app/navigation/ReaderRootTitleBarActionPolicy';

const SEARCH_HISTORY_DELETE_CHIP_WIDTH = 240;
const SEARCH_HISTORY_CHIP_LEFT_PADDING = 12;
const SEARCH_HISTORY_DELETE_CHIP_RIGHT_PADDING = 10;
const SEARCH_HISTORY_CHIP_ICON_GAP = 6;
const SEARCH_HISTORY_DELETE_ICON_SIZE = 11;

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
struct LibrarySearchHistoryBody {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;
  @ObjectLink @Watch('refreshHistory') presentation: LibrarySearchPresentation;
  @Prop @Watch('resetHistoryManagement') mode: LibrarySearchMode = 'idle';
  @Prop identity: number = 0;
  @Prop navigationGeneration: number = 0;
  @Prop mounting: number = 0;
  @Prop @Watch('resetHistoryManagement') scopeKey: string = '';
  opening?: SearchInputOpening;
  @Prop expandedLayout: boolean = false;
  @Prop @Watch('clearPress') interactive: boolean = true;
  @Prop classicDropdown: boolean = false;
  @Prop reduceMotion: boolean = false;
  @State private clearTarget: ReaderPressTarget | undefined = undefined;
  @State private pressed: string = '';
  @State private managingHistory: boolean = false;
  private readonly rowPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.pressed = key; });
  });
  @State private historyWindow: SearchHistoryWindow = new SearchHistoryWindow([]);
  @State private historyState: SearchReadState = 'loading';
  @State private sourceState: SearchReadState = 'loading';
  private mounted = false;
  onSubmitHistory: (word: string) => void = (_word: string): void => {};
  onManageSources: () => void = (): void => {};

  aboutToAppear(): void {
    this.mounted = true;
    this.refreshHistory();
    this.scheduleOpeningHistory();
  }
  aboutToDisappear(): void {
    this.mounted = false;
    this.managingHistory = false;
    this.clearPress();
  }
  private resetHistoryManagement(): void {
    this.managingHistory = false;
    this.clearPress();
  }
  private clearPress(): void {
    this.clearTarget = undefined;
    this.rowPress.cancel();
  }
  private eligible(): boolean {
    return this.mounted && this.interactive && this.mode === 'input' && this.presentation.acceptsInput(this.opening);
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
    this.historyWindow = new SearchHistoryWindow(this.presentation.host.history, this.historyWindow.words.length);
    if (this.historyWindow.words.length === 0) this.managingHistory = false;
    if (this.mode === 'input') this.observeHistory('viewport');
  }
  private chipPressKey(word: string): string {
    return `${this.managingHistory ? 'delete' : 'keyword'}:${word}`;
  }
  private chipBackgroundColor(): string {
    return readerAppColor(this.classicDropdown ? 'TOK_SURFACE_FIELD' : 'TOK_CARD_BG', this.scheme);
  }
  private deleteHistoryWord(word: string): void {
    if (!this.eligible()) return;
    void this.presentation.host.deleteHistory(word);
  }
  private observeHistory(stage: 'opening-end' | 'viewport'): void {
    const probe = this.presentation.model.verification;
    if (probe?.enabled() !== true) return;
    const state = this.presentation.host.historyState;
    const facts: HeaderEvidence = { editorId: this.scopeKey, identity: this.identity, navigation: this.navigationGeneration,
      mounting: this.mounting, owner: this.presentation.model.currentOwner(), stacked: false, mode: this.mode,
      stage, historyStatus: state === 'ready' && this.historyWindow.words.length === 0 ? 'empty' : state,
      feedbackEligible: state !== 'ready' || this.historyWindow.words.length === 0 };
    probe.emit('search-entry-history-state', 'business', facts);
  }
  private chipMinHeight(): number {
    return readerSearchHistoryChipMinHeight(this.systemFontScale);
  }
  private deleteChipLabelWidth(): number {
    const borderWidth = this.classicDropdown ? 0 : TOK_BORDER_W;
    return SEARCH_HISTORY_DELETE_CHIP_WIDTH - SEARCH_HISTORY_CHIP_LEFT_PADDING -
      SEARCH_HISTORY_DELETE_CHIP_RIGHT_PADDING - 2 * borderWidth -
      SEARCH_HISTORY_CHIP_ICON_GAP - SEARCH_HISTORY_DELETE_ICON_SIZE;
  }
  private horizontal(left: boolean): number {
    if (this.classicDropdown) return 14;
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
          onAction: (): void => { if (this.eligible()) this.presentation.retrySources(); },
          onSecondaryAction: (): void => { if (this.eligible()) this.onManageSources(); } });
      }
      if (this.historyState === 'loading' && this.historyWindow.words.length === 0) {
        ReaderPageState({ variant: 'inline', loading: true, loadingProgressId: 'reader-search-history-loading', message: '读取搜索历史' });
      } else if (this.historyState === 'failed') {
        ReaderPageState({ variant: 'inline', title: '搜索历史暂不可用', actionLabel: '重试',
          onAction: (): void => { if (this.eligible()) this.presentation.host.retryHistory(); } });
      } else if (this.historyWindow.words.length === 0) {
        ReaderPageState({ variant: 'inline', title: '暂无搜索历史', message: '可输入书名或作者搜索本地与在线书籍' });
      }
      if (this.historyWindow.words.length > 0) {
        Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.SpaceBetween, alignItems: ItemAlign.Center,
          space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(4) } }) {
          Text('最近搜索')
            .fontFamily(TYPE_APP_SECTION_LABEL.fontFamily)
            .fontWeight(FontWeight.Medium)
            .fontSize(13).lineHeight('18fp')
            .fontColor(readerAppColor('TOK_INK', this.scheme));
          if (this.managingHistory) {
            Row({ space: 4 }) {
              Button({ type: ButtonType.Normal, stateEffect: false }) {
                Row({ space: 4 }) {
                  ReaderSymbolIcon({
                    symbol: readerUiSymbol('trash'),
                    iconSize: 13,
                    iconColor: readerAppColor('TOK_MUTED', this.scheme),
                    iconOpacity: 0.72,
                  });
                  Text('全部清空')
                    .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily)
                    .fontWeight(FontWeight.Medium)
                    .fontSize(12).lineHeight('16fp')
                    .fontColor(readerAppColor('TOK_MUTED', this.scheme));
                }.alignItems(VerticalAlign.Center);
              }.constraintSize({ minWidth: 44, minHeight: 32 }).padding({ left: 8, right: 8 })
                .responseRegion(readerUnionTouchRegion('100%', 32))
                .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.scheme, 16, 16, this.interactive,
                  this.clearTarget?.key === 'clear', false))
                .scale(readerPressScale(this.clearTarget?.key === 'clear', this.reduceMotion))
                .opacity(readerPressOpacity(this.clearTarget?.key === 'clear', this.reduceMotion))
                .animation(readerPressAnimation(this.reduceMotion))
                .id('reader-search-history-clear')
                .accessibilityText('清空搜索历史')
                .enabled(this.interactive)
                .onTouch((event: TouchEvent): void => {
                  this.clearTarget = readerPressTarget(event, this.clearTarget, 'clear', this.eligible());
                })
                .onClick((): void => {
                  if (this.eligible()) {
                    this.managingHistory = false;
                    this.presentation.host.clearHistory();
                  }
                });

              Button({ type: ButtonType.Normal, stateEffect: false }) {
                Text('完成')
                  .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily)
                  .fontWeight(FontWeight.Medium)
                  .fontSize(12).lineHeight('16fp')
                  .fontColor(readerAppColor('TOK_PRIMARY_DARK', this.scheme));
              }.constraintSize({ minWidth: 44, minHeight: 32 }).padding({ left: 8, right: 4 })
                .responseRegion(readerUnionTouchRegion('100%', 32))
                .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.scheme, 16, 16, this.interactive,
                  this.clearTarget?.key === 'done', false))
                .scale(readerPressScale(this.clearTarget?.key === 'done', this.reduceMotion))
                .opacity(readerPressOpacity(this.clearTarget?.key === 'done', this.reduceMotion))
                .animation(readerPressAnimation(this.reduceMotion))
                .id('reader-search-history-done')
                .accessibilityText('完成管理搜索历史')
                .enabled(this.interactive)
                .onTouch((event: TouchEvent): void => {
                  this.clearTarget = readerPressTarget(event, this.clearTarget, 'done', this.eligible());
                })
                .onClick((): void => {
                  if (this.eligible()) {
                    this.clearPress();
                    this.managingHistory = false;
                  }
                });
            }.alignItems(VerticalAlign.Center);
          } else {
            Button({ type: ButtonType.Normal, stateEffect: false }) {
              Text('管理')
                .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily)
                .fontWeight(FontWeight.Medium)
                .fontSize(12).lineHeight('16fp')
                .fontColor(readerAppColor('TOK_MUTED', this.scheme));
            }.constraintSize({ minWidth: 44, minHeight: 32 }).padding({ left: 8, right: 4 })
              .responseRegion(readerUnionTouchRegion('100%', 32))
              .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.scheme, 16, 16, this.interactive,
                this.clearTarget?.key === 'manage', false))
              .scale(readerPressScale(this.clearTarget?.key === 'manage', this.reduceMotion))
              .opacity(readerPressOpacity(this.clearTarget?.key === 'manage', this.reduceMotion))
              .animation(readerPressAnimation(this.reduceMotion))
              .id('reader-search-history-manage')
              .accessibilityText('管理搜索历史')
              .enabled(this.interactive)
              .onTouch((event: TouchEvent): void => {
                this.clearTarget = readerPressTarget(event, this.clearTarget, 'manage', this.eligible());
              })
              .onClick((): void => {
                if (this.eligible()) {
                  this.clearPress();
                  this.managingHistory = true;
                }
              });
          }
        }.width('100%').padding({ left: this.horizontal(true), right: this.horizontal(false), top: 6, bottom: 4 });
        Scroll() {
          Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(SEARCH_HISTORY_GAP), cross: LengthMetrics.vp(SEARCH_HISTORY_GAP) } }) {
            ForEach(this.historyWindow.words, (word: string): void => {
              Button({ type: ButtonType.Normal, stateEffect: false }) {
                Row({ space: SEARCH_HISTORY_CHIP_ICON_GAP }) {
                  Text(word)
                    .flexShrink(1)
                    .constraintSize(this.managingHistory ? { maxWidth: this.deleteChipLabelWidth() } : undefined)
                    .fontFamily(TYPE_SEARCH_HISTORY_KEYWORD.fontFamily)
                    .fontWeight(TYPE_SEARCH_HISTORY_KEYWORD.fontWeight)
                    .fontSize(TYPE_SEARCH_HISTORY_KEYWORD.fontSizeFp)
                    .lineHeight(readerLineHeightFp(TYPE_SEARCH_HISTORY_KEYWORD.lineHeightFp, TYPE_SEARCH_HISTORY_KEYWORD.fontSizeFp))
                    .fontColor(readerAppColor('TOK_INK', this.scheme))
                    .maxLines(this.systemFontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis });
                  if (this.managingHistory) {
                    ReaderSymbolIcon({
                      symbol: readerUiSymbol('close'), iconSize: SEARCH_HISTORY_DELETE_ICON_SIZE,
                      iconColor: readerAppColor('TOK_MUTED', this.scheme), iconOpacity: 0.72,
                    });
                  }
                }.alignItems(VerticalAlign.Center);
              }
              .padding({ left: SEARCH_HISTORY_CHIP_LEFT_PADDING,
                right: this.managingHistory ? SEARCH_HISTORY_DELETE_CHIP_RIGHT_PADDING : SEARCH_HISTORY_CHIP_LEFT_PADDING,
                top: 6, bottom: 6 })
              .constraintSize({
                minWidth: 44,
                maxWidth: this.managingHistory ? SEARCH_HISTORY_DELETE_CHIP_WIDTH : 220,
                minHeight: this.chipMinHeight(),
              })
              .borderRadius(10)
              .border({ width: this.classicDropdown ? 0 : TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
              .responseRegion(readerUnionTouchRegion('100%', this.chipMinHeight()))
              .attributeModifier(new ReaderPressFeedback(this.chipBackgroundColor(), this.scheme, 10, 10,
                this.interactive, this.pressed === this.chipPressKey(word), false))
              .scale(readerPressScale(this.pressed === this.chipPressKey(word), this.reduceMotion))
              .opacity(readerPressOpacity(this.pressed === this.chipPressKey(word), this.reduceMotion))
              .accessibilityText(this.managingHistory ? `删除搜索历史 ${word}` : word)
              .id(this.managingHistory
                ? `reader-search-history-delete-${this.historyWindow.indices.get(word)}`
                : `reader-search-history-item-${this.historyWindow.indices.get(word)}`)
              .enabled(this.interactive)
              .onTouch((event: TouchEvent): void => {
                this.rowPress.observe(event, this.chipPressKey(word), this.eligible());
              })
              .onClick((): void => {
                if (!this.eligible()) return;
                if (this.managingHistory) this.deleteHistoryWord(word);
                else this.onSubmitHistory(word);
              })
              .priorityGesture(LongPressGesture({ repeat: false }).onAction((): void => {
                if (!this.eligible() || this.managingHistory) return;
                this.rowPress.cancel();
                this.deleteHistoryWord(word);
              }));
            }, (word: string): string => word);
            if (this.historyWindow.hasMore) {
              ForEach([this.historyWindow.words.length], (count: number): void => {
                Row().width('100%').height(1).accessibilityLevel('no').hitTestBehavior(HitTestMode.None)
                  .onVisibleAreaChange([0, 1], (visible: boolean, ratio: number): void => {
                    if (this.mounted && this.mode === 'input' && visible && ratio > 0 && this.historyWindow.hasMore &&
                      count === this.historyWindow.words.length) {
                      this.historyWindow = this.historyWindow.extend(this.presentation.host.history);
                    }
                  });
              }, (count: number): string => String(count));
            }
          }.width('100%').padding({
            left: this.horizontal(true), right: this.horizontal(false), top: 4, bottom: this.classicDropdown ? 12 : 16,
          });
        }
        .onScrollStart((): void => this.rowPress.cancel())
        .width('100%').constraintSize(this.classicDropdown ? { maxHeight: 280 } : undefined)
        .layoutWeight(this.classicDropdown ? 0 : 1).align(Alignment.TopStart).scrollBar(BarState.Off);
      }
    }.width('100%').layoutWeight(this.classicDropdown ? 0 : 1).id('reader-search-history-viewport');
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
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @State private press: ReaderPressTarget | undefined = undefined;
  @Prop expandedLayout: boolean = false;
  @Prop headerTopSafeInset: number = -1;
  @Prop @Watch('resetPress') interactive: boolean = true;
  @Prop @Watch('resetPress') idleActionsInteractive: boolean = true;
  @Prop floatingActionsHost: ReaderRootTitleBarActionHost = 'none';
  @Prop moreIdentity: string = '';
  @Prop continueReading: ShelfBook | undefined = undefined;
  @State private draft: string = '';
  @State private measurement: number = 0;
  @State private scopeKey: string = '';
  private mounted = false;
  private lastScopeMode: LibrarySearchMode | undefined = undefined;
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
    this.resetPress();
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
    this.resetPress();
    const stayedIdle = this.mode === 'idle' && this.lastScopeMode === 'idle';
    this.lastScopeMode = this.mode;
    this.scopeKey = key;
    if (!stayedIdle) this.measurement += 1;
    this.draft = this.presentation.host.viewState.keywordDraft;
    if (this.mode === 'idle') return;
    this.presentation.model.claim();
    const mode = this.mode, identity = this.identity, navigation = this.navigationGeneration, mounting = this.mounting;
    setTimeout((): void => {
      if (!this.mounted || key !== this.scopeKey) return;
      this.onHistoryCoverageChanged(this.presentation.hasContinueCard(navigation, mounting, this.continueReading),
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
    const stop = origin === 'button' && this.mode === 'results' && this.presentation.host.isRunning();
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

  private resetPress(): void { this.press = undefined; }
  private onAppearanceChanged(): void {
    this.resetPress();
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
    const inset = this.expandedLayout ? 24 : 16;
    return Math.max(left ? inset - 3 : inset, safe);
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
    .hitTestBehavior(this.idleActionsInteractive ? HitTestMode.Default : HitTestMode.None)
    .accessibilityLevel(this.idleActionsInteractive ? 'auto' : 'no-hide-descendants')
    .attributeModifier(new ReaderActionAccessibility('搜索书籍', true, false, true,
      new ReaderPressFeedback(Color.Transparent, this.scheme, 22, 22, this.idleActionsInteractive,
        this.press?.key === 'search', false), 'nativeButton'))
    .scale(readerPressScale(this.press?.key === 'search', this.reduceMotion))
    .opacity(readerPressOpacity(this.press?.key === 'search', this.reduceMotion))
    .animation(readerPressAnimation(this.reduceMotion))
    .onTouch((event: TouchEvent): void => {
      this.press = readerPressTarget(event, this.press, 'search', this.idleActionsInteractive);
    })
    .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
      ? { role: 'key-control', id: 'bookshelf-search-entry' } as LayoutInvariantTag : undefined)
    .onClick((): void => { if (this.idleActionsInteractive) this.onOpen(this.identity, this.navigationGeneration, this.mounting); });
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
    .hitTestBehavior(this.idleActionsInteractive && this.moreIdentity.length > 0 ? HitTestMode.Default : HitTestMode.None)
    .accessibilityLevel(this.idleActionsInteractive && this.moreIdentity.length > 0 ? 'auto' : 'no-hide-descendants')
    .attributeModifier(new ReaderActionAccessibility('更多操作', true, false, true,
      new ReaderPressFeedback(Color.Transparent, this.scheme, 22, 22, this.idleActionsInteractive && this.moreIdentity.length > 0,
        this.press?.key === 'more', false), 'nativeButton'))
    .scale(readerPressScale(this.press?.key === 'more', this.reduceMotion))
    .opacity(readerPressOpacity(this.press?.key === 'more', this.reduceMotion))
    .animation(readerPressAnimation(this.reduceMotion))
    .onTouch((event: TouchEvent): void => {
      this.press = readerPressTarget(event, this.press, 'more', this.idleActionsInteractive && this.moreIdentity.length > 0);
    })
    .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD && this.moreIdentity.length > 0
      ? { role: 'key-control', id: 'bookshelf-more' } as LayoutInvariantTag : undefined)
    .onClick((): void => {
      if (this.idleActionsInteractive && this.moreIdentity.length > 0) {
        this.onMore(this.identity, this.navigationGeneration, this.mounting, this.moreIdentity);
      }
    });
  }

  @Builder
  private floatingIdleActions() {
    Stack({ alignContent: Alignment.TopEnd }) {
      Row({ space: 2 }) {
        ReaderFloatingGlassButton({
          symbol: readerUiSymbol('search'),
          identity: 'reader-bookshelf-search-entry', label: '搜索书籍', actionEnabled: this.idleActionsInteractive,
          scheme: this.scheme, systemScheme: this.systemScheme, navigationPreferences: this.appearance,
          onAction: (): void => this.onOpen(this.identity, this.navigationGeneration, this.mounting),
        });
        ReaderFloatingGlassButton({
          symbol: readerMoreSymbol(isReaderNativeChromeStyle(this.appearance)),
          presentation: readerMorePresentation(isReaderNativeChromeStyle(this.appearance)),
          identity: this.moreIdentity, label: '更多操作', actionEnabled: this.idleActionsInteractive && this.moreIdentity.length > 0,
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
    if (this.nativeChrome()) {
      ReaderFloatingGlassButton({
        symbol: readerUiSymbol('back'), identity: 'reader-library-search-back', label: '返回',
        actionEnabled: this.interactive, scheme: this.scheme, systemScheme: this.systemScheme,
        navigationPreferences: this.appearance,
        onAction: (): void => {
          if (this.eligible()) this.onBack(this.identity, this.navigationGeneration, this.mounting);
        },
      });
    } else {
      Button({ type: ButtonType.Circle, stateEffect: false }) {
        ReaderSymbolIcon({
          symbol: readerUiSymbol('back'),
          iconSize: 18,
          iconColor: readerAppColor('TOK_INK', this.scheme),
        });
      }
      .width(38).height(38).padding(0).borderRadius(19)
      .responseRegion(readerUnionTouchRegion(38, 38))
      .id('reader-library-search-back')
      .attributeModifier(new ReaderActionAccessibility('返回', this.interactive, false, true,
        new ReaderPressFeedback(Color.Transparent, this.scheme, 19, 19, this.interactive,
          this.press?.key === 'back', false), 'nativeButton'))
      .scale(readerPressScale(this.press?.key === 'back', this.reduceMotion))
      .opacity(readerPressOpacity(this.press?.key === 'back', this.reduceMotion))
      .animation(readerPressAnimation(this.reduceMotion))
      .onTouch((event: TouchEvent): void => {
        this.press = readerPressTarget(event, this.press, 'back', this.interactive);
      })
      .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
        ? { role: 'key-control', id: 'library-search-back', hitTargetVp: 44 } as LayoutInvariantTag : undefined)
      .onClick((): void => { if (this.eligible()) this.onBack(this.identity, this.navigationGeneration, this.mounting); });
    }
    Row() {
      ForEach([this.scopeKey], (key: string): void => {
        ReaderSearchField({
          variant: 'bookPanel', mode: 'submit', surfaceRole: this.nativeChrome() ? 'card' : '',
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
      presentation: this.presentation, mode: this.mode, reduceMotion: this.reduceMotion,
      interactive: this.interactive, hasDraft: this.draft.trim().length > 0,
      onSubmit: (): void => this.submit(this.draft, 'button'),
    });
  }

  private searchBarHeight(): number {
    return readerLibrarySearchBarHeight(this.nativeChrome(), this.systemFontScale);
  }

  @Builder
  private searchBar() {
    Row({ space: SEARCH_BAR_GAP }) {
      this.searchBarContent();
    }
    .width('100%')
    .constraintSize({ minHeight: this.searchBarHeight(), maxWidth: this.nativeChrome() ? undefined : 580 })
    .padding({ left: this.nativeChrome() ? this.horizontal(true) : 6, right: this.nativeChrome() ? this.horizontal(false) : 8 })
    .alignItems(VerticalAlign.Center)
    .attributeModifier(new ReaderClassicFloatingPillModifier(this.scheme, this.searchBarHeight() / 2, !this.nativeChrome()))
    .hitTestBehavior(HitTestMode.Default)
    .onTouch((): void => {})
    .id('reader-bookshelf-search-bar')
    .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
      ? { role: this.nativeChrome() ? 'fixed-header' : 'floating-header', id: 'bookshelf-search-header',
        scope: this.nativeChrome() ? undefined : 'bookshelf',
        expectedHeightVp: this.searchBarHeight(),
        expectedTopGapVp: this.nativeChrome() ? 0 : APP_FLOATING_HEADER_TOP_GAP } as LayoutInvariantTag : undefined);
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

  private surfaceEffect(dropdown: boolean): TransitionEffect {
    return this.reduceMotion || !dropdown ? TransitionEffect.OPACITY :
      TransitionEffect.OPACITY.combine(TransitionEffect.translate({ y: -8 }));
  }

  private surfaceTransition(submit: boolean, dropdown: boolean): TransitionEffect {
    return TransitionEffect.asymmetric(
      this.animateOnAppear ? this.surfaceEffect(dropdown).animation(readerMotionAnimateParam(
        submit ? 'search.surface.submit' : 'search.surface.open', this.reduceMotion)) : TransitionEffect.IDENTITY,
      this.surfaceEffect(dropdown).animation(readerMotionAnimateParam('search.surface.back', this.reduceMotion)));
  }

  private dismissInput(): () => void {
    const scope = this.scopeKey, opening = this.presentation.inputOpening();
    return (): void => {
      if (!this.eligible() || this.nativeChrome() || this.mode !== 'input' || scope !== this.scopeKey ||
        !this.presentation.acceptsInput(opening)) return;
      this.onBack(this.identity, this.navigationGeneration, this.mounting);
    };
  }

  @Builder
  private historyPanel() {
    ForEach([this.presentation.inputOpening()], (opening: SearchInputOpening): void => {
      LibrarySearchHistoryBody({
        presentation: this.presentation, mode: this.mode, identity: this.identity, opening: opening,
        navigationGeneration: this.navigationGeneration, mounting: this.mounting, scopeKey: this.scopeKey,
        expandedLayout: this.expandedLayout, interactive: this.interactive,
        classicDropdown: !this.nativeChrome(), reduceMotion: this.reduceMotion,
        onSubmitHistory: (word: string): void => this.submit(word, 'history'),
        onManageSources: (): void => this.onManageSources(),
      });
    }, (opening: SearchInputOpening): string => this.scopeKey + opening.key);
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      if (this.nativeChrome() && this.mode === 'idle') {
        if (this.floatingActionsHost === 'floatingFallback') {
          this.floatingIdleActions();
        }
      } else {
        if (this.mode === 'results') {
          Column() { this.results(); }.width('100%').height('100%').transition(this.surfaceTransition(true, false));
        }
        if (this.mode === 'input' && !this.nativeChrome()) {
          Column().width('100%').height('100%')
            .backgroundColor(readerAppColor('app.scrim.modal', this.scheme))
            .expandSafeArea([SafeAreaType.SYSTEM, SafeAreaType.CUTOUT], [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM])
            .transition(this.surfaceTransition(false, false))
            .onClick(this.dismissInput());
        }
        Column() {
          ReaderFixedHeaderHost({
            style: this.headerFrameStyle(),
            measurementKey: this.measurement,
            onHeightChange: (height: number, key: number): void => this.measure(height, key),
            content: (): void => { this.headerBar(); },
          });
          if (this.mode === 'input') {
            if (this.nativeChrome()) {
              this.historyPanel();
            } else {
              Column() {
                Column() { this.historyPanel(); }
                  .width('100%').constraintSize({ maxWidth: 580 })
                  .backgroundColor(readerAppColor('TOK_SURFACE_ELEVATED', this.scheme))
                  .border({ width: TOK_BORDER_W, color: readerAppColor('app.navigation.floatingBorder', this.scheme) })
                  .borderRadius(20).shadow(readerSurfaceElevation('raised', this.scheme))
                  .clip(true).onTouch((): void => {});
              }.width('100%').alignItems(HorizontalAlign.Center)
                .padding({ left: this.floatingHorizontalInset(true), right: this.floatingHorizontalInset(false), top: 8 })
                .transition(this.surfaceTransition(false, true))
                .hitTestBehavior(HitTestMode.Transparent);
            }
          }
        }
        .width('100%').height(this.mode === 'input' && this.nativeChrome() ? '100%' : undefined)
        .expandSafeArea(this.nativeChrome() && this.topInset() > 0 ? [SafeAreaType.SYSTEM, SafeAreaType.CUTOUT] : [],
          this.nativeChrome() && this.topInset() > 0 ? [SafeAreaEdge.TOP] : [])
        .backgroundColor(this.mode === 'input' && this.nativeChrome() ? readerAppColor('TOK_PAPER', this.scheme) : Color.Transparent)
        .hitTestBehavior(this.mode === 'input' && this.nativeChrome() ? HitTestMode.Default :
          this.mode === 'idle' && !this.idleActionsInteractive ? HitTestMode.None : HitTestMode.Transparent);
      }
    }.width('100%').height('100%').hitTestBehavior(HitTestMode.Transparent);
  }
}
