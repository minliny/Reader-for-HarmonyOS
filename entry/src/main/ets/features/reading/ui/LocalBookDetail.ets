import { common } from '@kit.AbilityKit';
import { resolveSheetSpec } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { isReaderNativeChromeStyle, isReaderRealtimeBlurEnabled,
  type ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import {
  acquireAppOverlayChrome,
  type ReaderOverlayChromeLease,
  type ReaderWindowChromeStyleSpec,
} from '../../../common/ReaderOverlayChromePort';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { ReaderBottomSheet } from '../../../ui/surfaces/ReaderBottomSheet';
import { ReaderBoundedSurface } from '../../../ui/surfaces/ReaderBoundedSurface';
import { ReaderBoundedSurfaceHeader } from '../../../ui/surfaces/ReaderBoundedSurfaceHeader';
import { ReaderActionMenuSurface, type ReaderMenuActionView } from '../../../ui/surfaces/ReaderActionMenuSurface';
import { ReaderIconButton } from '../../../ui/controls/ReaderIconButton';
import { readerMoreSymbol, readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { readerMorePresentation } from '../../../ui/foundation/ReaderUiSymbolCatalog';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { resolveReadingDetailShelfAction, type ReadingDetailShelfAction } from '../presentation/ReadingDetailShelfActionPolicy';
import { sourceSwitchTriggerFocusId } from '../../../common/SourceSwitchSurfaceLifecycle';
import { ReaderTransientFeedback, READER_FEEDBACK_BRIEF_MS } from '../../../ui/feedback/ReaderTransientFeedback';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { bookCoverDisplayUrl, bookCoverKindLabel, rememberBookCoverFailure } from '../../../app/library/BookCoverDisplay';
import { BookCoverFailureCache } from '../../../app/library/BookCoverFailureCache';
import { bookIntroText } from '../../../app/library/BookIntroText';
import { bookAuthorLabel } from '../../../app/library/BookAuthorMetadata';
import { ReaderStandardPage } from '../../../ui/layout/ReaderStandardPage';
import { ReaderImmersiveTopContent } from '../../../ui/layout/ReaderImmersiveTopVeil';
import { readReaderScrollerOffsetY } from '../../../ui/layout/ReaderPageScrollHost';
import { READER_STANDARD_PAGE_CONTENT_GAP, readerStandardPageSpec } from '../../../ui/layout/ReaderPageShell';
import { READER_FLOATING_ACTION_DISC_MARGIN_VP, READER_PRIMARY_ACTION_TOP_GAP_VP,
  ReaderScrollLayout, readerScrollBottomPadding, readerScrollTopPadding, readerTopFadeProgress } from '../../../ui/layout/ReaderScrollLayout';
import { READER_CIRCULAR_ACTION_RADIUS_VP, readerScaledBarHeight } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { APP_FLOATING_HEADER_BAR_HEIGHT, APP_FLOATING_HEADER_TOP_GAP, APP_HEADER_BAR_HEIGHT } from '../../../ui/foundation/ReaderHeaderMetrics';
import { isReaderPageNativeChromeActive } from '../../../ui/layout/ReaderPageChromeFrame';
import { readerFloatingBarBottomInset, readerFloatingTabBottomInset } from '../../../ui/layout/ReaderFloatingBarMetrics';
import { readerInteractiveSafeTop, readerInteractiveSafeLeft,
  readerInteractiveSafeRight } from '../../../ui/foundation/ReaderWindowMetrics';
import { DetailClippedCover, DetailCoverHeroStage } from './DetailCoverHeroStage';
import { CoverChangeSheet } from './CoverChangeSheet';
import { CoverUrlInputDialog } from './CoverUrlInputDialog';
import { type CoverChangeScenePorts, type CoverCommitTarget } from '../application/CoverChangeSession';
import {
  COVER_CHANGE_CANCEL_DRAG_VP,
  COVER_CHANGE_LONG_PRESS_MS,
  COVER_CHANGE_PRESS_FEEDBACK_DELAY_MS,
  exceedsCoverLongPressCancelDrag,
  isDefaultCoverUrl,
  resolveEffectiveCover,
} from '../../../common/reading/CoverChangePolicy';
import { triggerReaderHaptic } from '../../../ui/controls/ReaderTouchHaptic';
import { DETAIL_PAPER_CAP_GAP, DETAIL_PAPER_TOP_RADIUS, DETAIL_WIDE_CONTENT_MAX_WIDTH,
  detailCoverUsesDarkBackdrop, resolveDetailCoverHeroGeometry, resolveDetailPaperMinHeight,
  resolveDetailViewportSize, type DetailCoverHeroGeometry, type DetailCoverSize }
  from '../presentation/DetailCoverHeroPolicy';
import { detailInfoCacheText, detailInfoGroupText, detailLoadingOrBlockedMessage } from '../presentation/DetailDirectorySummaryPolicy';
import { DetailDirectorySummary } from './DetailDirectorySummary';
import { DetailSynopsis } from './DetailSynopsis';
import { DetailActionDock, detailActionDockHeight } from './DetailActionDock';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerAnimatePress, ReaderDelayedRowPress, readerPressOpacity, readerPressScale }
  from '../../../ui/foundation/ReaderPressMotion';
import { TOK_BORDER_W, TOK_SCREEN_INSET } from '../../../ui/foundation/ReaderTokens';
import {
  TYPE_APP_ROW_DETAIL,
  TYPE_APP_SEGMENT_LABEL,
  TYPE_BOOK_DETAIL_AUTHOR,
  TYPE_BOOK_DETAIL_TITLE,
  TYPE_PAGE_TITLE,
  TYPE_READER_PANEL_LABEL,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import { readerIsExpandedWidth } from '../../../ui/foundation/ReaderWidthClass';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import type { ReadingBookDetail } from '../../../common/reading/ReadingBookDetail';
import { ReaderDocumentSaveHost, type ReaderDocumentSaveResult } from '../application/ReadingPlatformBridge';
import { readerCanShareOriginal, readerOriginalBookExtension, type ReaderShareResult, type RetainedShareFile } from '../application/ReaderShareActions';
import { readerDocumentSaveMessage, readerShareMessage, readerSystemShareActions } from './ReaderSharePresentation';
import { ReaderUIVerificationProbe } from '../../../app/diagnostics/ReaderUIVerificationProbe';
import { READER_DETAIL_TRANSITION_HEADER, readerTransitionsEnabled } from '../../../ui/foundation/ReaderTransitionSignals';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import { registerReaderFonts } from '../../../ui/foundation/ReaderFonts';
import { PageBackBar } from '../../../ui/chrome/PageBackBar';
import type { ReaderSecondaryAction, ReaderSecondaryChrome } from '../../../ui/chrome/ReaderSecondaryChrome';
import { DetailDirectoryFocusFrame, buildDetailMenuActions, detailBookIsAvailable,
  detailReadingActionText, type DetailDirectoryFocusContext } from './LocalBookDetailModel';

interface DetailInfoAction {
  label: string;
  accessibilityLabel: string;
  id: string;
  symbol: Resource;
  onAction: () => void;
}

interface DetailMoreTriggerInput {
  action: ReaderSecondaryAction;
}

@Component
export struct LocalBookDetail {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  private readonly transientFeedback: ReaderTransientFeedback = new ReaderTransientFeedback();
  @StorageProp('readerAppScheme') @Watch('syncDetailChrome') private appThemeScheme: string = 'day';
  @StorageProp('readerAppForeground') @Watch('onShareForegroundChanged') private appForeground: boolean = true;
  @StorageProp('readerReduceMotion') private appReduceMotion: boolean = false;
  @StorageProp('readerWindowMetricsRevision') @Watch('updateDetailContrast') private metricsRevision: number = 0;
  @StorageProp('readerNavigationAppearancePreferences') @Watch('updateDetailContrast')
  private navigationPreferences: ReaderNavigationPreferences = defaultNavigationPreferences();
  @Prop @Watch('onBookChanged') book: ReadingBookDetail;
  @Prop @Watch('refreshCacheLabel') toc: LocalReadingTocEntry[] = [];
  @Prop sourceSwitchEnabled: boolean = false;
  @Prop groupEnabled: boolean = false;
  @Prop groupName: string = '';
  @Prop groupNameKnown: boolean = true;
  @Prop downloadsEnabled: boolean = false;
  @Prop currentChapterIndex: number = -1;
  @Prop readProgress: number = -1;
  @Prop chapterProgress: number = -1;
  @Prop @Watch('refreshCacheLabel') readingEnabled: boolean = true;
  @Prop readingBlockedReason: string = '';
  @Prop inBookshelf: boolean = true;
  @Prop removalEnabled: boolean = true;
  @Prop @Watch('cancelPress') removing: boolean = false;
  @Prop adding: boolean = false;
  @Prop cancellingAdd: boolean = false;
  @Prop @Watch('onShelfMessageChanged') shelfMessage: string = '';
  @Prop @Watch('onDirectoryFocusIdentityChanged') admissionIdentity: string = '';
  @Prop @Watch('onDirectoryFocusContextChanged') directoryFocusContext: DetailDirectoryFocusContext = 'detail';
  @Prop @Watch('onDetailTopRouteChanged') detailIsTopRoute: boolean = true;
  @Prop loadingMessage: string = '';
  @Prop @Watch('refreshCacheLabel') catalogBusy: boolean = false;
  @Prop @Watch('updateDetailContrast') headerTopSafeInset: number = -1;
  secondaryChrome: ReaderSecondaryChrome | undefined = undefined;
  isDetailActionCurrent: () => boolean = (): boolean => true;
  retainedShareFile: RetainedShareFile | undefined = undefined;
  captureDocumentSave: (() => (() => boolean)) | undefined = undefined;
  coverChangePorts: CoverChangeScenePorts | undefined = undefined;
  onContinue: () => void = (): void => {};
  onSelectChapter: (index: number) => void = (_index: number): void => {};
  onOpenDirectory: () => void = (): void => {};
  onRetryCatalog: () => void = (): void => {};
  onSwitchSource: (focusId?: string) => void = (): void => {};
  onOpenDownloads: () => void = (): void => {};
  onOpenGroup: (focusId: string) => void = (_focusId: string): void => {};
  onMoreBack: (handler: (() => boolean) | undefined, lease: string) => void =
    (_handler: (() => boolean) | undefined, _lease: string): void => {};
  onRemove: (identity?: string) => void = (_identity?: string): void => {};
  onCancelAdd: (identity?: string) => void = (_identity?: string): void => {};
  onBack: () => void = (): void => {};
  @State private cacheLabel: string = '';
  @State private viewportWidth: number = readerWindowMetrics().windowRect.width;
  @State private viewportHeight: number = readerWindowMetrics().windowRect.height;
  @State private heroScrollOffset: number = 0;
  @State private heroInsets: ReaderScrollLayout = new ReaderScrollLayout(0, 0, 'padding');
  @State private overDarkBackdrop: boolean = false;
  private statusOnHeroBackdrop: boolean = false;
  private heroLayoutActive: boolean = false;
  @State private coverRatio: number = 0;
  private observedCoverUrl: string | undefined = undefined;
  private detailChromeLease: ReaderOverlayChromeLease | undefined = undefined;
  private detailChromeKey: string = '';
  private detailChromeIdentity: string = '';
  private readonly heroScroller: Scroller = new Scroller();
  @State private moreOpen: boolean = false;
  @State private moreSheetId: string = '';
  private moreRevision: number = 0;
  private moreRestoreFocus: boolean = false;
  private pendingMoreAction: string = '';
  @State private coverPressed: boolean = false;
  private coverPressTimer: number | undefined = undefined;
  @State private coverSheetVisible: boolean = false;
  @State private coverSheetMounted: boolean = false;
  @State private coverUrlDialogOpen: boolean = false;
  @State private coverUrlDialogOpeningId: number = 0;
  @State private coverUrlApplying: boolean = false;
  private coverSheetLease: string = '';
  private coverSheetRevision: number = 0;
  private coverChangeEpoch: number = 0;
  private coverUrlApplyGeneration: number = 0;
  private coverPressStartX: number = 0;
  private coverPressStartY: number = 0;
  private coverPressActive: boolean = false;
  private coverPressDragged: boolean = false;
  private shownBookIdentity: string = '';
  @State private failedCoverUrls: string[] = [];
  private mounted: boolean = false;
  private shareGeneration: number = 0;
  private saveGeneration: number = 0;
  private savePresentationIdentity: string = '';
  @State private shareBusy: boolean = false;
  @State private savingOriginal: boolean = false;
  private pendingDirectoryFocus: string = '';
  private directoryFocusGeneration: number = 0;
  private lastShelfFeedback: string = '';
  @State private pressedKey: string = '';
  private readonly rowPress: ReaderDelayedRowPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.appReduceMotion, (): void => { this.pressedKey = key; });
  });
  private cancelPress(): void { this.rowPress.cancel(); }

  aboutToAppear(): void {
    this.mounted = true;
    if (this.heroInsets.startInset === 0 && this.heroInsets.endInset === 0) this.heroInsets = this.initialHeroInsets();
    registerReaderFonts(this.getUIContext().getFont());
    this.onBookChanged();
    this.onShelfMessageChanged();
  }

  aboutToDisappear(): void {
    this.cancelPress();
    this.clearCoverPressFeedback(false);
    this.closeMore(false);
    this.retireCoverChange();
    this.mounted = false;
    this.syncDetailChrome();
    this.retireShareAction();
    this.retireSaveOriginal();
    this.cancelDirectoryFocusRestore();
    this.transientFeedback.reset();
  }

  private refreshCacheLabel(): void {
    this.cacheLabel = detailInfoCacheText(this.book.sourceId, this.toc, this.book.contentKind === 'manga',
      this.readingEnabled, this.catalogBusy);
  }

  private onBookChanged(): void {
    this.refreshCacheLabel();
    this.onDirectoryFocusIdentityChanged();
    const identity = this.detailScrollIdentity();
    if (identity !== this.shownBookIdentity) {
      const hadShownBook = this.shownBookIdentity.length > 0;
      const previousCoverUrl = this.observedCoverUrl;
      this.shownBookIdentity = identity;
      if (hadShownBook) this.retireCoverChange();
      this.heroScrollOffset = 0;
      if (this.heroLayoutActive) {
        try { this.heroScroller.scrollEdge(Edge.Top); }
        catch (_detached) { /* The replacement Scroll starts at its own top. */ }
      }
      this.failedCoverUrls = BookCoverFailureCache.snapshotUrls();
      const nextCoverUrl = this.displayCoverUrl();
      // Reuse the measured ratio when the cover URL is unchanged so a retained Image is not left at zero.
      if (nextCoverUrl !== previousCoverUrl || previousCoverUrl === undefined) {
        this.observedCoverUrl = undefined;
        this.coverRatio = 0;
      }
    }
    this.refreshCoverSource();
    this.updateDetailContrast();
  }

  private readingEnabledNow(): boolean { return this.detailKindConfirmed() && this.readingActionAvailable(); }

  private acceptViewport(width: number, height: number): void {
    if (!this.mounted || !Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) return;
    if (Math.abs(width - this.viewportWidth) <= 0.1 && Math.abs(height - this.viewportHeight) <= 0.1) return;
    this.viewportWidth = width;
    this.viewportHeight = height;
    this.updateDetailContrast();
  }

  private resolvedViewport(): DetailCoverSize {
    this.metricsRevision;
    const windowRect = readerWindowMetrics().windowRect;
    return resolveDetailViewportSize(this.viewportWidth, this.viewportHeight, windowRect.width, windowRect.height);
  }

  private wideDetail(): boolean {
    return readerIsExpandedWidth(this.resolvedViewport().width);
  }

  private narrowHero(): boolean { return !this.wideDetail() && this.detailKindConfirmed(); }

  private safeHeroTop(): number {
    this.metricsRevision;
    const insetTop = Number.isFinite(this.headerTopSafeInset) ? this.headerTopSafeInset : 0;
    return Math.max(0, insetTop, readerInteractiveSafeTop(readerWindowMetrics()));
  }

  private heroGeometry(): DetailCoverHeroGeometry {
    const viewport = this.resolvedViewport();
    const classicHeader = !this.secondaryNativeTitle();
    const headerBottom = classicHeader ?
      Math.max(0, readerScrollTopPadding(this.heroInsets) - READER_STANDARD_PAGE_CONTENT_GAP) : 0;
    return resolveDetailCoverHeroGeometry(viewport.width, viewport.height,
      Math.max(this.safeHeroTop(), headerBottom), this.coverRatio, classicHeader);
  }

  private coverKind(): string { return bookCoverKindLabel(this.book.sourceId, this.book.contentKind, this.book.kind); }

  private coverAuthor(): string {
    return bookAuthorLabel(this.book.author, this.book.authorIdentity, this.book.sourceVersion);
  }

  private compactMetadata(): string {
    const category = this.book.contentKind === 'manga' ? '漫画' : '小说';
    const status = this.book.sourceId === 'local' ? '本地藏书' : '在线书籍';
    return [this.coverAuthor(), category, status].filter((part: string): boolean => part.length > 0).join(' · ');
  }

  @Builder
  private bookHeading() {
    Column({ space: 5 }) {
      Text(this.book.title)
        .width('100%').textAlign(TextAlign.Center)
        .fontFamily(TYPE_BOOK_DETAIL_TITLE.fontFamily)
        .fontWeight(TYPE_BOOK_DETAIL_TITLE.fontWeight)
        .fontSize(TYPE_BOOK_DETAIL_TITLE.fontSizeFp)
        .lineHeight(readerLineHeightFp(TYPE_BOOK_DETAIL_TITLE.lineHeightFp, TYPE_BOOK_DETAIL_TITLE.fontSizeFp))
        .id('detail-book-title')
        .fontColor(readerAppColor('TOK_INK', this.appThemeScheme))
        .maxLines(this.systemFontScale >= 1.6 ? 3 : 2).textOverflow({ overflow: TextOverflow.Ellipsis });
      Text(this.compactMetadata())
        .width('100%').textAlign(TextAlign.Center)
        .fontFamily(TYPE_BOOK_DETAIL_AUTHOR.fontFamily)
        .fontWeight(TYPE_BOOK_DETAIL_AUTHOR.fontWeight)
        .fontSize(TYPE_BOOK_DETAIL_AUTHOR.fontSizeFp)
        .lineHeight(readerLineHeightFp(TYPE_BOOK_DETAIL_AUTHOR.lineHeightFp, TYPE_BOOK_DETAIL_AUTHOR.fontSizeFp))
        .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
        .maxLines(this.systemFontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis });
    }.width('100%');
  }

  @Builder
  private widePinnedHero() {
    Column({ space: 12 }) {
      Stack() {
        DetailClippedCover({ coverUrl: this.displayCoverUrl(), title: this.book.title, kindLabel: this.coverKind(),
          author: this.coverAuthor(), naturalRatio: this.coverRatio, coverWidth: 88, coverHeight: 122,
          pressed: this.coverPressed, reduceMotion: this.appReduceMotion,
          onCoverRatio: this.coverRatioHandler(), onCoverError: this.coverFailureHandler() });
      }
      .width(88).height(122)
      .backgroundColor(Color.Transparent)
      .accessibilityText(this.inBookshelf ? '长按更换封面' : '加入书架后可更换封面')
      .onTouch((event: TouchEvent): void => this.observeCoverTouch(event))
      .priorityGesture(LongPressGesture({
        fingers: 1,
        repeat: false,
        duration: COVER_CHANGE_LONG_PRESS_MS,
        allowableMovement: this.coverLongPressAllowableMovementPx(),
      }).onAction((): void => this.triggerCoverLongPress()));
      this.bookHeading();
    }
    .width(228)
    .padding(16)
    .alignItems(HorizontalAlign.Center)
    .backgroundColor(readerAppColor('TOK_CARD_BG', this.appThemeScheme))
    .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appThemeScheme) })
    .borderRadius(16);
  }

  @Builder
  private sourceCard() {
    Column() {
      Row({ space: 8 }) {
        ReaderSymbolIcon({ symbol: readerUiSymbol('source'), iconSize: 15,
          iconColor: readerAppColor('TOK_PRIMARY_DARK', this.appThemeScheme) });
        Text(this.book.sourceId === 'local' ? '本地文件' : ((this.book.sourceName ?? '').trim() || '书源未知'))
          .layoutWeight(1).constraintSize({ minWidth: 0 })
          .fontFamily(TYPE_READER_PANEL_LABEL.fontFamily).fontWeight(FontWeight.Medium)
          .fontSize(TYPE_READER_PANEL_LABEL.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_READER_PANEL_LABEL.lineHeightFp, TYPE_READER_PANEL_LABEL.fontSizeFp))
          .fontColor(readerAppColor('TOK_INK', this.appThemeScheme))
          .maxLines(this.systemFontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis });

        if (this.sourceSwitchEnabled && this.book.sourceId !== 'local') this.sourceSwitchPill();
      }.width('100%').constraintSize({ minHeight: 44 }).padding({ left: 12, right: 12 }).alignItems(VerticalAlign.Center);

      if (this.groupEnabled || this.downloadsEnabled) {
        Divider().strokeWidth(TOK_BORDER_W).color(readerAppColor('TOK_LINE', this.appThemeScheme))
          .accessibilityLevel('no').hitTestBehavior(HitTestMode.None);
        Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center }) {
          if (this.groupEnabled) {
            this.infoAction({ label: detailInfoGroupText(this.inBookshelf, this.groupNameKnown ? this.groupName : undefined),
              accessibilityLabel: '分组',
              id: 'reader-detail-info-group', symbol: readerUiSymbol('folder'),
              onAction: (): void => { if (this.groupEnabled) this.onOpenGroup('reader-detail-info-group'); } });
          }
          if (this.groupEnabled && this.downloadsEnabled) {
            Divider().vertical(this.systemFontScale < 1.6)
              .height(this.systemFontScale >= 1.6 ? TOK_BORDER_W : 20)
              .width(this.systemFontScale >= 1.6 ? '100%' : TOK_BORDER_W).strokeWidth(TOK_BORDER_W)
              .color(readerAppColor('TOK_LINE', this.appThemeScheme))
              .accessibilityLevel('no').hitTestBehavior(HitTestMode.None);
          }
          if (this.downloadsEnabled) {
            this.infoAction({ label: this.cacheLabel, accessibilityLabel: '缓存与下载',
              id: 'reader-detail-info-cache', symbol: readerUiSymbol('download'),
              onAction: (): void => { if (this.downloadsEnabled) this.onOpenDownloads(); } });
          }
        }.width('100%');
      }
    }
    .width('100%').alignItems(HorizontalAlign.Start)
    .backgroundColor(readerAppColor('TOK_CARD_BG', this.appThemeScheme))
    .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appThemeScheme) })
    .borderRadius(16).clip(true);
  }

  @Builder
  private sourceSwitchPill() {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Row({ space: 4 }) {
        ReaderSymbolIcon({ symbol: readerUiSymbol('switchHorizontal'), iconSize: 13,
          iconColor: readerAppColor('TOK_PRIMARY_DARK', this.appThemeScheme) });
        Text('换源')
          .fontFamily(TYPE_APP_SEGMENT_LABEL.fontFamily).fontWeight(FontWeight.Medium)
          .fontSize(12).lineHeight('16fp').fontColor(readerAppColor('TOK_PRIMARY_DARK', this.appThemeScheme));
      }.scale(readerPressScale(this.pressedKey === 'source', this.appReduceMotion))
        .opacity(readerPressOpacity(this.pressedKey === 'source', this.appReduceMotion))
        .hitTestBehavior(HitTestMode.None)
        .id('reader-detail-source-pill').constraintSize({ minHeight: 30 })
        .padding({ top: 7, right: 12, bottom: 7, left: 10 })
        .alignItems(VerticalAlign.Center)
        .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_PRIMARY_SOFT', this.appThemeScheme), this.appThemeScheme,
          15, 15, this.acceptsDetailInput() && !this.removing, this.pressedKey === 'source', false));
    }
    .constraintSize({ minWidth: 44, minHeight: 44 }).padding(0)
    .backgroundColor(Color.Transparent).borderRadius(0)
    .id(sourceSwitchTriggerFocusId(this.book.sourceId, this.book.bookId, 'detail-source'))
    .enabled(this.acceptsDetailInput() && !this.removing)
    .accessibilityText('更换书源')
    .onTouch((event: TouchEvent): void => {
      this.rowPress.observe(event, 'source', this.acceptsDetailInput() && this.sourceSwitchEnabled && !this.removing);
    })
    .onClick((): void => {
      if (this.acceptsDetailInput() && this.sourceSwitchEnabled && !this.removing) {
        this.onSwitchSource(sourceSwitchTriggerFocusId(this.book.sourceId, this.book.bookId, 'detail-source'));
      }
    });
  }

  @Builder
  private infoAction($$: DetailInfoAction) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Row({ space: 6 }) {
        ReaderSymbolIcon({ symbol: $$.symbol, iconSize: 14,
          iconColor: readerAppColor('TOK_PRIMARY_DARK', this.appThemeScheme) });
        Text($$.label)
          .layoutWeight(1).constraintSize({ minWidth: 0 })
          .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontSize(12).lineHeight('16fp')
          .fontColor(readerAppColor('TOK_INK', this.appThemeScheme))
          .maxLines(this.systemFontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis });
        ReaderSymbolIcon({ symbol: readerUiSymbol('chevronRight'), iconSize: 12,
          iconColor: readerAppColor('TOK_MUTED', this.appThemeScheme) });
      }.width('100%').alignItems(VerticalAlign.Center);
    }
    .scale(readerPressScale(this.pressedKey === $$.id, this.appReduceMotion))
    .opacity(readerPressOpacity(this.pressedKey === $$.id, this.appReduceMotion))
    .id($$.id).flexGrow(1).width(this.systemFontScale >= 1.6 ? '100%' : 96)
    .constraintSize({ minHeight: 44 }).padding({ left: 12, right: 12 })
    .enabled(this.acceptsDetailInput() && !this.removing)
    .accessibilityText($$.label === $$.accessibilityLabel ? $$.label : `${$$.accessibilityLabel}，${$$.label}`)
    .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_CARD_BG', this.appThemeScheme), this.appThemeScheme,
      0, 0, this.acceptsDetailInput() && !this.removing, this.pressedKey === $$.id, false))
    .onTouch((event: TouchEvent): void => {
      this.rowPress.observe(event, $$.id, this.acceptsDetailInput() && !this.removing);
    })
    .onClick((): void => { if (this.acceptsDetailInput() && !this.removing) $$.onAction(); });
  }

  @Builder
  private bodyCards() {
    this.sourceCard();
    if (bookIntroText(this.book.intro).length > 0) {
      DetailSynopsis({ intro: this.book.intro, bookIdentity: this.detailScrollIdentity(),
        canToggle: (): boolean => this.acceptsDetailInput() });
    }
    DetailDirectorySummary({
      book: this.book, toc: this.toc, currentChapterIndex: this.currentChapterIndex,
      readProgress: this.readProgress, chapterProgress: this.chapterProgress, catalogBusy: this.catalogBusy,
      loadingMessage: this.loadingMessage, readingEnabled: this.readingEnabled, readingBlockedReason: this.readingBlockedReason,
      directoryFocusId: this.directoryFocusKey(), directoryEnabled: this.acceptsDetailInput() && !this.removing,
      chapterEnabled: this.readingEnabledNow() && this.acceptsDetailInput(),
      canOpenDirectory: (): boolean => this.acceptsDetailInput() && !this.removing,
      canSelectChapter: (): boolean => this.acceptsDetailInput() && this.readingEnabledNow(),
      onOpenDirectory: this.onOpenDirectory, onSelectChapter: this.onSelectChapter, onRetryCatalog: this.onRetryCatalog,
    });
    if (!this.detailBookAvailable()) {
      ReaderPageState({ padded: false, title: '书籍已移出书架', message: this.shelfMessage || '请返回书架重新导入本地文件后继续阅读。' });
    }
  }

  @Builder
  private wideDocuments() {
    Row({ space: 20 }) {
      Column() { this.widePinnedHero(); }.flexShrink(0).alignItems(HorizontalAlign.Start);
      Column({ space: 12 }) { this.bodyCards(); }.layoutWeight(1).alignItems(HorizontalAlign.Start);
    }.width('100%').alignItems(VerticalAlign.Top)
      .padding({ top: 12, bottom: 16 });
  }

  private heroQuality(): boolean {
    return this.secondaryNativeTitle() && isReaderRealtimeBlurEnabled(this.navigationPreferences);
  }

  @Builder
  private heroDocuments() {
    Scroll(this.heroScroller) {
      Stack({ alignContent: Alignment.Top }) {
        Column() {
          Blank().width('100%').height(this.heroGeometry().sheetTop)
            .hitTestBehavior(HitTestMode.None).accessibilityLevel('no');
          Column({ space: 12 }) {
            this.bookHeading();
            this.bodyCards();
          }
          .width('100%').constraintSize({ minHeight: resolveDetailPaperMinHeight(this.resolvedViewport().height) })
          .alignItems(HorizontalAlign.Center)
          .padding({
            top: this.heroGeometry().capHeight + DETAIL_PAPER_CAP_GAP, bottom: readerScrollBottomPadding(this.heroInsets) + 12,
            left: Math.max(TOK_SCREEN_INSET, readerInteractiveSafeLeft(readerWindowMetrics())),
            right: Math.max(TOK_SCREEN_INSET, readerInteractiveSafeRight(readerWindowMetrics())),
          })
          .id('reader-detail-paper')
          .borderRadius({ topLeft: DETAIL_PAPER_TOP_RADIUS, topRight: DETAIL_PAPER_TOP_RADIUS })
          .backgroundColor(readerAppColor('TOK_PAPER', this.appThemeScheme));
        }.width('100%');
        Stack()
          .id('reader-detail-cover-longpress-target')
          .width(this.heroGeometry().coverWidth)
          .height(this.heroGeometry().coverHeight)
          .margin({ top: this.heroGeometry().coverTop })
          .backgroundColor(Color.Transparent)
          .accessibilityText(this.inBookshelf ? '长按更换封面' : '加入书架后可更换封面')
          .onTouch((event: TouchEvent): void => this.observeCoverTouch(event))
          .priorityGesture(LongPressGesture({
            fingers: 1,
            repeat: false,
            duration: COVER_CHANGE_LONG_PRESS_MS,
            allowableMovement: this.coverLongPressAllowableMovementPx(),
          }).onAction((): void => this.triggerCoverLongPress()));
      }.width('100%');
    }
    .width('100%').height('100%').scrollBar(BarState.Off)
    .edgeEffect(EdgeEffect.Spring, { alwaysEnabled: true })
    .onDidScroll((): void => this.onHeroScroll());
  }

  private acceptHeroInsets(layout: ReaderScrollLayout): void {
    if (!this.mounted || !this.narrowHero()) return;
    if (Math.abs(layout.startInset - this.heroInsets.startInset) > 0.1 ||
      Math.abs(layout.endInset - this.heroInsets.endInset) > 0.1) {
      this.heroInsets = layout;
    }
  }

  private initialHeroInsets(): ReaderScrollLayout {
    const metrics = readerWindowMetrics();
    const preferences = this.navigationPreferences;
    const secondary = this.secondaryChrome?.enabled() === true;
    const nativeSecondary = secondary && this.secondaryChrome?.nativeTitle(preferences) === true;
    const nativeChrome = secondary ? nativeSecondary : isReaderPageNativeChromeActive(true, preferences, 'auto');
    const routeTop = Number.isFinite(this.headerTopSafeInset) && this.headerTopSafeInset > 0 ? this.headerTopSafeInset : 0;
    const lineHeight = TYPE_PAGE_TITLE.lineHeightFp as number;
    const floatingFallback = readerScaledBarHeight(APP_FLOATING_HEADER_BAR_HEIGHT, lineHeight, metrics.systemFontScale, 0);
    const nativeFallback = Math.min(APP_HEADER_BAR_HEIGHT * 2,
      readerScaledBarHeight(APP_HEADER_BAR_HEIGHT, lineHeight, metrics.systemFontScale, 0));
    const effectiveFloatingHeader = !nativeChrome;
    const measuredHeader = (effectiveFloatingHeader ? floatingFallback : nativeFallback) + (nativeChrome ? routeTop : 0);
    let headerTop = 0;
    let headerHeight = 0;
    if (nativeChrome) {
      const minimum = nativeFallback + routeTop;
      headerTop = 0;
      headerHeight = Math.max(minimum, measuredHeader);
    } else {
      headerHeight = measuredHeader;
      headerTop = APP_FLOATING_HEADER_TOP_GAP;
    }
    headerTop += routeTop;
    const startInset = Math.max(0, headerTop) + Math.max(0, headerHeight) + READER_STANDARD_PAGE_CONTENT_GAP;
    const confirmed = this.detailKindConfirmed();
    const endInset = confirmed
      ? detailActionDockHeight() + readerFloatingTabBottomInset(metrics)
      : readerFloatingBarBottomInset(metrics, readerStandardPageSpec('management').minimumBottom);
    return new ReaderScrollLayout(startInset, endInset, 'padding');
  }

  private detailBottomBlurBand(): number {
    if (!this.heroQuality() || !this.detailKindConfirmed()) return 0;
    return this.heroInsets.endInset > 0 ? this.heroInsets.endInset :
      detailActionDockHeight() + readerFloatingTabBottomInset(readerWindowMetrics());
  }

  @Builder
  private immersionBody() {
    ReaderImmersiveTopContent({ immersiveEnabled: this.heroQuality(), safeTop: this.safeHeroTop(),
      progress: readerTopFadeProgress(this.heroScrollOffset), scheme: this.appThemeScheme,
      effects: this.heroQuality(), translucentVeil: true, bottomBlurBand: this.detailBottomBlurBand(),
      content: (): void => { this.heroStage(); },
    });
  }

  @Builder
  private heroStage() {
    DetailCoverHeroStage({
      geometry: this.heroGeometry(), coverUrl: this.displayCoverUrl(), title: this.book.title, kindLabel: this.coverKind(),
      author: this.coverAuthor(), naturalRatio: this.coverRatio, effects: this.heroQuality(), scrollOffset: this.heroScrollOffset,
      reduceMotion: this.appReduceMotion, coverPressed: this.coverPressed,
      onCoverRatio: this.coverRatioHandler(), onCoverError: this.coverFailureHandler(),
      content: (): void => { this.heroDocuments(); },
    });
  }

  @Builder
  private actionDock() {
    if (this.detailKindConfirmed()) {
      DetailActionDock({ preferences: this.navigationPreferences, scheme: this.appThemeScheme, readingLabel: this.readingActionLabel(),
        readingEnabled: this.readingEnabledNow(), removing: this.removing, shelfAction: this.shelfAction(), adding: this.adding,
        viewportWidth: this.resolvedViewport().width,
        onContinue: (): void => { if (this.acceptsDetailInput() && this.readingEnabledNow()) this.onContinue(); },
        onShelfAction: (): void => { if (this.acceptsDetailInput()) this.commitShelfAction(this.admissionIdentity); } });
    }
  }

  @Builder
  private standardContent() {
    if (this.detailKindConfirmed()) this.wideDocuments();
    else this.kindPreparationContent();
  }

  build() {
    Stack({ alignContent: Alignment.TopEnd }) {
      ReaderStandardPage({ headerTopSafeInset: Number.isFinite(this.headerTopSafeInset) ? Math.max(0, this.headerTopSafeInset) : 0, floatingHeader: true,
        secondaryChrome: this.secondaryChrome, scrollOwner: this.narrowHero() ? 'custom' : 'page',
        scrollResetKey: this.detailScrollIdentity(),
        contentMaxWidth: DETAIL_WIDE_CONTENT_MAX_WIDTH,
        footerMode: 'floating', floatingFooterVeil: this.heroQuality() && this.detailKindConfirmed(),
        reserveFloatingFooter: this.detailKindConfirmed(),
        initialFooterHeight: this.detailKindConfirmed() ? detailActionDockHeight() : 0,
        onViewportChange: (width: number, height: number): void => this.acceptViewport(width, height),
        header: (): void => this.detailHeader(),
        content: (): void => { this.standardContent(); },
        customScrollBody: (): void => { this.immersionBody(); },
        onCustomScrollLayout: (layout: ReaderScrollLayout): void => this.acceptHeroInsets(layout),
        footer: (): void => this.actionDock(),
      }).id(ReaderUIVerificationProbe.enabled() ? 'reader-book-detail-verification' : '')
        .accessibilityLevel(this.moreSheetId.length > 0 || this.coverSheetMounted || this.coverUrlDialogOpen ? 'no-hide-descendants' : 'auto')
        .onTouch((event: TouchEvent): void => {
          if (event.type === TouchType.Down && this.acceptsDetailInput()) this.cancelDirectoryFocusRestore();
        })
        .onKeyEvent((event: KeyEvent): void => {
          if (event.type === KeyType.Down && this.acceptsDetailInput()) this.cancelDirectoryFocusRestore();
        });
      if (this.moreSheetId.length > 0) {
        ForEach([this.moreSheetId], (id: string): void => {
          ReaderBottomSheet({ visible: this.moreOpen, specId: 'bookshelf-book-action',
            surfaceWidth: resolveSheetSpec('bookshelf-book-action').maxWidth, scheme: this.appThemeScheme,
            reduceMotion: this.appReduceMotion, nativeId: 'reader-detail-more-sheet', drainPendingClose: true,
            hostTransientToast: true,
            content: (): void => this.detailMoreMenu(id),
            onRequestClose: (): void => { if (id === this.moreSheetId) this.closeMore(true); },
            onClosed: (): void => this.finishMoreSheet(id) })
            .accessibilityLevel(this.moreOpen ? 'auto' : 'no-hide-descendants')
            .hitTestBehavior(this.moreOpen ? HitTestMode.Default : HitTestMode.None);
        }, (id: string): string => id);
      }
      if (this.coverSheetMounted) {
        CoverChangeSheet({
          visible: this.coverSheetVisible,
          book: this.book,
          ports: this.coverChangePorts,
          onRequestClose: (): void => this.closeCoverChangeSheet(),
          onClosed: (): void => this.finishCoverChangeSheet(),
          onOpenUrlDialog: (): void => this.openCoverUrlDialog(),
        }).accessibilityLevel(this.coverUrlDialogOpen ? 'no-hide-descendants' : 'auto')
          .hitTestBehavior(this.coverUrlDialogOpen ? HitTestMode.None : HitTestMode.Default);
        CoverUrlInputDialog({
          visible: this.coverUrlDialogOpen,
          applying: this.coverUrlApplying,
          openingId: this.coverUrlDialogOpeningId,
          pasteClipboard: this.coverChangePorts?.pasteClipboard,
          retireClipboardPaste: this.coverChangePorts?.retireClipboardPaste,
          onDismiss: (): void => this.closeCoverUrlDialog(),
          onApply: (url: string): void => { void this.applyManualCoverUrl(url); },
        });
      }
    }.width('100%').height('100%').onAppear((): void => this.updateDetailContrast());
  }

  @Builder
  private kindPreparationContent() {
    ReaderPageState({ padded: false, title: this.book.contentKind === 'audio' ? '暂不支持此类阅读' :
      this.catalogBusy ? '正在确认书籍类型…' : '书籍类型尚未确认',
      message: this.catalogBusy ? '' : detailLoadingOrBlockedMessage(this.loadingMessage, this.readingBlockedReason),
      loading: this.book.contentKind !== 'audio' && this.catalogBusy,
      actionLabel: this.book.contentKind === undefined && !this.catalogBusy ? '重试' : '',
      onAction: (): void => { if (this.acceptsDetailInput() && !this.catalogBusy) this.onRetryCatalog(); } }).padding({ top: 24, bottom: 24 });
  }

  @Builder
  private detailMoreHeader(sheetId: string) {
    ReaderBoundedSurfaceHeader({
      specId: 'bookshelf-book-action',
      title: '更多',
      showCloseButton: true,
      scheme: 'auto',
      onClose: (): void => { if (sheetId === this.moreSheetId) this.closeMore(true); },
    });
  }

  @Builder
  private detailMoreActions(id: string) {
    Column() {
      ReaderActionMenuSurface({ variant: 'bookshelf', scheme: this.appThemeScheme, actions: this.detailMenuActions(),
        actionIdPrefix: 'reader-detail-', reduceMotion: this.appReduceMotion, onAction: (action: string): void => this.chooseMoreAction(action, id) });
    }.width('100%').padding({
      left: resolveSheetSpec('bookshelf-book-action').horizontalInset,
      right: resolveSheetSpec('bookshelf-book-action').horizontalInset,
    });
  }

  @Builder
  private detailMoreMenu(id: string) {
    ReaderBoundedSurface({
      specId: 'bookshelf-book-action',
      scheme: 'auto',
      header: (): void => { this.detailMoreHeader(id); },
      actions: (): void => { this.detailMoreActions(id); },
    });
  }

  private detailKindConfirmed(): boolean {
    return this.book.contentKind === 'text' || this.book.contentKind === 'manga' ||
      (this.book.sourceId === 'local' && this.book.contentKind === undefined);
  }

  private shareActionAvailable(): boolean {
    return this.appForeground && !this.shareBusy && !this.savingOriginal && this.acceptsDetailInput() && this.detailBookAvailable();
  }

  private async saveOriginalBook(): Promise<void> {
    const book = this.book;
    const retained = this.retainedShareFile;
    const extension = readerOriginalBookExtension(book);
    if (!this.shareActionAvailable() || !readerCanShareOriginal(book) || retained === undefined || extension === undefined) return;
    const context = this.getUIContext().getHostContext() as common.UIAbilityContext | undefined;
    const identity = this.detailScrollIdentity();
    const generation = ++this.saveGeneration;
    const routeCurrent = this.captureDocumentSave?.() ?? this.isDetailActionCurrent;
    const current = (): boolean => generation === this.saveGeneration && this.mounted && routeCurrent() && this.detailBookAvailable() &&
      this.detailScrollIdentity() === identity;
    this.savingOriginal = true;
    let result: ReaderDocumentSaveResult = 'failed';
    try {
      const path = await retained(book.bookId, current);
      if (context !== undefined && path !== undefined && current()) {
        result = await new ReaderDocumentSaveHost(context).saveOriginal(path, book.title, extension, current);
      }
    } catch (_) { /* The retained bytes were unavailable for this request. */ }
    finally {
      if (generation === this.saveGeneration) {
        this.savingOriginal = false;
      }
    }
    const message = readerDocumentSaveMessage(result, '原书');
    if (message !== undefined) this.transientFeedback.show(() => this.getUIContext(), { message }, current);
  }

  private async runShareAction(action: 'book' | 'copy' | 'file'): Promise<void> {
    if (!this.shareActionAvailable()) return;
    const identity = this.detailScrollIdentity();
    const generation = ++this.shareGeneration;
    const current = (): boolean => generation === this.shareGeneration && this.appForeground &&
      this.acceptsDetailInput() && this.detailBookAvailable() && this.detailScrollIdentity() === identity;
    const actions = readerSystemShareActions(() => this.getUIContext(), this.moreFocusKey());
    const book = this.book;
    const retained = this.retainedShareFile;
    this.shareBusy = true;
    try {
      let result: ReaderShareResult;
      switch (action) {
        case 'book': result = await actions.shareBook(book, current); break;
        case 'copy': result = actions.copyBook(book, current); break;
        case 'file':
          if (retained === undefined) return;
          result = await actions.shareFile(book, retained, current);
          break;
      }
      const message = readerShareMessage(result, action === 'copy' ? '已复制书籍信息' : undefined);
      if (message !== undefined) this.transientFeedback.show(() => this.getUIContext(), { message }, current);
    } finally {
      if (generation === this.shareGeneration) this.shareBusy = false;
    }
  }

  private retireShareAction(): void {
    this.shareGeneration += 1;
    this.shareBusy = false;
  }

  private retireSaveOriginal(): void {
    this.saveGeneration += 1;
    this.savingOriginal = false;
  }

  private onShareForegroundChanged(): void {
    this.syncDetailChrome();
    if (!this.appForeground) {
      this.closeMore(false);
      this.retireCoverChange();
      this.retireShareAction();
    }
  }

  private detailScrollIdentity(): string {
    return `${this.admissionIdentity}\u0000${this.book.sourceId}\u0000${this.book.bookId}`;
  }

  private directoryFocusKey(): string {
    return `reader-detail-directory:${JSON.stringify([this.admissionIdentity, this.book.sourceId, this.book.bookId])}`;
  }

  private detailBackFocusKey(): string { return sourceSwitchTriggerFocusId(this.book.sourceId, this.book.bookId, 'detail-back'); }

  private acceptsDetailInput(): boolean {
    return this.mounted && this.directoryFocusContext === 'detail' && this.isDetailActionCurrent();
  }

  private onDirectoryFocusContextChanged(): void {
    const generation = ++this.directoryFocusGeneration;
    if (!this.mounted) return;
    this.updateDetailContrast();
    // An inactive interval cancels the frame, but preserves this directory's return target.
    if (this.directoryFocusContext === 'directory') this.pendingDirectoryFocus = this.directoryFocusKey();
    if (this.directoryFocusContext !== 'detail') {
      this.closeMore(false);
      this.retireCoverChange();
      this.retireShareAction();
      this.transientFeedback.reset();
      return;
    }
    if (this.pendingDirectoryFocus.length > 0) this.restoreDirectoryFocus(generation, this.pendingDirectoryFocus, true);
  }

  private onDirectoryFocusIdentityChanged(): void {
    this.cancelPress();
    const identity = this.detailScrollIdentity();
    if (this.savePresentationIdentity !== identity) {
      this.savePresentationIdentity = identity;
      this.retireSaveOriginal();
    }
    if (this.moreSheetId.length > 0 && !this.moreSheetId.startsWith(`${identity}:`)) this.closeMore(false);
    this.retireShareAction();
    if (this.pendingDirectoryFocus.length > 0 && this.pendingDirectoryFocus !== this.directoryFocusKey()) {
      this.cancelDirectoryFocusRestore();
    }
  }

  private cancelDirectoryFocusRestore(): void {
    if (this.pendingDirectoryFocus.length === 0) return;
    this.pendingDirectoryFocus = '';
    this.directoryFocusGeneration += 1;
  }

  private restoreDirectoryFocus(generation: number, target: string, canRetry: boolean): void {
    try {
      const context = this.getUIContext();
      context.postFrameCallback(new DetailDirectoryFocusFrame((): void => {
        if (!this.acceptsDetailInput() || generation !== this.directoryFocusGeneration ||
          target !== this.pendingDirectoryFocus || target !== this.directoryFocusKey()) return;
        if (!this.removing) {
          try {
            context.getFocusController().requestFocus(target);
            this.pendingDirectoryFocus = '';
            return;
          } catch (_unavailableTarget) {
            if (canRetry) { this.restoreDirectoryFocus(generation, target, false); return; }
          }
        }
        this.pendingDirectoryFocus = '';
        try { context.getFocusController().requestFocus(this.detailBackFocusKey()); } catch (_unavailableBack) { /* Detail back button may be unmounted; focus restoration is best-effort. */ }
      }));
    } catch (_unmounted) { /* Detail page may be unmounted before the focus frame can be scheduled. */ }
  }

  private onHeroScroll(): void {
    if (!this.mounted || !this.narrowHero()) return;
    const offset = readReaderScrollerOffsetY(this.heroScroller);
    if (offset === undefined || Math.abs(offset - this.heroScrollOffset) < 0.5) return;
    if (this.coverPressActive || this.coverPressed || this.coverPressTimer !== undefined) {
      this.coverPressActive = false;
      this.coverPressDragged = true;
      this.clearCoverPressFeedback(true);
    }
    this.heroScrollOffset = offset;
    const previousStatus = this.statusOnHeroBackdrop;
    this.resolveDetailContrast();
    if (previousStatus !== this.statusOnHeroBackdrop) this.syncDetailChrome();
  }

  private updateDetailContrast(): void {
    const heroActive = this.narrowHero();
    // Narrow and wide arrange the cover and document differently. A new
    // scroll host starts at the top instead of restoring an old pixel offset.
    if (heroActive !== this.heroLayoutActive) {
      this.heroLayoutActive = heroActive;
      this.heroScrollOffset = 0;
    }
    this.resolveDetailContrast();
    this.syncDetailChrome();
  }

  private resolveDetailContrast(): void {
    const immersive = this.narrowHero() && this.secondaryNativeTitle();
    const sheetTop = this.heroGeometry().sheetTop;
    const safeTop = this.safeHeroTop();
    const buttonCenter = safeTop + READER_PRIMARY_ACTION_TOP_GAP_VP +
      READER_FLOATING_ACTION_DISC_MARGIN_VP + READER_CIRCULAR_ACTION_RADIUS_VP;
    const buttonOnBackdrop = immersive && detailCoverUsesDarkBackdrop(this.heroScrollOffset, sheetTop, buttonCenter);
    if (buttonOnBackdrop !== this.overDarkBackdrop) this.overDarkBackdrop = buttonOnBackdrop;
    this.statusOnHeroBackdrop = immersive && detailCoverUsesDarkBackdrop(this.heroScrollOffset, sheetTop, safeTop / 2);
  }

  private onDetailTopRouteChanged(): void {
    if (this.mounted) this.syncDetailChrome();
  }

  private detailChromeRouteActive(): boolean {
    return this.detailIsTopRoute && ReaderWindowCoordinator.isDetailChromeAllowed() &&
      this.directoryFocusContext !== 'directory' && !ReaderWindowCoordinator.isReaderChromeActive();
  }

  private ownsDetailChrome(identity: string = this.detailScrollIdentity()): boolean {
    return this.mounted && this.appForeground && this.narrowHero() && this.secondaryNativeTitle() &&
      this.detailChromeRouteActive() && this.detailScrollIdentity() === identity &&
      (this.acceptsDetailInput() || (this.directoryFocusContext === 'inactive' && this.statusOnHeroBackdrop));
  }

  private syncDetailChrome(): void {
    const identity = this.detailScrollIdentity();
    const active = this.ownsDetailChrome(identity);
    const coveredByOverlay = this.detailChromeRouteActive() &&
      this.directoryFocusContext === 'inactive' && this.statusOnHeroBackdrop;
    // Keep system bars transparent (uncovered detail already did) so overlay scrims avoid an opaque white nav band.
    const transparentSystemBars = true;
    const key = active ? JSON.stringify([identity, this.statusOnHeroBackdrop, this.appThemeScheme, coveredByOverlay]) : '';
    const leaseActive = this.detailChromeLease !== undefined && this.detailChromeLease.isActive() &&
      ReaderWindowCoordinator.isAppOverlayChromeActive(this.detailChromeLease.token, this.detailChromeLease.leaseId);
    if (key === this.detailChromeKey && (key.length === 0 || leaseActive)) return;
    if (active) {
      const scheme = this.statusOnHeroBackdrop ? 'night' : this.appThemeScheme;
      const paper = readerAppColor('TOK_PAPER', this.appThemeScheme);
      const nextStyle: ReaderWindowChromeStyleSpec = {
        tone: scheme === 'night' ? 'light' : 'dark',
        underlayColor: this.statusOnHeroBackdrop ? readerAppColor('app.window.background', 'night') : paper,
        contentColor: readerAppColor('app.window.foreground', scheme),
        navigationUnderlayColor: coveredByOverlay ? '#00000000' : paper,
        navigationContentColor: readerAppColor('app.window.foreground', this.appThemeScheme),
        paperThemeId: '', transparentSystemBars,
      };
      // Update the live lease in place when identity matches so covered detail never re-acquires on top of open sheets.
      if (this.detailChromeIdentity === identity && this.detailChromeLease?.isActive() &&
        ReaderWindowCoordinator.isAppOverlayChromeActive(this.detailChromeLease.token, this.detailChromeLease.leaseId)) {
        this.detailChromeKey = key;
        this.detailChromeLease.updateStyle(nextStyle);
        return;
      }
      const previous = this.detailChromeLease;
      this.detailChromeIdentity = identity;
      this.detailChromeKey = key;
      this.detailChromeLease = acquireAppOverlayChrome('book-detail:' + identity, nextStyle, {
        owner: 'book-detail', mountId: identity,
        accepts: (): boolean => this.ownsDetailChrome(identity),
      });
      previous?.release();
      return;
    }
    const previous = this.detailChromeLease;
    this.detailChromeIdentity = '';
    this.detailChromeKey = '';
    this.detailChromeLease = undefined;
    previous?.release();
  }

  private toggleDetailMore(): void {
    if (this.moreOpen) this.closeMore(true);
    else this.openMore();
  }

  private secondaryNativeTitle(): boolean {
    this.metricsRevision;
    return this.secondaryChrome?.nativeTitle(this.navigationPreferences) === true;
  }

  private detailMoreAction(): ReaderSecondaryAction {
    const native = this.secondaryChrome?.enabled() === true ? this.secondaryNativeTitle() :
      isReaderNativeChromeStyle(this.navigationPreferences);
    return {
      label: '更多操作', id: this.moreFocusKey(), symbol: readerMoreSymbol(native),
      presentation: readerMorePresentation(native), enabled: this.detailKindConfirmed() && this.acceptsDetailInput(),
      onAction: (): void => this.toggleDetailMore(),
    };
  }

  @Builder
  private detailHeader() {
    PageBackBar({
      title: this.secondaryNativeTitle() ? '' : '书籍详情',
      floating: true, centered: true, backFocusId: this.detailBackFocusKey(),
      secondaryChrome: this.secondaryChrome, secondaryOverDarkBackdrop: this.overDarkBackdrop,
      secondaryHeaderCovered: this.moreSheetId.length > 0 || this.coverSheetMounted || this.coverUrlDialogOpen,
      secondaryActions: [this.detailMoreAction()],
      trailing: (): void => { this.detailMoreTrigger({ action: this.detailMoreAction() }); },
      onBack: (): void => { if (this.moreOpen) this.closeMore(true); else this.onBack(); },
    }).id(readerTransitionsEnabled() && !this.secondaryNativeTitle() ?
      READER_DETAIL_TRANSITION_HEADER : undefined);
  }

  @Builder
  private detailMoreTrigger($$: DetailMoreTriggerInput) {
    ReaderIconButton({ symbol: $$.action.symbol!, presentation: $$.action.presentation, specId: 'toolbar-standard',
      accessibilityLabel: $$.action.label, focusId: $$.action.id, actionScope: this.admissionIdentity,
      actionEnabled: $$.action.enabled ?? true, selectionState: this.moreOpen ? 'selected' : 'none', onTap: $$.action.onAction });
  }

  private moreFocusKey(): string { return sourceSwitchTriggerFocusId(this.book.sourceId, this.book.bookId, 'detail-more'); }

  private openMore(): void {
    if (!this.acceptsDetailInput() || !this.detailKindConfirmed() || this.moreOpen || this.moreSheetId.length > 0) return;

    const revision = ++this.moreRevision;
    const lease = `${this.detailScrollIdentity()}:${revision}`;
    this.moreSheetId = lease;
    this.syncDetailChrome();
    this.moreRestoreFocus = false;
    this.pendingMoreAction = '';
    this.moreOpen = true;
    this.clearCoverPressFeedback(false);
    this.onMoreBack((): boolean => {
      if (this.moreSheetId !== lease || !this.acceptsDetailInput()) return false;
      if (this.moreOpen) this.closeMore(true);
      return true;
    }, lease);
  }

  private closeMore(restoreFocus: boolean): void {
    if (restoreFocus && !this.moreOpen) return;
    this.moreRevision += 1;
    this.pendingMoreAction = '';
    this.moreRestoreFocus = restoreFocus;
    this.moreOpen = false;
    if (!restoreFocus) this.retireMoreSheet();
  }

  private retireMoreSheet(): void {
    const lease = this.moreSheetId;
    this.moreSheetId = '';
    this.syncDetailChrome();
    if (lease.length > 0) this.onMoreBack(undefined, lease);
  }

  private finishMoreSheet(id: string): void {
    if (id.length === 0 || id !== this.moreSheetId) return;
    const action = this.pendingMoreAction;
    const restoreFocus = this.moreRestoreFocus;
    const revision = this.moreRevision;
    this.pendingMoreAction = '';
    this.moreRestoreFocus = false;
    this.moreOpen = false;
    this.retireMoreSheet();
    if (!this.acceptsDetailInput()) return;
    if (action.length > 0) this.runMoreAction(action);
    else if (restoreFocus) this.scheduleMoreFocus(revision, this.moreFocusKey());
  }

  private scheduleMoreFocus(revision: number, id: string): void {
    try {
      const context = this.getUIContext();
      context.postFrameCallback(new DetailDirectoryFocusFrame((): void => {
        if (!this.acceptsDetailInput() || revision !== this.moreRevision) return;
        try { context.getFocusController().requestFocus(id); } catch (_) { /* More-menu trigger may be gone after the revision settles; focus is best-effort. */ }
      }));
    } catch (_) { /* Detail page may be unmounted before the focus frame can be scheduled. */ }
  }

  private detailMenuActions(): ReaderMenuActionView[] {
    return buildDetailMenuActions({
      scheme: this.appThemeScheme,
      book: this.book,
      sourceSwitchEnabled: this.sourceSwitchEnabled,
      downloadsEnabled: this.downloadsEnabled,
      groupEnabled: this.groupEnabled,
      inBookshelf: this.inBookshelf,
      removing: this.removing,
      bookAvailable: this.detailBookAvailable(),
      shareAvailable: this.shareActionAvailable(),
      retainedShareFile: this.retainedShareFile,
    });
  }

  private canChooseMoreAction(id: string): boolean {
    return this.acceptsDetailInput() && !this.removing &&
      this.detailMenuActions().some((action: ReaderMenuActionView): boolean => action.id === id && action.enabled);
  }

  private chooseMoreAction(id: string, sheetId: string): void {
    if (sheetId !== this.moreSheetId || !this.moreOpen || !this.canChooseMoreAction(id)) return;
    this.moreRevision += 1;
    this.pendingMoreAction = id;
    this.moreRestoreFocus = false;
    this.moreOpen = false;
  }

  private runMoreAction(id: string): void {
    if (!this.canChooseMoreAction(id)) return;
    switch (id) {
      case 'source': this.onSwitchSource(this.moreFocusKey()); break;
      case 'cover': this.openCoverChangeSheet(); break;
      case 'downloads': this.onOpenDownloads(); break;
      case 'group': this.onOpenGroup(this.moreFocusKey()); break;
      case 'share-book': void this.runShareAction('book'); break;
      case 'share-copy': void this.runShareAction('copy'); break;
      case 'share-file': void this.runShareAction('file'); break;
      case 'share-save': void this.saveOriginalBook(); break;
    }
  }

  private acceptsCoverLongPress(): boolean {
    return this.acceptsDetailInput() && this.detailKindConfirmed() && !this.removing &&
      this.moreSheetId.length === 0 && !this.coverSheetVisible && !this.coverUrlDialogOpen;
  }

  private coverLongPressAllowableMovementPx(): number {
    try {
      const px = Math.round(this.getUIContext().vp2px(COVER_CHANGE_CANCEL_DRAG_VP));
      return Number.isFinite(px) && px > 0 ? px : 35;
    } catch (_) {
      return 35;
    }
  }

  private clearCoverPressFeedback(animate: boolean = true): void {
    if (this.coverPressTimer !== undefined) {
      clearTimeout(this.coverPressTimer);
      this.coverPressTimer = undefined;
    }
    if (!this.coverPressed) return;
    if (animate && this.mounted) {
      readerAnimatePress(this.getUIContext(), this.appReduceMotion, (): void => { this.coverPressed = false; });
    } else {
      this.coverPressed = false;
    }
  }

  private scheduleCoverPressFeedback(): void {
    this.clearCoverPressFeedback(false);
    const timer = setTimeout((): void => {
      if (this.coverPressTimer !== timer) return;
      this.coverPressTimer = undefined;
      if (!this.mounted || !this.coverPressActive || this.coverPressDragged || !this.acceptsCoverLongPress()) return;
      readerAnimatePress(this.getUIContext(), this.appReduceMotion, (): void => { this.coverPressed = true; });
    }, COVER_CHANGE_PRESS_FEEDBACK_DELAY_MS);
    this.coverPressTimer = timer;
  }

  private observeCoverTouch(event: TouchEvent): void {
    if (!this.acceptsCoverLongPress()) {
      this.coverPressActive = false;
      this.coverPressDragged = true;
      this.clearCoverPressFeedback(true);
      return;
    }
    const touch = event.touches[0];
    if (event.type === TouchType.Down && touch !== undefined) {
      this.coverPressStartX = touch.windowX;
      this.coverPressStartY = touch.windowY;
      this.coverPressActive = true;
      this.coverPressDragged = false;
      this.scheduleCoverPressFeedback();
      return;
    }
    if (event.type === TouchType.Move && touch !== undefined && this.coverPressActive) {
      const dx = touch.windowX - this.coverPressStartX;
      const dy = touch.windowY - this.coverPressStartY;
      if (exceedsCoverLongPressCancelDrag(dx, dy)) {
        this.coverPressActive = false;
        this.coverPressDragged = true;
        this.clearCoverPressFeedback(true);
      }
      return;
    }
    if (event.type === TouchType.Up) {
      this.coverPressActive = false;
      this.coverPressDragged = false;
      this.clearCoverPressFeedback(true);
      return;
    }
    if (event.type === TouchType.Cancel) {
      this.coverPressActive = false;
      this.clearCoverPressFeedback(true);
    }
  }

  private triggerCoverLongPress(): void {
    const dragged = this.coverPressDragged;
    this.coverPressActive = false;
    this.coverPressDragged = false;
    this.clearCoverPressFeedback(true);
    if (dragged || !this.acceptsCoverLongPress()) {
      return;
    }
    triggerReaderHaptic('boundary', this.appReduceMotion);
    if (!this.inBookshelf) {
      this.transientFeedback.show(() => this.getUIContext(), {
        message: '加入书架后可更换封面',
        tone: 'info',
        duration: READER_FEEDBACK_BRIEF_MS,
        key: 'cover-change-unshelved',
      }, (): boolean => this.mounted && this.directoryFocusContext === 'detail');
      return;
    }
    this.openCoverChangeSheet();
  }

  private openCoverChangeSheet(): void {
    if (!this.inBookshelf || this.removing || this.coverChangePorts === undefined ||
      this.coverSheetVisible || this.coverSheetMounted || !this.acceptsDetailInput()) {
      return;
    }
    const revision = ++this.coverSheetRevision;
    const lease = `cover-sheet:${this.detailScrollIdentity()}:${revision}`;
    this.coverSheetLease = lease;
    this.coverSheetMounted = true;
    this.coverSheetVisible = true;
    this.syncDetailChrome();
    this.onMoreBack((): boolean => {
      if (this.coverSheetLease !== lease || !this.acceptsDetailInput()) return false;
      if (this.coverUrlDialogOpen) {
        this.closeCoverUrlDialog();
        return true;
      }
      if (this.coverSheetVisible) {
        this.closeCoverChangeSheet();
        return true;
      }
      return false;
    }, lease);
  }

  private closeCoverChangeSheet(): void {
    this.coverUrlApplyGeneration += 1;
    this.coverUrlDialogOpen = false;
    this.coverUrlApplying = false;
    this.coverSheetVisible = false;
  }

  private finishCoverChangeSheet(): void {
    if (this.coverSheetVisible) return;
    const lease = this.coverSheetLease;
    this.coverUrlApplyGeneration += 1;
    this.coverSheetLease = '';
    this.coverSheetMounted = false;
    this.coverUrlDialogOpen = false;
    this.coverUrlApplying = false;
    this.syncDetailChrome();
    if (lease.length > 0) this.onMoreBack(undefined, lease);
  }

  private retireCoverChange(): void {
    const lease = this.coverSheetLease;
    this.coverChangeEpoch += 1;
    this.coverUrlApplyGeneration += 1;
    this.coverPressActive = false;
    this.coverPressDragged = false;
    this.clearCoverPressFeedback(false);
    this.coverUrlDialogOpen = false;
    this.coverUrlApplying = false;
    this.coverSheetVisible = false;
    this.coverSheetMounted = false;
    this.coverSheetLease = '';
    this.syncDetailChrome();
    if (lease.length > 0) this.onMoreBack(undefined, lease);
  }

  private openCoverUrlDialog(): void {
    if (!this.coverSheetVisible || this.coverUrlDialogOpen || this.coverUrlApplying) return;
    this.coverUrlDialogOpeningId += 1;
    this.coverUrlDialogOpen = true;
    this.syncDetailChrome();
  }

  private closeCoverUrlDialog(): void {
    if (this.coverUrlApplying) return;
    this.coverUrlDialogOpen = false;
    this.syncDetailChrome();
  }

  private async applyManualCoverUrl(url: string): Promise<void> {
    const ports = this.coverChangePorts;
    if (ports === undefined || this.coverUrlApplying) return;
    const identity = this.detailScrollIdentity();
    const target: CoverCommitTarget = { sourceId: this.book.sourceId, bookId: this.book.bookId };
    const epoch = this.coverChangeEpoch;
    const generation = ++this.coverUrlApplyGeneration;
    const isViewCurrent = (): boolean => this.mounted && epoch === this.coverChangeEpoch &&
      generation === this.coverUrlApplyGeneration && this.detailScrollIdentity() === identity;
    this.coverUrlApplying = true;
    try {
      const receipt = await ports.commit({
        sourceId: target.sourceId,
        bookId: target.bookId,
        customCoverUrl: url,
        customCoverSourceId: null,
      });
      if (!isViewCurrent()) {
        ports.onCommittedShelfRefresh?.(target, receipt);
        return;
      }
      ports.onCoverUpdated(receipt, target);
      this.coverUrlApplying = false;
      this.coverUrlDialogOpen = false;
      this.coverSheetVisible = false;
    } catch (_) {
      if (!isViewCurrent()) return;
      this.coverUrlApplying = false;
      this.transientFeedback.show(() => this.getUIContext(), {
        message: '封面保存失败，请重试',
        tone: 'error',
        duration: READER_FEEDBACK_BRIEF_MS,
        key: 'cover-change-save-failed',
      }, (): boolean => isViewCurrent() && (this.coverUrlDialogOpen || this.coverSheetVisible));
    }
  }

  private onShelfMessageChanged(): void {
    if (!this.shelfMessage) { this.lastShelfFeedback = ''; return; }
    const current = (): boolean => this.mounted && this.directoryFocusContext === 'detail' && this.detailBookAvailable();
    if (!current() || this.shelfMessage === this.lastShelfFeedback) return;
    this.lastShelfFeedback = this.shelfMessage;
    this.transientFeedback.show(() => this.getUIContext(), { message: this.shelfMessage, duration: READER_FEEDBACK_BRIEF_MS }, current);
  }

  private readingActionLabel(): string {
    return detailReadingActionText(this.book, this.inBookshelf, this.currentChapterIndex);
  }

  private readingActionAvailable(): boolean {
    return !this.removing && this.detailBookAvailable() && (this.book.sourceId !== 'local' || this.readingEnabled);
  }

  private shelfAction(): ReadingDetailShelfAction {
    return resolveReadingDetailShelfAction({
      inBookshelf: this.inBookshelf,
      bookAvailable: this.detailBookAvailable(),
      removalEnabled: this.removalEnabled,
      removing: this.removing,
      adding: this.adding,
      cancellingAdd: this.cancellingAdd,
    });
  }

  private shelfActionAvailable(): boolean { return this.shelfAction().enabled; }

  private commitShelfAction(identity: string): void {
    if (!this.shelfActionAvailable() || identity !== this.admissionIdentity) return;
    if (this.adding) this.onCancelAdd(identity); else this.onRemove(identity);
  }

  private detailBookAvailable(): boolean { return detailBookIsAvailable(this.book.sourceId, this.inBookshelf); }

  private displayCoverUrl(): string | undefined {
    if (isDefaultCoverUrl(this.book.customCoverUrl)) return undefined;
    const effective = resolveEffectiveCover(
      this.book.sourceId,
      this.book.coverUrl,
      this.book.customCoverUrl,
      this.book.customCoverSourceId,
      this.book.effectiveCoverUrl,
      this.book.effectiveCoverSourceId,
    );
    return [bookCoverDisplayUrl(this.book.displayCoverUrl), bookCoverDisplayUrl(effective.effectiveCoverUrl),
      bookCoverDisplayUrl(this.book.coverUrl)]
      .find((url: string | undefined): boolean => url !== undefined && !this.failedCoverUrls.includes(url));
  }

  private refreshCoverSource(): void {
    const url = this.displayCoverUrl();
    if (url === this.observedCoverUrl) return;
    this.observedCoverUrl = url;
    // Keep the previous cover ratio until the replacement image completes; only a missing cover resets it.
    if (url === undefined) this.coverRatio = 0;
  }

  private coverRatioHandler(): (url: string, ratio: number) => void {
    const identity = this.shownBookIdentity;
    return (url: string, ratio: number): void => {
      if (!this.currentCover(url, identity) || this.coverRatio === ratio) return;
      this.coverRatio = ratio;
      this.updateDetailContrast();
    };
  }

  private coverFailureHandler(): (url: string) => void {
    const identity = this.shownBookIdentity;
    return (url: string): void => {
      if (!this.currentCover(url, identity)) return;
      BookCoverFailureCache.recordFailure(url);
      this.failedCoverUrls = rememberBookCoverFailure(this.failedCoverUrls, url);
      this.refreshCoverSource();
      this.updateDetailContrast();
    };
  }

  private currentCover(url: string, identity: string): boolean {
    return this.mounted && identity === this.shownBookIdentity && url === this.displayCoverUrl();
  }
}
