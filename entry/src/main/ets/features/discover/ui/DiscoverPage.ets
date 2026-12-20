import { LengthMetrics } from '@kit.ArkUI';
import { indexedListRows, type IndexedListRow } from '../../../ui/foundation/ReaderKeyedListDiff';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { ReaderTransientFeedback, READER_FEEDBACK_EXTENDED_MS } from '../../../ui/feedback/ReaderTransientFeedback';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { ReaderDelayedRowPress, readerAnimatePress, readerPressOpacity, readerPressScale } from '../../../ui/foundation/ReaderPressMotion';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { readerRecoveryView } from '../../../app/ReaderRecoveryProjection';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import { ReaderRecoveryAction } from '../../../ui/feedback/ReaderRecoveryAction';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { TYPE_APP_SECTION_LABEL, TYPE_APP_SEGMENT_LABEL, TYPE_DISCOVER_AUTHOR, TYPE_DISCOVER_FILTER_VALUE, TYPE_DISCOVER_INTRO, TYPE_DISCOVER_RANK_TITLE, TYPE_DISCOVER_SOURCE_META,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { NoCoverCover } from '../../../ui/patterns/NoCoverCover';
import { bookCoverDisplayUrl, rememberBookCoverFailure } from '../../../app/library/BookCoverDisplay';
import { BookCoverFailureCache } from '../../../app/library/BookCoverFailureCache';
import { readerSourceCategoryLabel } from '../../../common/ReaderSourceCategory';
// Discover main page — rebuilt 2026-08-06 against live Figma node 376:2
// (Reference/Discover/Phone · 390×844).
// Core owns source.explore data. Retained source/category/page identities
// remain coherent while a newer read fails; no book rows are fabricated.
// Icons: existing media only (no new SVG assets).

import { MainTabShell } from '../../../app/navigation/MainTabShell';
import { readerDiscoverPageGeometryInput, readerMainNavigationMode, readerMainRailLeading,
  readerMainRailBottomInset } from '../../../app/navigation/MainNavigationSpec';
import { readerPageContentStartInset } from '../../../ui/layout/ReaderPageShell';
import { ReaderMeasurementStore } from '../../../ui/layout/ReaderMeasurements';
import { ReaderPostLayoutFrame } from '../../../ui/layout/ReaderPostLayoutFrame';
import { READER_FLOATING_ACTION_DISC_MARGIN_VP, READER_PRIMARY_ACTION_TOP_GAP_VP,
  readerPrimaryActionRightInset, readerScrollDistanceFromTop, readerTopFadeProgress } from '../../../ui/layout/ReaderScrollLayout';
import { ReaderImmersiveTopContent, ReaderTabLargeTitle } from '../../../ui/layout/ReaderImmersiveTopVeil';
import { ReaderPageGeometry, resolveReaderPageGeometry } from '../../../ui/layout/ReaderPageGeometry';
import { readerLayoutCarrierResponseRegion } from '../../../ui/layout/ReaderPageNativeAttributes';
import { readerInteractiveSafeRight } from '../../../ui/foundation/ReaderWindowMetrics';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import {
  readerFloatingTabContentInset,
} from '../../../ui/layout/ReaderFloatingBarMetrics';
import { ReaderIconButton } from '../../../ui/controls/ReaderIconButton';
import { ReaderFloatingGlassButton } from '../../../ui/controls/ReaderFloatingGlassButton';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import type { ReaderRootTitleBarActionHost } from '../../../app/navigation/ReaderRootTitleBarActionPolicy';
import { AppTopBar } from '../../../ui/chrome/AppTopBar';
import { isReaderNativeChromeStyle, isReaderRealtimeBlurEnabled,
  type ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { registerReaderFonts } from '../../../ui/foundation/ReaderFonts';
import { SurfaceHorizontalFrame } from '../../../ui/layout/SurfaceHorizontalGeometry';
import {
  TOK_BORDER_W,
  TOK_SPACE_CONTROL_INLINE,
  TOK_SPACE_ROW_BLOCK,
  TOK_SPACE_SM,
  TOK_SPACE_XS,
} from '../../../ui/foundation/ReaderTokens';
import { ReaderBottomSheet } from '../../../ui/surfaces/ReaderBottomSheet';
import { ReaderBoundedSurfaceHeader } from '../../../ui/surfaces/ReaderBoundedSurfaceHeader';
import { resolveSheetSpec } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import {
  type DiscoverBook,
  type DiscoverKind,
  type DiscoverSource,
} from '../application/DiscoverContracts';
import {
  EMPTY_DISCOVER_PRESENTATION,
  type DiscoverPresentation,
} from '../application/DiscoverOrchestrator';

interface DiscoverBookRowEntry {
  readonly key: string;
  readonly book: DiscoverBook;
  readonly coverUrl: string;
  readonly isFirst: boolean;
  readonly generation: number;
  readonly scheme: string;
}

@Component
struct DiscoverBookRowCard {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @Prop entry: DiscoverBookRowEntry;
  @Prop pressed: boolean = false;
  @Prop reduceMotion: boolean = false;
  onPress: (event: TouchEvent) => void = (_event: TouchEvent): void => {};
  @Prop scheme: string = 'day';
  onCoverError: (url: string, generation: number) => void = (_url: string, _generation: number): void => {};
  onOpen: (book: DiscoverBook) => void = (_book: DiscoverBook): void => {};

  private coverUrl(): string {
    return bookCoverDisplayUrl(this.entry.coverUrl) ?? '';
  }

  private coverFailure(entry: DiscoverBookRowEntry): () => void {
    const url = this.coverUrl(), generation = entry.generation;
    return (): void => this.onCoverError(url, generation);
  }

  build() {
    Row({ space: TOK_SPACE_SM }) {
      Stack({ alignContent: Alignment.Center }) {
        if (this.coverUrl().length > 0) {
          Image(this.coverUrl())
            .width(52)
            .height(74)
            .objectFit(ImageFit.Cover)
            .borderRadius(4)
            .autoResize(true)
            .sourceSize({ width: 52, height: 74 })
            .onError(this.coverFailure(this.entry));
        } else {
          NoCoverCover({ coverWidth: 52, coverHeight: 74, glyph: this.entry.book.name,
            kindLabel: readerSourceCategoryLabel(this.entry.book.category), cornerRadius: 4 });
        }
      }
      .width(52)
      .height(74)
      .backgroundColor(readerAppColor(
        this.coverUrl().length > 0 ? 'app.cover.placeholder' : 'TOK_META_BG',
        this.scheme,
      ))
      .borderRadius(4)
      .clip(true)

      Column({ space: TOK_SPACE_ROW_BLOCK }) {
        Text(this.entry.book.name)
          .width('100%')
          .fontFamily(TYPE_DISCOVER_RANK_TITLE.fontFamily)
          .fontWeight(TYPE_DISCOVER_RANK_TITLE.fontWeight)
          .fontSize(TYPE_DISCOVER_RANK_TITLE.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_DISCOVER_RANK_TITLE.lineHeightFp, TYPE_DISCOVER_RANK_TITLE.fontSizeFp))
          .fontColor(readerAppColor('TOK_INK', this.scheme))
          .maxLines(this.systemFontScale >= 1.6 ? 2 : 1)
          .textOverflow({ overflow: TextOverflow.Ellipsis });
        if (this.entry.book.author !== '') {
          Text(this.entry.book.author)
            .width('100%')
            .fontFamily(TYPE_DISCOVER_AUTHOR.fontFamily)
            .fontWeight(TYPE_DISCOVER_AUTHOR.fontWeight)
            .fontSize(TYPE_DISCOVER_AUTHOR.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_DISCOVER_AUTHOR.lineHeightFp, TYPE_DISCOVER_AUTHOR.fontSizeFp))
            .fontColor(readerAppColor('TOK_MUTED', this.scheme))
            .maxLines(this.systemFontScale >= 1.6 ? 2 : 1)
            .textOverflow({ overflow: TextOverflow.Ellipsis });
        }
        if (this.entry.book.intro !== '') {
          Text(this.entry.book.intro)
            .width('100%')
            .fontFamily(TYPE_DISCOVER_INTRO.fontFamily)
            .fontWeight(TYPE_DISCOVER_INTRO.fontWeight)
            .fontSize(TYPE_DISCOVER_INTRO.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_DISCOVER_INTRO.lineHeightFp, TYPE_DISCOVER_INTRO.fontSizeFp))
            .fontColor(readerAppColor('app.text.summary', this.scheme))
            .maxLines(2)
            .textOverflow({ overflow: TextOverflow.Ellipsis });
        }
      }
      .layoutWeight(1)
      .alignItems(HorizontalAlign.Start);
    }
    .width('100%')
    .constraintSize({ minHeight: 98 })
    .padding({ left: TOK_SPACE_SM, right: TOK_SPACE_SM, top: TOK_SPACE_SM, bottom: TOK_SPACE_SM })
    .alignItems(VerticalAlign.Top)
    .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_CARD_BG', this.scheme), this.scheme,
      'native', 'native', true, this.pressed, false))
    .scale(readerPressScale(this.pressed, this.reduceMotion))
    .opacity(readerPressOpacity(this.pressed, this.reduceMotion))
    .onTouch(this.onPress)
    .border({
      width: { left: TOK_BORDER_W, right: TOK_BORDER_W, top: TOK_BORDER_W },
      color: readerAppColor('TOK_LINE_STRONG', this.scheme),
    })
    .borderRadius({ topLeft: this.entry.isFirst ? 8 : 0, topRight: this.entry.isFirst ? 8 : 0 })
    .clip(this.entry.isFirst)
    .onClick((): void => this.onOpen(this.entry.book));
  }
}

@Component
export struct DiscoverPage {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @State private pressed: string = '';
  private readonly rowPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.pressed = key; });
  });
  private readonly transientFeedback: ReaderTransientFeedback = new ReaderTransientFeedback();
  @StorageProp('readerAppScheme') @Watch('syncBookDataSource') private appThemeScheme: string = 'day';
  @StorageProp('readerSystemScheme') private systemScheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences') @Watch('onNavigationAppearanceChanged')
  private navigationPreferences: ReaderNavigationPreferences = defaultNavigationPreferences();

  @StorageProp('readerWindowMetricsRevision') @Watch('onGeometryInputsChanged') private readerWindowMetricsRevision: number = 0;
  @StorageProp('readerMainViewportRevision') private mainViewportRevision: number = 0;
  @StorageProp('readerWideNavigationRail') private wideNavigationRail: boolean = false;
  @State private measurementRevision: number = 0;
  @State private measurementKey: number = 0;
  private headerInputs: string = '';
  private readonly measurements: ReaderMeasurementStore = new ReaderMeasurementStore();
  @Prop @Watch('onPresentationChanged') presentation: DiscoverPresentation = EMPTY_DISCOVER_PRESENTATION;
  @Prop @Watch('onGeometryInputsChanged') expandedLayout: boolean;
  @Prop headerTopSafeInset: number = 0;
  @Prop sharedBottomNavigationHeight: number = -1;
  @Prop floatingActionsHost: ReaderRootTitleBarActionHost = 'none';
  onBack: () => void = (): void => {};
  onSettingsRequested: () => void = (): void => {};
  onRetryRead: (generation: number) => void = (_generation: number): void => {};
  onRefresh: () => void = (): void => {};
  onCycleSource: () => void = (): void => {};
  onSelectSource: (index: number) => void = (_index: number): void => {};
  onSelectKind: (index: number) => void = (_index: number): void => {};
  onPreviousPage: () => void = (): void => {};
  onNextPage: () => void = (): void => {};
  onOpenBook: (book: DiscoverBook) => void = (_book: DiscoverBook): void => {};
  @State private sourcePickerOpen: boolean = false;
  private mounted: boolean = false;
  private lastReadFeedback: string = '';
  @State @Watch('syncBookDataSource') private failedCoverUrls: string[] = BookCoverFailureCache.snapshotUrls();
  @State private failedCoverGeneration: number = -1;
  @State private topFadeProgress: number = 0;
  private scrollResetGeneration: number = 0;
  private scrollResetRequest: number = 0;
  private readonly discoverScroller: Scroller = new Scroller();
  private readonly kindRows = new ReaderArrayDataSource<IndexedListRow<DiscoverKind>>();
  private readonly bookDataSource = new ReaderArrayDataSource<DiscoverBookRowEntry>();
  private cachedBooksRef: DiscoverBook[] | undefined = undefined;
  private cachedBookByKey: Map<string, DiscoverBook> = new Map<string, DiscoverBook>();
  private cachedFailedUrlsRef: string[] | undefined = undefined;
  private cachedFailedUrlSet: Set<string> = new Set<string>();

  aboutToAppear(): void {
    this.mounted = true;
    this.failedCoverUrls = BookCoverFailureCache.snapshotUrls();
    this.onGeometryInputsChanged();
    this.lastReadFeedback = this.readFeedbackIdentity();
    this.scrollResetGeneration = this.presentation.scrollResetGeneration;
    this.syncKindRows();
    this.syncBookDataSource();
    registerReaderFonts(this.getUIContext().getFont());
  }

  aboutToDisappear(): void {
    this.rowPress.cancel();
    this.transientFeedback.reset();
    this.failedCoverGeneration = -1;
    this.failedCoverUrls = [];
    this.mounted = false;
    this.sourcePickerOpen = false;
    this.topFadeProgress = 0;
    this.scrollResetRequest += 1;
    this.measurementKey += 1;
    this.headerInputs = '';
    this.measurements.clear();
  }

  private onGeometryInputsChanged(): void {
    if (!this.mounted) return;
    const metrics = ReaderWindowCoordinator.metrics();
    const inputs = JSON.stringify([metrics.windowRect.width, metrics.systemFontScale,
      metrics.densityPixels, metrics.ready, this.expandedLayout]);
    if (inputs === this.headerInputs) return;
    this.headerInputs = inputs;
    this.measurementKey += 1;
  }

  private recordHeaderHeight(height: number, presentedKey: number): void {
    if (!this.mounted || presentedKey !== this.measurementKey || height <= 0) return;
    if (this.measurements.record('discover:header', height, presentedKey)) this.measurementRevision += 1;
  }

  private readFeedbackIdentity(): string {
    return `${this.presentation.operation?.generation ?? 0}:${this.presentation.operation?.fact ?? ''}:${this.presentation.loading ? 1 : 0}`;
  }

  private onPresentationChanged(): void {
    this.rowPress.cancel();
    if (this.sourcePickerOpen && this.presentation.sources.length <= 1) {
      this.sourcePickerOpen = false;
    }
    this.syncKindRows();
    this.syncBookDataSource();
    if (this.mounted && this.scrollResetGeneration !== this.presentation.scrollResetGeneration) {
      this.scrollResetGeneration = this.presentation.scrollResetGeneration;
      const request = ++this.scrollResetRequest;
      const ui = this.getUIContext();
      ui.postFrameCallback(new ReaderPostLayoutFrame(ui, (): void => {
        if (this.mounted && this.scrollResetRequest === request) {
          this.discoverScroller.scrollEdge(Edge.Top);
          this.topFadeProgress = 0;
        }
      }));
    }
    const identity = this.readFeedbackIdentity();
    if (!this.mounted || identity === this.lastReadFeedback) return;
    this.lastReadFeedback = identity;
    const operation = this.presentation.operation;
    if (this.presentation.loading || this.presentation.books.length === 0 ||
      (operation?.fact !== 'refreshFailed' && operation?.fact !== 'partial')) return;
    try { this.transientFeedback.show(() => this.getUIContext(), { message: this.recovery().message, duration: READER_FEEDBACK_EXTENDED_MS }, (): boolean => this.mounted); } catch (_) { /* Recovery toast is best-effort; recovery banner still shows the message. */ }
  }

  private nativeChrome(): boolean {
    return isReaderNativeChromeStyle(this.navigationPreferences);
  }

  private safeTop(): number {
    return Math.max(0, this.headerTopSafeInset);
  }

  private refreshRightInset(_revision: number): number {
    return readerPrimaryActionRightInset(readerInteractiveSafeRight(ReaderWindowCoordinator.metrics()), this.contentFrame().right);
  }

  private onNavigationAppearanceChanged(): void {
    if (!this.nativeChrome()) this.topFadeProgress = 0;
  }

  private updateTopFadeProgress(): void {
    if (!this.mounted || !this.nativeChrome()) return;
    try {
      const y = this.discoverScroller.currentOffset()?.yOffset;
      const next = readerTopFadeProgress(readerScrollDistanceFromTop(y, this.safeTop()));
      if (next !== this.topFadeProgress) this.topFadeProgress = next;
    } catch (_detached) { /* Scroller may be detached during teardown. */ }
  }

  build() {
    Stack() {
      MainTabShell({
        activeTab: 'discover', headerKind: 'floating',
        headerVisible: !this.nativeChrome(),
        sharedBottomNavigationHeight: this.sharedBottomNavigationHeight,
        headerMeasurementKey: this.measurementKey,
        onMainTab: (key: string): void => this.onMainTab(key),
        header: (): void => { this.homeTopBar(); },
        content: (): void => { this.discoverBody(); },
        overlayContent: (): void => { this.nativeRefreshOverlay(); },
        onHeaderHeightChange: (height: number, presentedKey?: number): void =>
          this.recordHeaderHeight(height, presentedKey ?? -1),
      });
      ReaderBottomSheet({
        visible: this.sourcePickerOpen && this.presentation.sources.length > 1,
        specId: 'settings-select',
        surfaceWidth: resolveSheetSpec('settings-select').maxWidth,
        hasHeader: true,
        scheme: this.appThemeScheme,
        reduceMotion: this.reduceMotion,
        hostTransientToast: true,
        nativeId: 'reader-discover-source-picker',
        onRequestClose: (): void => { this.sourcePickerOpen = false; },
        header: (): void => { this.sourcePickerHeader(); },
        content: (): void => { this.sourcePickerList(); },
      });
    }.width('100%').height('100%');
  }

  @Builder
  private sourcePickerHeader() {
    ReaderBoundedSurfaceHeader({
      specId: 'settings-select',
      title: '选择发现书源',
      showCloseButton: true,
      onClose: (): void => { this.sourcePickerOpen = false; },
    });
  }

  @Builder
  private sourcePickerList() {
    Column({ space: 6 }) {
      ForEach(this.presentation.sources, (source: DiscoverSource, index: number): void => {
        Button({ type: ButtonType.Normal, stateEffect: false }) {
          Row({ space: 10 }) {
            Column({ space: 2 }) {
              Text(source.name)
                .width('100%')
                .fontFamily(TYPE_APP_SECTION_LABEL.fontFamily)
                .fontWeight(index === this.presentation.activeSourceIndex ? FontWeight.Medium : FontWeight.Normal)
                .fontSize(14)
                .lineHeight('19fp')
                .fontColor(readerAppColor(index === this.presentation.activeSourceIndex ? 'TOK_PRIMARY_TEXT' : 'TOK_INK', this.appThemeScheme))
                .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis });
              Text(readerSourceCategoryLabel(source.category))
                .fontSize(11.5)
                .lineHeight('15fp')
                .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme));
            }.layoutWeight(1).alignItems(HorizontalAlign.Start);
            if (index === this.presentation.activeSourceIndex) {
              ReaderSymbolIcon({
                symbol: readerUiSymbol('check'),
                iconSize: 16,
                iconColor: readerAppColor('TOK_PRIMARY_DARK', this.appThemeScheme),
              });
            }
          }
          .width('100%')
          .constraintSize({ minHeight: 48 })
          .padding({ left: 12, right: 12, top: 8, bottom: 8 })
          .alignItems(VerticalAlign.Center)
          .borderRadius(12)
          .backgroundColor(readerAppColor(index === this.presentation.activeSourceIndex ? 'TOK_PRIMARY_SOFT' : 'TOK_SURFACE_FIELD', this.appThemeScheme))
          .border({
            width: TOK_BORDER_W,
            color: readerAppColor(index === this.presentation.activeSourceIndex ? 'TOK_PRIMARY_BORDER' : 'TOK_LINE', this.appThemeScheme),
          });
        }
        .width('100%')
        .padding(0)
        .backgroundColor(Color.Transparent)
        .borderRadius(12)
        .accessibilitySelected(index === this.presentation.activeSourceIndex)
        .onClick((): void => {
          this.sourcePickerOpen = false;
          if (index !== this.presentation.activeSourceIndex) {
            this.onSelectSource(index);
          }
        });
      }, (source: DiscoverSource, index: number): string => `${source.sourceId}:${index}`);
    }.width('100%').padding({
      left: resolveSheetSpec('settings-select').horizontalInset,
      right: resolveSheetSpec('settings-select').horizontalInset,
      bottom: 12,
    });
  }

  @Builder
  private discoverBody() {
    ReaderImmersiveTopContent({
      immersiveEnabled: this.nativeChrome(), safeTop: this.safeTop(), progress: this.topFadeProgress,
      scheme: this.appThemeScheme, effects: isReaderRealtimeBlurEnabled(this.navigationPreferences),
      content: (): void => { this.discoverContent(); },
    });
  }

  @Builder
  private nativeRefreshOverlay() {
    if (this.nativeChrome() && this.floatingActionsHost === 'floatingFallback') {
      Stack({ alignContent: Alignment.TopEnd }) {
        ReaderFloatingGlassButton({
          symbol: readerUiSymbol('refresh'),
          identity: 'reader-discover-refresh', label: '刷新', actionEnabled: !this.presentation.loading,
          scheme: this.appThemeScheme, systemScheme: this.systemScheme, navigationPreferences: this.navigationPreferences,
          onAction: (): void => this.onRefresh(),
        });
      }
      .width('100%').height('100%')
      .padding({ top: this.safeTop() + READER_PRIMARY_ACTION_TOP_GAP_VP,
        right: this.refreshRightInset(this.readerWindowMetricsRevision) })
      .hitTestBehavior(HitTestMode.Transparent)
      .responseRegion(readerLayoutCarrierResponseRegion());
    }
  }

  @Builder
  private refreshAction() {
    ReaderIconButton({
      symbol: readerUiSymbol('refresh'),
      specId: 'toolbar-standard',
      accessibilityLabel: '刷新',
      focusId: 'reader-discover-refresh',
      actionEnabled: !this.presentation.loading,
      onTap: (): void => this.onRefresh(),
    });
  }

  @Builder
  private homeTopBar() {
    Row() {
      if (this.isRailActive()) { Blank().width(readerMainRailLeading()); }
      Column() {
        AppTopBar({
          title: '发现',
          floating: true,
          centered: true,
          floatingContentMaxWidth: this.contentFrame().width,
          trailing: (): void => { this.refreshAction(); },
        });
      }.layoutWeight(1);
    }.width('100%');
  }

  @Builder
  private discoverContent() {
    List({ space: 0, scroller: this.discoverScroller }) {
      if (this.nativeChrome()) {
        ListItem() {
          ReaderTabLargeTitle({ title: '发现', scheme: this.appThemeScheme,
            trailingReserve: 48 + Math.max(0, this.refreshRightInset(this.readerWindowMetricsRevision) +
              READER_FLOATING_ACTION_DISC_MARGIN_VP - this.contentFrame().right) });
        }
      }
      if (this.presentation.books.length > 0 && this.recovery().canRetry) {
        ListItem() { Column() { this.operationFeedback(); }.width('100%').margin({ bottom: 7 }); }
      }
      ListItem() { Column() { this.currentSourceCard(); }.width('100%').margin({ bottom: 7 }); }
      if (this.presentation.kinds.length > 0) {
        ListItem() { Column() { this.categoryChips(); }.width('100%').margin({ bottom: 7 }); }
        ListItem() { Column() { this.categoryStatus(); }.width('100%').margin({ bottom: 7 }); }
      }
      ListItem() { Column() { this.rankingHeader(); }.width('100%').margin({ bottom: 7 }); }
      if (this.presentation.books.length === 0) {
        ListItem() {
          Column() {
            ReaderPageState({ padded: false, title: this.presentation.loading ? '正在读取发现内容' : this.recovery().canRetry ? '内容读取失败' : '暂无发现内容',
              message: this.presentation.loading ? '请稍候' : this.presentation.statusMessage,
              loading: this.presentation.loading, actionLabel: this.recovery().canRetry ? '重试' : '',
              onAction: (): void => this.onRetryRead(this.recovery().generation) })
              .padding({ top: 24, bottom: 24 });
            this.paginationRow();
          }.width('100%')
            .borderRadius(8)
            .clip(true);
        }
      } else {
        LazyForEach(this.bookDataSource, (entry: DiscoverBookRowEntry): void => {
          ListItem() {
            DiscoverBookRowCard({
              entry,
              pressed: this.pressed === entry.key,
              reduceMotion: this.reduceMotion,
              onPress: (event: TouchEvent): void => { this.rowPress.observe(event, entry.key, this.mounted); },
              scheme: this.appThemeScheme,
              onCoverError: (url: string, generation: number): void => this.handleCoverError(url, generation),
              onOpen: (book: DiscoverBook): void => {
                if (!this.mounted) return;
                const current = this.lookupCurrentBook(book);
                if (current !== undefined) this.onOpenBook(current);
              },
            });
          }
        }, (entry: DiscoverBookRowEntry): string => this.bookDataSource.renderKey(entry));
        ListItem() {
          Column() { this.paginationRow(); }
            .width('100%')
            .backgroundColor(readerAppColor('TOK_CARD_BG', this.appThemeScheme))
            .border({
              width: { left: TOK_BORDER_W, right: TOK_BORDER_W, bottom: TOK_BORDER_W },
              color: readerAppColor('TOK_LINE_STRONG', this.appThemeScheme),
            })
            .borderRadius({ bottomLeft: 8, bottomRight: 8 })
            .clip(true);
        }
      }
    }
    .height('100%')
    .width('100%')
    .padding({ left: this.contentFrame().left, right: this.contentFrame().right })
    .contentStartOffset(this.nativeChrome() ? this.safeTop() : this.pageGeometry().content.startInset)
    .contentEndOffset(this.pageGeometry().content.endInset)
    .maintainVisibleContentPosition(this.nativeChrome())
    .scrollBar(BarState.Off)
    .onScrollStart((): void => this.rowPress.cancel())
    .onWillStartDragging((): void => { this.scrollResetRequest += 1; })
    .onWillScroll((_offset: number, _state: ScrollState, source: ScrollSource): void => {
      if (source === ScrollSource.DRAG || source === ScrollSource.FLING || source === ScrollSource.OTHER_USER_INPUT ||
        source === ScrollSource.SCROLL_BAR || source === ScrollSource.SCROLL_BAR_FLING) this.scrollResetRequest += 1;
    })
    .onDidScroll((): void => this.updateTopFadeProgress())
    .onScrollIndex((): void => this.updateTopFadeProgress())
    .onScrollStop((): void => this.updateTopFadeProgress());
  }

  private recovery(): ReaderRecoveryView {
    const operation = this.presentation.operation;
    if (operation === undefined || (operation.fact !== 'failed' && operation.fact !== 'refreshFailed' &&
      operation.fact !== 'partial')) return { message: '', visible: false, canRetry: false, generation: 0 };
    return readerRecoveryView(undefined, operation);
  }

  @Builder
  private operationFeedback() {
    if (this.presentation.books.length > 0 && this.recovery().canRetry) {
      ReaderRecoveryAction({ label: '刷新内容', generation: this.recovery().generation,
        onReconcile: (generation: number): void => this.onRetryRead(generation) });
    }
  }

  private bottomContentInset(): number {
    if (this.readerWindowMetricsRevision < 0) return TOK_SPACE_SM;
    return this.isRailActive() ? readerMainRailBottomInset() : readerFloatingTabContentInset(ReaderWindowCoordinator.metrics());
  }

  private isRailActive(): boolean {
    return readerMainNavigationMode(this.wideNavigationRail, this.mainViewportRevision, this.readerWindowMetricsRevision) === 'rail';
  }

  private pageGeometry(): ReaderPageGeometry {
    const metrics = ReaderWindowCoordinator.metrics();
    const input = readerDiscoverPageGeometryInput(metrics, this.isRailActive() ? readerMainRailLeading() : 0);
    input.measurementRevision = this.measurementRevision;
    input.headerHeight = this.measurements.readForGeneration('discover:header', this.measurementKey, readerPageContentStartInset());
    input.contentGap = TOK_SPACE_XS;
    input.contentEndInset = this.bottomContentInset();
    return resolveReaderPageGeometry(input);
  }

  private canCycle(): boolean {
    return this.mounted && !this.presentation.loading && this.presentation.sources.length > 1;
  }

  @Builder
  private currentSourceCard() {
    Row({ space: TOK_SPACE_CONTROL_INLINE }) {
      Stack({ alignContent: Alignment.Center }) {
        ReaderSymbolIcon({
          symbol: readerUiSymbol('sourceStack'),
          iconSize: 20,
          iconColor: readerAppColor('TOK_PRIMARY_DARK', this.appThemeScheme),
        });
      }
      .width(34)
      .constraintSize({ minHeight: 34 })
      .borderRadius(17)
      .backgroundColor(readerAppColor('app.discover.sourceIconSurface', this.appThemeScheme));

      Column({ space: 3 }) {
        Text(this.currentSourceName())
          .width('100%')
          .fontFamily(TYPE_APP_SECTION_LABEL.fontFamily)
          .fontWeight(TYPE_APP_SECTION_LABEL.fontWeight)
          .fontSize(TYPE_APP_SECTION_LABEL.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_APP_SECTION_LABEL.lineHeightFp, TYPE_APP_SECTION_LABEL.fontSizeFp))
          .fontColor(readerAppColor('TOK_INK', this.appThemeScheme))
          .maxLines(this.systemFontScale >= 1.6 ? 2 : 1)
          .textOverflow({ overflow: TextOverflow.Ellipsis });

        Text(this.presentation.sources.length > 0 ?
          `${this.presentation.activeSourceIndex + 1}/${this.presentation.sources.length}${this.canCycle() ? ' · 点击切换书源' : ''}` :
          '没有已启用发现的书源')
          .width('100%')
          .fontFamily(TYPE_DISCOVER_SOURCE_META.fontFamily)
          .fontWeight(TYPE_DISCOVER_SOURCE_META.fontWeight)
          .fontSize(TYPE_DISCOVER_SOURCE_META.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_DISCOVER_SOURCE_META.lineHeightFp, TYPE_DISCOVER_SOURCE_META.fontSizeFp))
          .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
          .maxLines(this.systemFontScale >= 1.6 ? 2 : 1)
          .textOverflow({ overflow: TextOverflow.Ellipsis });
      }
      .layoutWeight(1)
      .alignItems(HorizontalAlign.Start);

      if (this.presentation.sources.length > 1) {
        ReaderSymbolIcon({
          symbol: readerUiSymbol('chevronDown'),
          iconSize: 20,
          iconColor: readerAppColor('TOK_MUTED', this.appThemeScheme),
        });
      }
    }
    .width('100%')
    .constraintSize({ minHeight: 58 })
    .padding({ left: TOK_SPACE_SM, right: 13.1 })
    .alignItems(VerticalAlign.Center)
    .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_CARD_BG_HI', this.appThemeScheme),
      this.appThemeScheme, 8, 8, this.canCycle(), this.pressed === 'source', false))
    .scale(readerPressScale(this.pressed === 'source', this.reduceMotion))
    .opacity(readerPressOpacity(this.pressed === 'source', this.reduceMotion))
    .onTouch((event: TouchEvent): void => { this.rowPress.observe(event, 'source', this.canCycle()); })
    .border({ width: TOK_BORDER_W, color: readerAppColor('app.discover.sourceBorder', this.appThemeScheme) })
    .onClick((): void => { if (this.canCycle()) this.sourcePickerOpen = true; });
  }

  private syncKindRows(): void {
    const kinds = indexedListRows(this.presentation.kinds, (kind: DiscoverKind): string =>
      JSON.stringify([kind.title, kind.url]));
    this.kindRows.syncRows(kinds, (row: IndexedListRow<DiscoverKind>): string => row.id,
      (prev: IndexedListRow<DiscoverKind>, next: IndexedListRow<DiscoverKind>): boolean => prev.index !== next.index);
  }

  @Builder
  private categoryChips() {
    List({ space: 7 }) {
      LazyForEach(this.kindRows, (row: IndexedListRow<DiscoverKind>): void => {
        ListItem() {
          ReaderButton({ scheme: this.appThemeScheme, specId: 'discover-category', label: row.value.title,
            primary: this.presentation.activeKindIndex === row.index, actionEnabled: !this.presentation.loading,
            onAction: (): void => this.onSelectKind(row.index) });
        }
      }, (row: IndexedListRow<DiscoverKind>): string => this.kindRows.renderKey(row));
    }.width('100%').constraintSize({ minHeight: 44 })
      .padding({ right: TOK_SPACE_XS }).listDirection(Axis.Horizontal)
      .alignListItem(ListItemAlign.Center).scrollBar(BarState.Off);
  }

  @Builder
  private categoryStatus() {
    Text(this.currentFilterText())
      .width('100%')
      .fontFamily(TYPE_DISCOVER_FILTER_VALUE.fontFamily)
      .fontWeight(TYPE_DISCOVER_FILTER_VALUE.fontWeight)
      .fontSize(TYPE_DISCOVER_FILTER_VALUE.fontSizeFp)
      .lineHeight(readerLineHeightFp(TYPE_DISCOVER_FILTER_VALUE.lineHeightFp, TYPE_DISCOVER_FILTER_VALUE.fontSizeFp))
      .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
      .maxLines(this.systemFontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis })
      .padding({ left: 2, right: 2 });
  }

  @Builder
  private rankingHeader() {
    Text('排行榜')
      .width('100%')
      .fontFamily(TYPE_DISCOVER_RANK_TITLE.fontFamily)
      .fontWeight(TYPE_DISCOVER_RANK_TITLE.fontWeight)
      .fontSize(TYPE_DISCOVER_RANK_TITLE.fontSizeFp)
      .lineHeight(readerLineHeightFp(TYPE_DISCOVER_RANK_TITLE.lineHeightFp, TYPE_DISCOVER_RANK_TITLE.fontSizeFp))
      .fontColor(readerAppColor('TOK_INK', this.appThemeScheme))
      .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
      .padding({ left: 2, right: 2 });
  }

  @Builder
  private paginationRow() {
    Flex({ direction: this.systemFontScale >= 1.6 ? FlexDirection.Column : FlexDirection.Row,
      alignItems: ItemAlign.Center, space: { main: LengthMetrics.vp(TOK_SPACE_SM) } }) {
      this.pageAction(true);
      Text(`第 ${this.presentation.page} 页`)
        .layoutWeight(this.systemFontScale >= 1.6 ? undefined : 1)
        .textAlign(TextAlign.Center)
        .fontFamily(TYPE_APP_SEGMENT_LABEL.fontFamily)
        .fontWeight(TYPE_APP_SEGMENT_LABEL.fontWeight)
        .fontSize(TYPE_APP_SEGMENT_LABEL.fontSizeFp)
        .fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
      this.pageAction(false);
    }
    .width('100%')
    .constraintSize({ minHeight: 48 })
    .padding({ left: TOK_SPACE_SM, right: TOK_SPACE_SM })
    .border({ width: { top: TOK_BORDER_W }, color: readerAppColor('TOK_LINE_STRONG', this.appThemeScheme) });
  }

  @Builder
  private pageAction(previous: boolean) {
    ReaderButton({ scheme: this.appThemeScheme, specId: 'discover-page', label: previous ? '上一页' : '下一页',
      layout: this.systemFontScale >= 1.6 ? 'full' : 'intrinsic',
      primary: this.pageActionAvailable(previous), actionEnabled: this.pageActionAvailable(previous) && !this.presentation.loading,
      isBusy: this.presentation.loading, onAction: (): void => {
        if (!this.mounted || this.presentation.loading || !this.pageActionAvailable(previous)) return;
        if (previous) this.onPreviousPage();
        else this.onNextPage();
      } });
  }

  private pageActionAvailable(previous: boolean): boolean {
    return previous ? this.presentation.hasPrevious : this.presentation.hasNext;
  }

  private ensureIndexes(): void {
    const books = this.presentation.books;
    if (this.cachedBooksRef !== books) {
      this.cachedBooksRef = books;
      const map = new Map<string, DiscoverBook>();
      for (const item of books) {
        map.set(`${item.sourceId}\u0000${item.bookId}`, item);
      }
      this.cachedBookByKey = map;
    }
    const failed = this.failedCoverUrls;
    if (this.cachedFailedUrlsRef !== failed) {
      this.cachedFailedUrlsRef = failed;
      this.cachedFailedUrlSet = new Set<string>(failed);
    }
  }

  private syncBookDataSource(): void {
    this.ensureIndexes();
    const generation = this.presentation.operation?.generation ?? 0;
    const rows = this.presentation.books.map((book: DiscoverBook, index: number): DiscoverBookRowEntry => {
      const url = bookCoverDisplayUrl(book.coverUrl);
      return { key: JSON.stringify([book.sourceId, book.bookId]), book, generation,
        coverUrl: url !== undefined && !this.cachedFailedUrlSet.has(url) ? url : '',
        isFirst: index === 0, scheme: this.appThemeScheme };
    });
    this.bookDataSource.syncRows(rows, (row: DiscoverBookRowEntry): string => row.key,
      (prev: DiscoverBookRowEntry, next: DiscoverBookRowEntry): boolean =>
        (next.coverUrl.length > 0 && prev.generation !== next.generation) ||
        prev.scheme !== next.scheme || prev.isFirst !== next.isFirst || prev.coverUrl !== next.coverUrl ||
        prev.book.name !== next.book.name || prev.book.author !== next.book.author ||
        prev.book.intro !== next.book.intro || prev.book.category !== next.book.category);
  }

  private lookupCurrentBook(snapshot: DiscoverBook): DiscoverBook | undefined {
    this.ensureIndexes();
    return this.cachedBookByKey.get(`${snapshot.sourceId}\u0000${snapshot.bookId}`);
  }

  private handleCoverError(url: string, generation: number): void {
    if (!this.mounted || generation !== (this.presentation.operation?.generation ?? 0) ||
      !this.presentation.books.some((book: DiscoverBook): boolean => bookCoverDisplayUrl(book.coverUrl) === url)) return;
    BookCoverFailureCache.recordFailure(url);
    if (this.failedCoverGeneration !== generation) {
      this.failedCoverGeneration = generation;
      this.failedCoverUrls = BookCoverFailureCache.snapshotUrls();
    }
    const next = rememberBookCoverFailure(this.failedCoverUrls, url);
    if (next !== this.failedCoverUrls) this.failedCoverUrls = next;
  }

  private onMainTab(key: string): void {
    if (key === 'bookshelf') {
      this.onBack();
    } else if (key === 'settings') {
      this.onSettingsRequested();
    }
    // 'discover' is this page; MainTabBar suppresses the current tab.
  }

  private contentFrame(): SurfaceHorizontalFrame {
    if (this.readerWindowMetricsRevision < 0) {
      return new SurfaceHorizontalFrame(0, 0, 0);
    }
    return this.pageGeometry().content.frame;
  }

  private currentSourceName(): string {
    return this.presentation.sources[this.presentation.activeSourceIndex]?.name ?? '书源';
  }

  private currentFilterText(): string {
    const kind = this.presentation.kinds[this.presentation.activeKindIndex]?.title ?? '未选择分类';
    return `${kind} · 第 ${this.presentation.page} 页`;
  }
}
