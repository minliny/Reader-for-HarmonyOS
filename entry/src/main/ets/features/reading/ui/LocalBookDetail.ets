import { READER_DETAIL_TRANSITION_HEADER } from '../../../ui/foundation/ReaderTransitionSignals';
import { readerIsExpandedWidth } from '../../../ui/foundation/ReaderWidthClass';
import { resolveSheetSpec } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { ReaderBottomSheet } from '../../../ui/surfaces/ReaderBottomSheet';
import { ReaderIconButton } from '../../../ui/controls/ReaderIconButton';
import { readerPressPointer } from '../../../ui/foundation/ReaderPressMotion';
import { detailChapterPreview } from '../presentation/DetailChapterPreview';
import { resolveReadingDetailShelfAction, type ReadingDetailShelfAction } from '../presentation/ReadingDetailShelfActionPolicy';
import { sourceSwitchTriggerFocusId } from '../../../common/SourceSwitchSurfaceLifecycle';
import { ReaderTransientFeedback, READER_FEEDBACK_BRIEF_MS } from '../../../ui/feedback/ReaderTransientFeedback';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { defaultNavigationPreferences, readerSurfaceMaterialDecision } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { bookContentKindLabel, bookCoverDisplayUrl, bookCoverKindLabel } from '../../../app/library/BookCoverDisplay';
import { ReaderPageScaffold } from '../../../ui/layout/ReaderPageScaffold';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { ReaderMeasurementStore } from '../../../ui/layout/ReaderMeasurements';
import { ReaderPageGeometry } from '../../../ui/layout/ReaderPageGeometry';
import { MANGA_DIRECTORY_VISUAL as visual, mangaDirectoryScale, mangaDirectoryColor, mangaDirectoryHeaderHeight } from '../../../ui/patterns/MangaDirectoryVisual';
import {
  TYPE_BOOK_DETAIL_AUTHOR,
  TYPE_BOOK_DETAIL_TITLE,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import { bookAuthorLabel } from '../../../app/library/BookAuthorMetadata';
import { readerAppColor, type ReaderAppColorRole } from '../../../ui/foundation/ReaderThemeRegistry';
import { ReaderRaisedShape, resolveReaderRaisedShape } from '../../../ui/layout/ReaderRaisedShape';
import { ReaderFrameStyle } from '../../../ui/layout/ReaderFrameStyle';
import type { ReadingBookDetail } from '../presentation/ReadingBookDetail';
import { common } from '@kit.AbilityKit';
import { ReaderDocumentSaveHost, type ReaderDocumentSaveResult } from '../application/ReadingPlatformBridge';
import { readerCanShareOriginal, readerOriginalBookExtension, type ReaderShareResult, type RetainedShareFile } from '../application/ReaderShareActions';
import { readerDocumentSaveMessage, readerShareMessage, readerSystemShareActions } from './ReaderSharePresentation';
import { bookIntroText } from '../../../app/library/BookIntroText';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { isReaderNativeChromeStyle, type ReaderNavigationPreferences, type ReaderSurfaceMaterialDecision, type ReaderSurfaceMaterialRole } from '../../../app/HarmonyCapabilityPolicy';
import { ReaderUIVerificationProbe } from '../../../app/diagnostics/ReaderUIVerificationProbe';
import {
  readerVisualSafeLeft,
  readerVisualSafeRight,
  readerStableInteractiveSafeTop,
} from '../../../ui/foundation/ReaderWindowMetrics';
import { SurfaceHorizontalFrame } from '../../../ui/layout/SurfaceHorizontalGeometry';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import { NoCoverCover } from '../../../ui/patterns/NoCoverCover';
import { registerReaderFonts, prepareMangaSheetFonts } from '../../../ui/foundation/ReaderFonts';
import { PageBackBar } from '../../../ui/chrome/PageBackBar';
import { DetailHeaderSpec, detailHeaderSpec } from '../../../ui/foundation/ReaderHeaderSpecs';
import { ReaderMenuActionView } from '../../../ui/surfaces/ReaderActionMenuSurface';
import {
  DETAIL_COLUMN_GAP,
  DETAIL_DOCK_CONTENT_GAP,
  DETAIL_INFO_WIDTH,
  DetailDirectoryFocusFrame,
  buildDetailFrameStyle,
  buildDetailMenuActions,
  computeDetailDockFrame,
  computeDetailPageGeometry,
  computeDetailRestingDockHeight,
  detailBookIsAvailable,
  detailChapterCountText,
  detailChapterEmptyText,
  detailReadingActionText,
  measureDetailIntro,
  type DetailDirectoryFocusContext,
  type DetailMangaGeometrySpec,
  type DetailMangaSummaryVisual,
} from './LocalBookDetailModel';
import {
  LocalBookDetailActionDock,
  LocalBookDetailCatalogSection,
  LocalBookDetailFactsCard,
  LocalBookDetailMoreSheet,
  LocalBookDetailPinnedCard,
  LocalBookDetailSummaryCard,
  LocalBookDetailTags,
} from './LocalBookDetailSections';

/** Shared detail presentation. Core facts decide the type and readable rows. */
@Component
export struct LocalBookDetail {
  private readonly transientFeedback: ReaderTransientFeedback = new ReaderTransientFeedback();
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerSystemScheme') private systemScheme: string = 'day';
  @StorageProp('readerAppForeground') @Watch('onShareForegroundChanged') private appForeground: boolean = true;
  @StorageProp('readerReduceMotion') private appReduceMotion: boolean = false;
  @StorageProp('readerNavigationAppearancePreferences') @Watch('invalidateFrame') private navigationAppearance: ReaderNavigationPreferences =
    defaultNavigationPreferences();
  @StorageProp('readerWindowMetricsRevision') @Watch('onMangaGeometryChanged') readerWindowMetricsRevision: number = 0;
  @Prop @Watch('onBookChanged') book: ReadingBookDetail;
  @Prop @Watch('onTocChanged') toc: LocalReadingTocEntry[] = [];
  @Prop sourceSwitchEnabled: boolean = false;
  @Prop groupEnabled: boolean = false;
  @Prop downloadsEnabled: boolean = false;
  @Prop @Watch('refreshChapterPreview') currentChapterIndex: number = -1;
  @Prop readingEnabled: boolean = true;
  @Prop readingBlockedReason: string = '';
  @Prop @Watch('invalidateFrame') inBookshelf: boolean = true;
  @Prop removalEnabled: boolean = true;
  @Prop @Watch('invalidateFrame') removing: boolean = false;
  @Prop @Watch('invalidateFrame') adding: boolean = false;
  @Prop @Watch('invalidateFrame') cancellingAdd: boolean = false;
  @Prop @Watch('onShelfMessageChanged') shelfMessage: string = '';
  @Prop @Watch('onDirectoryFocusIdentityChanged') admissionIdentity: string = '';
  @Prop @Watch('onDirectoryFocusContextChanged') directoryFocusContext: DetailDirectoryFocusContext = 'detail';
  @Prop loadingMessage: string = '';
  @Prop catalogBusy: boolean = false;
  @Prop @Watch('invalidateFrame') headerTopSafeInset: number = -1;
  isDetailActionCurrent: () => boolean = (): boolean => true;
  retainedShareFile: RetainedShareFile | undefined = undefined;
  captureDocumentSave: (() => (() => boolean)) | undefined = undefined;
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
  @State private viewportWidth: number = 0;
  private viewportHeight: number = 0;
  @State private introExpanded: boolean = false;
  @State private introOverflow: boolean = false;
  @State private introMeasured: boolean = false;
  private introMeasuredWidth: number = 0;
  private introMeasurementGeneration: number = 0;
  private introMeasurementSignature: string = '';
  @State private previewChapters: LocalReadingTocEntry[] = [];
  @State private detailPressedAction: string = '';
  private detailPressPointer: number = -1;
  @State private moreOpen: boolean = false;
  @State private moreSheetId: string = '';
  private moreLease: string = '';
  private moreRevision: number = 0;
  private moreRestoreFocus: boolean = false;
  private afterMoreClose: (() => void) | undefined = undefined;
  private shownBookIdentity: string = '';
  @State @Watch('invalidateFrame') private mangaFontsReady: boolean = false;
  @State private dockRaisedShape: ReaderRaisedShape | undefined = undefined;
  @State private headerScrolled: boolean = false;
  @State private failedCoverUrls: string[] = [];
  private readonly detailScroller: Scroller = new Scroller();
  @State private mangaFontsFailed: boolean = false;
  @State private geometry: ReaderPageGeometry = new ReaderPageGeometry();
  @State private measurementKey: number = 0;
  @State private footerMeasurementKey: number = 0;
  private headerInputs: string = '';
  private footerInputs: string = '';
  private geometryRevision: number = 0;
  private readonly measurements: ReaderMeasurementStore = new ReaderMeasurementStore();
  private layoutBookIdentity: string = '';
  private readonly headerSpec: DetailHeaderSpec = detailHeaderSpec();
  private mounted: boolean = false;
  private shareGeneration: number = 0;
  private saveGeneration: number = 0;
  private savePresentationIdentity: string = '';
  @State private shareBusy: boolean = false;
  @State private savingOriginal: boolean = false;
  private pendingDirectoryFocus: string = '';
  private directoryFocusGeneration: number = 0;
  private mangaFontGeneration: number = 0;
  private mangaFontIdentity: string = '';
  private mangaFontTask: Promise<boolean> | undefined = undefined;

  aboutToAppear(): void {
    this.dockRaisedShape = undefined;
    this.mounted = true;
    registerReaderFonts(this.getUIContext().getFont());
    this.onBookChanged();
    this.onShelfMessageChanged();
  }

  aboutToDisappear(): void {
    this.closeMore(false);
    this.clearDetailPress();
    this.retireShareAction();
    this.retireSaveOriginal();
    this.transientFeedback.reset();
    this.mounted = false;
    this.cancelDirectoryFocusRestore();
    this.headerScrolled = false;
    this.layoutBookIdentity = '';
    this.measurements.clear();
    this.headerInputs = '';
    this.footerInputs = '';
    this.viewportWidth = 0;
    this.viewportHeight = 0;
    this.mangaFontGeneration += 1;
    this.mangaFontTask = undefined;
    this.introMeasurementGeneration += 1;
    this.introMeasurementSignature = '';
  }

  @Builder
  private fontPreparationContent() {
    Column() {
      ReaderPageState({ loading: !this.mangaFontsFailed,
        title: this.mangaFontsFailed ? '详情暂时无法显示' : '正在准备详情…',
        actionLabel: this.mangaFontsFailed ? '重试' : '',
        onAction: (): void => this.prepareMangaDetailFonts() });
    }.width('100%').height('100%').justifyContent(FlexAlign.Center);
  }

  @Builder
  private detailContent() {
    if (!this.detailKindConfirmed()) {
      this.kindPreparationContent();
    } else if (this.book.contentKind !== 'manga' || this.mangaFontsReady) {
      if (this.wideDetail()) this.expandedDetail();
      else this.detailScroll();
    } else {
      this.fontPreparationContent();
    }
  }

  @Builder
  private detailFooter() {
    if (!this.wideDetail() && this.detailKindConfirmed() && (this.book.contentKind !== 'manga' || this.mangaFontsReady)) {
      LocalBookDetailActionDock({
        appThemeScheme: this.appThemeScheme,
        appForeground: this.appForeground,
        reduceMotion: this.appReduceMotion,
        isManga: this.book.contentKind === 'manga',
        sourceId: this.book.sourceId,
        admissionIdentity: this.admissionIdentity,
        liveWidth: this.liveWidth(),
        footerHeight: this.geometry.footer.height,
        footerBottom: this.geometry.footer.bottom,
        footerInsetLeft: this.geometry.footer.insetLeft,
        dockContentGap: this.dockContentGap(),
        dockPadding: this.dockPadding(),
        dockGap: this.dockGap(),
        dockSecondaryWidth: this.dockSecondaryWidth(),
        mangaFontScaleValue: this.mangaFontScale(),
        readingLabel: this.readingActionLabel(),
        readingAvailable: this.readingActionAvailable(),
        shelfLabel: this.shelfActionLabel(),
        shelfAvailable: this.shelfActionAvailable(),
        shelfBusy: this.shelfAction().busy,
        shelfColor: this.shelfActionColor(),
        primaryTextColor: this.detailColor('TOK_ON_PRIMARY', 'onGreen'),
        primaryPressColor: this.detailColor('TOK_PRIMARY_DARK', 'green'),
        secondaryBorderColor: this.detailColor('TOK_LINE', 'line'),
        secondaryPressColor: this.detailColor('TOK_SURFACE_PANEL_SOFT', 'soft'),
        removing: this.removing,
        catalogBusy: this.catalogBusy,
        bookAvailable: this.detailBookAvailable(),
        readingEnabled: this.readingEnabled,
        mangaSpec: this.mangaGeometrySpec(),
        dockNativeShape: this.dockNativeShape(),
        floatingDockMaterial: this.surfaceMaterial('floatingDock'),
        onContinue: (): void => { if (this.acceptsDetailInput() && this.readingActionAvailable()) this.onContinue(); },
        onCommitShelf: (identity: string): void => { if (this.acceptsDetailInput()) this.commitShelfAction(identity); },
        onDockAreaChange: this.dockAreaChangeHandler(this.footerMeasurementKey),
      });
    }
  }

  private detailKindConfirmed(): boolean {
    return this.book.contentKind === 'text' || this.book.contentKind === 'manga' ||
      (this.book.sourceId === 'local' && this.book.contentKind === undefined);
  }

  @Builder
  private kindPreparationContent() {
    ReaderPageState({ title: this.book.contentKind === 'audio' ? '暂不支持此类阅读' :
      this.catalogBusy ? '正在确认书籍类型…' : '书籍类型尚未确认',
      message: this.catalogBusy ? '' : this.loadingMessage || this.readingBlockedReason,
      loading: this.book.contentKind !== 'audio' && this.catalogBusy,
      actionLabel: this.book.contentKind === undefined && !this.catalogBusy ? '重试' : '',
      onAction: (): void => {
        if (this.acceptsDetailInput() && this.book.contentKind === undefined && !this.catalogBusy) this.onRetryCatalog();
      } }).width('100%').padding({ left: 16, right: 16, top: this.geometry.content.startInset });
  }

  build() {
    // Keep the same Back action available while the manga body prepares its fonts.
    Stack({ alignContent: Alignment.TopEnd }) {
      ReaderPageScaffold({
        frameStyle: this.frameStyle(),
        geometry: this.geometry,
        headerMeasurementKey: this.measurementKey,
        footerMeasurementKey: this.footerMeasurementKey,
        transitionHeaderNativeId: READER_DETAIL_TRANSITION_HEADER,
        content: (): void => { this.detailContent(); },
        header: (): void => { this.detailHeader(); },
        onHeaderHeightChange: (height: number, presentedKey: number): void => {
          this.recordFrameHeight('detail:header', height, presentedKey);
        },
        onFooterHeightChange: (height: number, presentedKey: number): void => {
          this.recordFrameHeight('detail:dock', height, presentedKey);
        },
        footer: (): void => { this.detailFooter(); },
      })
        .id(ReaderUIVerificationProbe.enabled() ? 'reader-book-detail-verification' : '')
        .accessibilityLevel(this.moreOpen || this.moreSheetId.length > 0 ? 'no-hide-descendants' : 'auto')
        .onTouch((event: TouchEvent): void => {
          if (event.type === TouchType.Down && this.acceptsDetailInput()) this.cancelDirectoryFocusRestore();
        })
        .onKeyEvent((event: KeyEvent): void => {
          if (event.type === KeyType.Down && this.acceptsDetailInput()) this.cancelDirectoryFocusRestore();
        })
        .onAreaChange((_old: Area, area: Area): void => {
          if (!this.mounted) return;
          const width = readerPageAreaLength(area.width);
          const height = readerPageAreaLength(area.height);
          if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) return;
          const widthChanged = Math.abs(this.viewportWidth - width) > .1;
          if (!widthChanged && Math.abs(this.viewportHeight - height) <= .1) return;
          this.viewportWidth = width;
          this.viewportHeight = height;
          this.invalidateFrame();
        });
      if (this.moreSheetId.length > 0) {
        ForEach([this.moreSheetId], (id: string): void => {
          ReaderBottomSheet({
            visible: this.moreOpen,
            specId: 'bookshelf-book-action',
            surfaceWidth: resolveSheetSpec('bookshelf-book-action').maxWidth,
            scheme: this.appThemeScheme,
            reduceMotion: this.appReduceMotion,
            nativeId: 'reader-detail-more-sheet',
            drainPendingClose: true,
            content: (): void => { this.detailMoreMenu(id); },
            onRequestClose: (): void => { if (id === this.moreSheetId) this.closeMore(true); },
            onClosed: (): void => { this.finishMoreSheet(id); },
          });
        }, (id: string): string => id);
      }
    }.width('100%').height('100%');
  }

  @Builder
  private detailScroll(scrollIdentity: string = this.detailScrollIdentity()) {
    Scroll(this.detailScroller) {
      Column({ space: 16 }) {
        this.hero();
        this.detailDocuments();
        if (!this.detailBookAvailable()) {
          ReaderPageState({ title: '书籍已移出书架', message: this.shelfMessage || '请返回书架重新导入本地文件后继续阅读。' });
        }
      }.width(this.contentFrame().width).alignItems(HorizontalAlign.Start)
        .margin({ left: this.contentFrame().left, right: this.contentFrame().right })
        .padding({ top: this.geometry.content.startInset, bottom: this.geometry.content.endInset });
    }.width('100%').height('100%').align(Alignment.Top).scrollBar(this.book.contentKind === 'manga' ? BarState.Auto : BarState.Off)
      .scrollBarWidth(this.book.contentKind === 'manga' ? visual.scrollbarWidth : undefined)
      .scrollBarColor(this.book.contentKind === 'manga' ? mangaDirectoryColor('scrollbar', this.appThemeScheme) : undefined)
      .onDidScroll((): void => this.onDetailScroll(scrollIdentity));
  }

  private wideDetail(): boolean { return readerIsExpandedWidth(this.liveWidth()); }

  @Builder
  private expandedDetail(scrollIdentity: string = this.detailScrollIdentity()) {
    Row({ space: DETAIL_COLUMN_GAP }) {
      Column() {
        LocalBookDetailPinnedCard({
          appThemeScheme: this.appThemeScheme,
          appForeground: this.appForeground,
          reduceMotion: this.appReduceMotion,
          title: this.book.title,
          author: this.book.author,
          sourceId: this.book.sourceId,
          contentKindLabel: this.contentKindLabel(),
          readingLabel: this.readingActionLabel(),
          readingAvailable: this.readingActionAvailable(),
          shelfLabel: this.shelfActionLabel(),
          shelfAvailable: this.shelfActionAvailable(),
          shelfBusy: this.shelfAction().busy,
          removing: this.removing,
          catalogBusy: this.catalogBusy,
          bookAvailable: this.detailBookAvailable(),
          readingEnabled: this.readingEnabled,
          directoryFocusContext: this.directoryFocusContext,
          pressedAction: this.detailPressedAction,
          cover: (): void => { this.detailCover(104, 142); },
          onObservePress: (action: string, event: TouchEvent, enabled: boolean): void => {
            this.observeDetailPress(action, event, enabled);
          },
          onTriggerAction: (primary: boolean): void => {
            if (!this.acceptsDetailInput()) return;
            if (primary && this.readingActionAvailable()) this.onContinue();
            if (!primary && this.shelfActionAvailable()) this.commitShelfAction(this.admissionIdentity);
          },
        });
      }.width(DETAIL_INFO_WIDTH).height('100%')
        .padding({ top: this.geometry.content.startInset, bottom: this.geometry.content.endInset });
      Scroll(this.detailScroller) {
        Column({ space: 16 }) {
          this.detailDocuments();
          if (!this.detailBookAvailable()) {
            ReaderPageState({ title: '书籍已移出书架', message: this.shelfMessage || '请返回书架重新导入本地文件后继续阅读。' });
          }
        }.width('100%').padding({ right: 4, top: this.geometry.content.startInset,
          bottom: this.geometry.content.endInset }).alignItems(HorizontalAlign.Start);
      }.layoutWeight(1).height('100%').align(Alignment.Top).scrollBar(BarState.Auto)
        .id('reader-detail-document-scroll')
        .onDidScroll((): void => this.onDetailScroll(scrollIdentity));
    }.width(this.contentFrame().width).height('100%')
      .alignItems(VerticalAlign.Top)
      .margin({ left: this.contentFrame().left, right: this.contentFrame().right });
  }

  @Builder
  private detailDocuments() {
    LocalBookDetailFactsCard({
      appThemeScheme: this.appThemeScheme,
      reduceMotion: this.appReduceMotion,
      sourceId: this.book.sourceId,
      sourceName: this.book.sourceName ?? '',
      lastChapter: this.book.lastChapter ?? '',
      sourceSwitchEnabled: this.sourceSwitchEnabled,
      removing: this.removing,
      sourceFocusId: sourceSwitchTriggerFocusId(this.book.sourceId, this.book.bookId, 'detail-source'),
      pressedAction: this.detailPressedAction,
      onObservePress: (action: string, event: TouchEvent, enabled: boolean): void => {
        this.observeDetailPress(action, event, enabled);
      },
      onSwitchSource: (): void => {
        if (this.acceptsDetailInput() && this.sourceSwitchEnabled && !this.removing) {
          this.onSwitchSource(sourceSwitchTriggerFocusId(this.book.sourceId, this.book.bookId, 'detail-source'));
        }
      },
    });
    LocalBookDetailSummaryCard({
      appThemeScheme: this.appThemeScheme,
      isManga: this.book.contentKind === 'manga',
      introText: this.displayIntro(),
      introExpanded: this.introExpanded,
      introOverflow: this.introOverflow,
      introMeasured: this.introMeasured,
      mangaFontScaleValue: this.mangaFontScale(),
      mangaVisual: this.mangaSummaryVisual(),
      onIntroAreaChange: this.introAreaChange(),
      onToggleIntro: (): void => { this.toggleIntro(); },
    });
    LocalBookDetailCatalogSection({
      appThemeScheme: this.appThemeScheme,
      reduceMotion: this.appReduceMotion,
      admissionIdentity: this.admissionIdentity,
      wide: this.wideDetail(),
      previewChapters: this.previewChapters,
      chapterCountText: this.chapterCountLabel(),
      emptyMessage: this.chapterEmptyMessage(),
      catalogBusy: this.catalogLoading(),
      removing: this.removing,
      readingAvailable: this.readingActionAvailable(),
      currentChapterIndex: this.currentChapterIndex,
      directoryFocusId: this.directoryFocusKey(),
      pressedAction: this.detailPressedAction,
      retryLabel: !this.catalogLoading() && !this.readingActionAvailable() ? '重试加载' : '',
      canActOnPreview: (entry: LocalReadingTocEntry): boolean => this.canActOnChapterPreview(entry),
      onOpenDirectory: (): void => { if (this.acceptsDetailInput() && !this.removing) this.onOpenDirectory(); },
      onRetryCatalog: (): void => { if (this.acceptsDetailInput() && !this.removing) this.onRetryCatalog(); },
      onSelectChapter: (index: number): void => { this.onSelectChapter(index); },
      onObservePress: (action: string, event: TouchEvent, enabled: boolean): void => {
        this.observeDetailPress(action, event, enabled);
      },
    });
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
    if (!this.appForeground) {
      this.closeMore(false);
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
    // An inactive interval cancels the frame, but preserves this directory's return target.
    if (this.directoryFocusContext === 'directory') this.pendingDirectoryFocus = this.directoryFocusKey();
    if (this.directoryFocusContext !== 'detail') {
      this.closeMore(false);
      this.clearDetailPress();
      this.retireShareAction();
      this.transientFeedback.reset();
      return;
    }
    if (this.pendingDirectoryFocus.length > 0) this.restoreDirectoryFocus(generation, this.pendingDirectoryFocus, true);
  }

  private onDirectoryFocusIdentityChanged(): void {
    const identity = this.detailScrollIdentity();
    if (this.savePresentationIdentity !== identity) {
      this.savePresentationIdentity = identity;
      this.retireSaveOriginal();
    }
    if (this.moreSheetId.length > 0 && !this.moreSheetId.startsWith(`${this.detailScrollIdentity()}:`)) this.closeMore(false);
    this.clearDetailPress();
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

  private onDetailScroll(identity: string): void {
    if (!this.mounted || identity !== this.detailScrollIdentity()) return;
    const offset = this.detailScroller.currentOffset().yOffset;
    if (!Number.isFinite(offset)) return;
    const scrolled = offset > this.headerSpec.scrollThreshold;
    if (scrolled !== this.headerScrolled) this.headerScrolled = scrolled;
  }

  private nativeHeaderTopSafeInset(): number {
    if (this.book.contentKind === 'manga' || !isReaderNativeChromeStyle(this.navigationAppearance)) return 0;
    return this.headerTopSafeInset >= 0 ? this.headerTopSafeInset :
      readerStableInteractiveSafeTop(ReaderWindowCoordinator.metrics());
  }

  @Builder
  private detailHeader() {
    PageBackBar({ title: '书籍详情', floating: true, elevation: 'raised', material: 'veil',
      centered: true, backFocusId: this.detailBackFocusKey(),
      trailing: (): void => { this.detailMoreTrigger(); },
      onBack: (): void => { if (this.moreOpen) this.closeMore(true); else this.onBack(); } });
  }

  @Builder
  private detailMoreTrigger() {
    ReaderIconButton({ icon: this.appThemeScheme === 'night' ? $r('app.media.rc_dots_theme_night') : $r('app.media.rc_dots'), specId: 'toolbar-standard',
      accessibilityLabel: '更多操作', focusId: this.moreFocusKey(), actionScope: this.admissionIdentity,
      actionEnabled: this.detailKindConfirmed() && this.acceptsDetailInput(),
      selectionState: this.moreOpen ? 'selected' : 'none',
      onTap: (): void => { if (this.moreOpen) this.closeMore(true); else this.openMore(); } });
  }

  private moreFocusKey(): string { return sourceSwitchTriggerFocusId(this.book.sourceId, this.book.bookId, 'detail-more'); }

  private openMore(): void {
    if (!this.acceptsDetailInput() || !this.detailKindConfirmed() || this.moreOpen || this.moreSheetId.length > 0) return;
    this.clearDetailPress();
    const revision = ++this.moreRevision;
    const lease = `${this.detailScrollIdentity()}:${revision}`;
    this.moreLease = lease;
    this.moreSheetId = lease;
    this.moreRestoreFocus = false;
    this.afterMoreClose = undefined;
    this.moreOpen = true;
    this.onMoreBack((): boolean => {
      if (this.moreSheetId !== lease || !this.acceptsDetailInput()) return false;
      if (this.moreOpen) this.closeMore(true);
      return true;
    }, lease);
  }

  private closeMore(restoreFocus: boolean): void {
    if (!restoreFocus) {
      this.moreRevision += 1;
      this.afterMoreClose = undefined;
      this.moreRestoreFocus = false;
      this.moreOpen = false;
      this.moreSheetId = '';
      if (this.moreLease.length > 0) {
        this.onMoreBack(undefined, this.moreLease);
        this.moreLease = '';
      }
      return;
    }
    if (!this.moreOpen) return;
    this.moreRevision += 1;
    this.afterMoreClose = undefined;
    this.moreRestoreFocus = true;
    this.moreOpen = false;
  }

  private finishMoreSheet(id: string): void {
    if (id.length === 0 || id !== this.moreSheetId) return;
    const action = this.afterMoreClose;
    const restoreFocus = this.moreRestoreFocus;
    const revision = this.moreRevision;
    this.afterMoreClose = undefined;
    this.moreRestoreFocus = false;
    this.moreOpen = false;
    this.moreSheetId = '';
    if (this.moreLease === id) {
      this.onMoreBack(undefined, id);
      this.moreLease = '';
    }
    if (!this.acceptsDetailInput()) return;
    if (action !== undefined) {
      action();
      return;
    }
    if (restoreFocus) this.scheduleMoreFocus(revision, this.moreFocusKey());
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

  private chooseMoreAction(id: string, sheetId: string): void {
    if (sheetId !== this.moreSheetId || !this.moreOpen || !this.acceptsDetailInput() || this.removing) return;
    if (id === 'source' && this.sourceSwitchEnabled) {
      this.queueMoreAction(false, (): void => { if (this.sourceSwitchEnabled && !this.removing) this.onSwitchSource(this.moreFocusKey()); });
    } else if (id === 'downloads' && this.downloadsEnabled) {
      this.queueMoreAction(false, (): void => { if (this.downloadsEnabled && !this.removing) this.onOpenDownloads(); });
    } else if (id === 'group' && this.groupEnabled) {
      this.queueMoreAction(false, (): void => { if (this.groupEnabled && !this.removing) this.onOpenGroup(this.moreFocusKey()); });
    } else if (id === 'share-book' && this.shareActionAvailable()) {
      this.queueMoreAction(true, (): void => { void this.runShareAction('book'); });
    } else if (id === 'share-copy' && this.shareActionAvailable()) {
      this.queueMoreAction(true, (): void => { void this.runShareAction('copy'); });
    } else if (id === 'share-file' && this.shareActionAvailable()) {
      this.queueMoreAction(true, (): void => { void this.runShareAction('file'); });
    } else if (id === 'share-save' && this.shareActionAvailable()) {
      this.queueMoreAction(true, (): void => { void this.saveOriginalBook(); });
    }
  }

  private queueMoreAction(restoreFocus: boolean, action: () => void): void {
    this.moreRevision += 1;
    this.moreRestoreFocus = restoreFocus;
    this.afterMoreClose = action;
    this.moreOpen = false;
  }

  @Builder
  private detailMoreMenu(sheetId: string) {
    LocalBookDetailMoreSheet({
      reduceMotion: this.appReduceMotion,
      actions: this.detailMenuActions(),
      onChoose: (id: string): void => this.chooseMoreAction(id, sheetId),
    });
  }

  private surfaceMaterial(role: ReaderSurfaceMaterialRole): ReaderSurfaceMaterialDecision {
    return readerSurfaceMaterialDecision(role, this.navigationAppearance, this.appThemeScheme, this.systemScheme);
  }

  @Builder
  private hero() { this.standardHero(); }

  private contentKindLabel(): string {
    return bookContentKindLabel(this.book.sourceId, this.book.contentKind);
  }

  @Builder
  private detailCover(width: number, height: number) {
    if (this.hasCover()) {
      Image(this.displayCoverUrl() as string).width(width).height(height).objectFit(ImageFit.Cover).borderRadius(8)
        .autoResize(true).sourceSize({
          width: Math.max(1, Math.round(this.getUIContext().vp2px(width))),
          height: Math.max(1, Math.round(this.getUIContext().vp2px(height))),
        })
        .onError(this.coverErrorHandler(this.displayCoverUrl()));
    } else {
      NoCoverCover({
        coverWidth: width,
        coverHeight: height,
        glyph: this.book.title,
        kindLabel: bookCoverKindLabel(this.book.sourceId, this.book.contentKind, this.book.kind),
        author: bookAuthorLabel(this.book.author, this.book.authorIdentity, this.book.sourceVersion),
      });
    }
  }

  @Builder
  private standardHero() {
    Row({ space: 16 }) {
      this.detailCover(86, 118);
      Column({ space: 8 }) {
        Text(this.book.title).width('100%').fontFamily(TYPE_BOOK_DETAIL_TITLE.fontFamily).fontWeight(TYPE_BOOK_DETAIL_TITLE.fontWeight).fontSize(TYPE_BOOK_DETAIL_TITLE.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_BOOK_DETAIL_TITLE.lineHeightFp, TYPE_BOOK_DETAIL_TITLE.fontSizeFp))
          .fontColor(readerAppColor('TOK_INK', this.appThemeScheme))
          .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis });
        Text(bookAuthorLabel(this.book.author)).width('100%').fontFamily(TYPE_BOOK_DETAIL_AUTHOR.fontFamily).fontWeight(TYPE_BOOK_DETAIL_AUTHOR.fontWeight).fontSize(TYPE_BOOK_DETAIL_AUTHOR.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_BOOK_DETAIL_AUTHOR.lineHeightFp, TYPE_BOOK_DETAIL_AUTHOR.fontSizeFp)).fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
        LocalBookDetailTags({
          appThemeScheme: this.appThemeScheme,
          sourceId: this.book.sourceId,
          contentKindLabel: this.contentKindLabel(),
        });
      }.layoutWeight(1).constraintSize({ minWidth: 0 }).alignItems(HorizontalAlign.Start);
    }.width('100%').constraintSize({ minHeight: 118 }).alignItems(VerticalAlign.Center);
  }

  private toggleIntro(): void {
    if (this.acceptsDetailInput() && this.introOverflow) this.introExpanded = !this.introExpanded;
  }

  private chapterCountLabel(): string {
    return detailChapterCountText(this.toc, this.book.contentKind === 'manga');
  }

  private observeDetailPress(action: string, event: TouchEvent, enabled: boolean): void {
    if (this.detailPressedAction !== '' && this.detailPressedAction !== action) return;
    this.detailPressPointer = readerPressPointer(event, this.detailPressPointer, enabled && this.acceptsDetailInput());
    this.detailPressedAction = this.detailPressPointer < 0 ? '' : action;
  }

  private clearDetailPress(): void {
    this.detailPressPointer = -1;
    this.detailPressedAction = '';
  }

  private canActOnChapterPreview(entry: LocalReadingTocEntry): boolean {
    return this.acceptsDetailInput() && this.readingActionAvailable() &&
      this.previewChapters.some((current: LocalReadingTocEntry): boolean =>
        current.index === entry.index && current.title === entry.title && current.displayTitle === entry.displayTitle &&
        current.level === entry.level &&
        current.navigable === entry.navigable);
  }

  private dockContentGap(): number {
    return this.book.contentKind === 'manga' ? visual.detailDockClearance : DETAIL_DOCK_CONTENT_GAP;
  }

  private dockAreaChangeHandler(presentedKey: number): (_old: Area, next: Area) => void {
    const identity = this.dockShapeIdentity();
    return (_old: Area, next: Area): void => {
      if (!this.mounted || presentedKey !== this.footerMeasurementKey || identity !== this.dockShapeIdentity()) return;
      const width = readerPageAreaLength(next.width);
      const height = readerPageAreaLength(next.height);
      const shape = resolveReaderRaisedShape(identity, width, height, this.dockRequestedRadius());
      if (shape === undefined) return;
      const previous = this.dockRaisedShape;
      if (previous?.identity === identity && Math.abs(width - previous.width) <= .1 && Math.abs(height - previous.height) <= .1) return;
      this.dockRaisedShape = shape;
    };
  }

  private dockShapeIdentity(): string {
    return JSON.stringify(['detail-dock', this.footerMeasurementKey, this.book.sourceId, this.book.bookId, this.book.contentKind]);
  }
  private dockRequestedRadius(): number { return 999; }
  private dockPadding(): number { return this.book.contentKind === 'manga' ? visual.detailDockPadding : 9; }
  private dockGap(): number { return this.book.contentKind === 'manga' ? visual.detailDockGap : 12; }
  private dockSecondaryWidth(): number { return this.book.contentKind === 'manga' ? visual.detailSecondaryWidth : 94; }
  private currentDockShape(): ReaderRaisedShape | undefined { return this.mounted ? this.dockRaisedShape : undefined; }
  private dockNativeShape(): ReaderRaisedShape | undefined {
    return this.currentDockShape() ?? resolveReaderRaisedShape(this.dockShapeIdentity(), this.dockFrame().width,
      this.geometry.footer.height, this.dockRequestedRadius());
  }

  private restingDockHeight(dockWidth: number): number {
    return computeDetailRestingDockHeight({
      isManga: this.book.contentKind === 'manga',
      wideDetail: this.wideDetail(),
      detailKindConfirmed: this.detailKindConfirmed(),
      mangaFontsReady: this.mangaFontsReady,
      nativeFloatingDock: this.surfaceMaterial('floatingDock').native,
      dockPadding: this.dockPadding(),
      dockGap: this.dockGap(),
      dockSecondaryWidth: this.dockSecondaryWidth(),
      dockWidth,
      readingActionLabel: this.readingActionLabel(),
      shelfActionLabel: this.shelfActionLabel(),
      context: this.getUIContext(),
      mangaSpec: this.mangaGeometrySpec(),
    });
  }

  private detailColor(token: ReaderAppColorRole, role: string): string {
    return this.book.contentKind === 'manga' ? mangaDirectoryColor(role, this.appThemeScheme) : readerAppColor(token, this.appThemeScheme);
  }
  private mangaFontScale(): number {
    const revision = this.readerWindowMetricsRevision;
    return revision < 0 ? 1 : mangaDirectoryScale(ReaderWindowCoordinator.metrics().systemFontScale);
  }
  private mangaGeometrySpec(): DetailMangaGeometrySpec {
    return {
      paperColor: mangaDirectoryColor('paper', this.appThemeScheme),
      contentTop: visual.contentTop,
      headerHeight: visual.headerHeight,
      scaledHeaderHeight: mangaDirectoryHeaderHeight(this.mangaFontScale()),
      contentWidthMax: visual.contentWidthMax,
      contentPaddingX: visual.contentPaddingX,
      headerInsetX: visual.headerInsetX,
      detailDockHeight: visual.detailDockHeight,
      detailDockPadding: visual.detailDockPadding,
      detailDockGap: visual.detailDockGap,
      detailSecondaryWidth: visual.detailSecondaryWidth,
      detailDockBottom: visual.detailDockBottom,
      detailDockClearance: visual.detailDockClearance,
      detailDockInset: visual.detailDockInset,
      detailPrimaryFontSize: visual.detailPrimaryFontSize,
      detailPrimaryLineHeight: visual.detailPrimaryLineHeight,
      detailSecondaryFontSize: visual.detailSecondaryFontSize,
      detailSecondaryLineHeight: visual.detailSecondaryLineHeight,
      groupFontWeight: visual.groupFontWeight,
      introBodyFontSize: visual.introBodyFontSize,
      introBodyLineHeight: visual.introBodyLineHeight,
      bodyFontWeight: visual.bodyFontWeight,
      disabledOpacity: visual.disabledOpacity,
    };
  }
  private mangaSummaryVisual(): DetailMangaSummaryVisual {
    return {
      sectionFontWeight: visual.sectionFontWeight,
      sectionFontSize: visual.sectionFontSize,
      sectionLineHeight: visual.sectionLineHeight,
      bodyFontWeight: visual.bodyFontWeight,
      introBodyFontSize: visual.introBodyFontSize,
      introBodyLineHeight: visual.introBodyLineHeight,
      introBodyTop: visual.introBodyTop,
      sectionActionGap: visual.sectionActionGap,
      sectionActionFontSize: visual.sectionActionFontSize,
      sectionActionLineHeight: visual.sectionActionLineHeight,
      sectionActionIcon: visual.sectionActionIcon,
      sectionActionHeight: visual.sectionActionHeight,
      introExpandTop: visual.introExpandTop,
      introMarginTop: visual.introMarginTop,
      inkColor: mangaDirectoryColor('ink', this.appThemeScheme),
      mutedColor: mangaDirectoryColor('muted', this.appThemeScheme),
      accentColor: mangaDirectoryColor('accent', this.appThemeScheme),
    };
  }
  private onMangaFontIdentityChanged(): void {
    const identity = `${this.book.sourceId}\u0000${this.book.bookId}\u0000${this.book.contentKind}`;
    if (identity === this.mangaFontIdentity) {
      if (this.mounted && this.book.contentKind === 'manga' && !this.mangaFontsReady && this.mangaFontTask === undefined) this.prepareMangaDetailFonts();
      return;
    }
    this.mangaFontIdentity = identity;
    this.mangaFontGeneration += 1;
    this.mangaFontTask = undefined;
    this.mangaFontsReady = false;
    this.mangaFontsFailed = false;
    if (this.mounted && this.book.contentKind === 'manga') this.prepareMangaDetailFonts();
  }
  private prepareMangaDetailFonts(): void {
    if (!this.mounted || this.book.contentKind !== 'manga' || this.mangaFontTask !== undefined) return;
    const generation = ++this.mangaFontGeneration;
    const identity = this.mangaFontIdentity;
    this.mangaFontsFailed = false;
    this.mangaFontsReady = false;
    const task = prepareMangaSheetFonts();
    this.mangaFontTask = task;
    void task.then((ready: boolean): void => {
      if (!this.mounted || generation !== this.mangaFontGeneration || identity !== this.mangaFontIdentity || this.book.contentKind !== 'manga') return;
      this.mangaFontTask = undefined;
      this.mangaFontsReady = ready;
      this.mangaFontsFailed = !ready;
      if (ready) this.measureIntro();
    }).catch((_error: Error): void => {
      if (!this.mounted || generation !== this.mangaFontGeneration || identity !== this.mangaFontIdentity || this.book.contentKind !== 'manga') return;
      this.mangaFontTask = undefined;
      this.mangaFontsFailed = true;
    });
  }

  private recordFrameHeight(slot: string, height: number, key: number): void {
    const currentKey = slot === 'detail:dock' ? this.footerMeasurementKey : this.measurementKey;
    if (!this.mounted || key !== currentKey || height < 0) return;
    if (!this.measurements.record(slot, height, key, .1)) return;
    this.refreshGeometry();
  }

  private invalidateFrame(): void {
    if (!this.mounted || this.book === undefined) return;
    const metrics = ReaderWindowCoordinator.metrics();
    const headerInputs = JSON.stringify([this.liveWidth(), this.safeLeft(), this.safeRight(),
      metrics.systemFontScale, metrics.densityPixels, metrics.ready, isReaderNativeChromeStyle(this.navigationAppearance),
      this.book.sourceId, this.book.bookId, this.book.contentKind, this.book.contentKind === 'manga' && this.mangaFontsReady]);
    const footerInputs = JSON.stringify([headerInputs, this.detailKindConfirmed(), this.readingActionLabel(), this.shelfActionLabel()]);
    if (headerInputs !== this.headerInputs) {
      this.headerInputs = headerInputs;
      this.measurementKey += 1;
    }
    if (footerInputs !== this.footerInputs) {
      this.footerInputs = footerInputs;
      this.footerMeasurementKey += 1;
    }
    this.refreshGeometry();
  }

  private frameStyle(): ReaderFrameStyle {
    return buildDetailFrameStyle({
      isManga: this.book.contentKind === 'manga',
      appThemeScheme: this.appThemeScheme,
      navigationAppearance: this.navigationAppearance,
      headerScrolled: this.headerScrolled,
      nativeHeaderTopSafeInset: this.nativeHeaderTopSafeInset(),
      mangaPaperColor: mangaDirectoryColor('paper', this.appThemeScheme),
    });
  }

  private refreshGeometry(): void {
    const metrics = ReaderWindowCoordinator.metrics();
    const mangaSpec = this.mangaGeometrySpec();
    this.geometry = computeDetailPageGeometry({
      metrics,
      isManga: this.book.contentKind === 'manga',
      liveWidth: this.liveWidth(),
      viewportHeight: this.viewportHeight,
      safeLeft: this.safeLeft(),
      safeRight: this.safeRight(),
      measurementRevision: ++this.geometryRevision,
      navigationAppearance: this.navigationAppearance,
      headerTopSafeInset: this.headerTopSafeInset,
      headerSpec: this.headerSpec,
      measurements: this.measurements,
      measurementKey: this.measurementKey,
      footerMeasurementKey: this.footerMeasurementKey,
      wideDetail: this.wideDetail(),
      dockContentGap: this.dockContentGap(),
      restingDockHeight: (dockWidth: number): number => this.restingDockHeight(dockWidth),
      mangaSpec,
    });
  }

  private contentFrame(): SurfaceHorizontalFrame {
    return this.geometry.content.frame;
  }
  private dockFrame(content: SurfaceHorizontalFrame = this.contentFrame()): SurfaceHorizontalFrame {
    return computeDetailDockFrame(this.book.contentKind === 'manga', content,
      this.liveWidth(), this.safeLeft(), this.safeRight(), this.mangaGeometrySpec());
  }
  private liveWidth(): number {
    if (this.viewportWidth > 0) return this.viewportWidth;
    return this.readerWindowMetricsRevision < 0 ? 0 : ReaderWindowCoordinator.metrics().windowRect.width;
  }
  private safeLeft(): number { return readerVisualSafeLeft(ReaderWindowCoordinator.metrics()); }
  private safeRight(): number { return readerVisualSafeRight(ReaderWindowCoordinator.metrics()); }
  private displayIntro(): string { return bookIntroText(this.book.intro); }
  private introAreaChange(): (_old: Area, area: Area) => void {
    const book = this.book;
    return (_old: Area, area: Area): void => {
      if (!this.mounted || this.book.sourceId !== book.sourceId || this.book.bookId !== book.bookId ||
        this.book.contentKind !== book.contentKind) return;
      const width = readerPageAreaLength(area.width);
      if (Number.isFinite(width) && width > 0 && Math.abs(width - this.introMeasuredWidth) > .1) {
        this.introMeasuredWidth = width;
        this.measureIntro();
      }
    };
  }
  private measureIntro(): void {
    if (!this.mounted || this.book === undefined || (this.book.contentKind === 'manga' && !this.mangaFontsReady)) return;
    const outcome = measureDetailIntro({
      book: this.book,
      contentWidth: this.contentFrame().width,
      introMeasuredWidth: this.introMeasuredWidth,
      mangaFontScale: this.mangaFontScale(),
      mangaFontGeneration: this.mangaFontGeneration,
      previousSignature: this.introMeasurementSignature,
      mangaSpec: this.mangaGeometrySpec(),
      context: this.getUIContext(),
    });
    if (outcome.status === 'unchanged') return;
    this.introMeasurementSignature = outcome.signature;
    this.introMeasurementGeneration += 1;
    if (outcome.status === 'empty') {
      this.introExpanded = false;
      this.introOverflow = false;
      this.introMeasured = true;
    } else if (outcome.status === 'ready') {
      this.introOverflow = outcome.overflow;
      if (!this.introOverflow) this.introExpanded = false;
      this.introMeasured = true;
    } else {
      this.introOverflow = false;
      this.introMeasured = false;
    }
  }
  private lastShelfFeedback: string = '';
  private onShelfMessageChanged(): void {
    if (!this.shelfMessage) { this.lastShelfFeedback = ''; return; }
    const current = (): boolean => this.mounted && this.directoryFocusContext === 'detail' && this.detailBookAvailable();
    if (!current() || this.shelfMessage === this.lastShelfFeedback) return;
    this.lastShelfFeedback = this.shelfMessage;
    this.transientFeedback.show(() => this.getUIContext(), { message: this.shelfMessage, duration: READER_FEEDBACK_BRIEF_MS }, current);
  }
  private catalogLoading(): boolean { return this.catalogBusy; }
  private chapterEmptyMessage(): string {
    return detailChapterEmptyText(this.loadingMessage, this.readingEnabled, this.readingBlockedReason);
  }
  private refreshChapterPreview(): void {
    if (this.book === undefined) return;
    this.previewChapters = detailChapterPreview(this.toc, this.currentChapterIndex, this.book.contentKind === 'manga');
    if (this.detailPressedAction.startsWith('chapter:') && !this.previewChapters.some((entry: LocalReadingTocEntry): boolean =>
      this.detailPressedAction === `chapter:${entry.index}`)) this.clearDetailPress();
  }

  private onBookChanged(): void {
    this.onDirectoryFocusIdentityChanged();
    const layoutIdentity = `${this.book.sourceId}\u0000${this.book.bookId}\u0000${this.book.contentKind}`;
    if (this.mounted && this.layoutBookIdentity !== layoutIdentity) {
      if (!this.layoutBookIdentity.endsWith(`\u0000${this.book.contentKind}`)) this.measurements.clear();
      this.layoutBookIdentity = layoutIdentity;
    }
    if (this.mounted) {
      this.invalidateFrame();
      this.onMangaFontIdentityChanged();
    }
    const identity = layoutIdentity;
    if (identity !== this.shownBookIdentity) {
      this.headerScrolled = false;
      this.failedCoverUrls = [];
      this.introExpanded = false;
      this.introMeasuredWidth = 0;
      this.introMeasurementSignature = '';
      this.shownBookIdentity = identity;
    }
    this.refreshChapterPreview();
    this.measureIntro();
  }

  private onTocChanged(): void { this.refreshChapterPreview(); }

  private onMangaGeometryChanged(): void {
    if (!this.mounted || this.book === undefined) return;
    this.invalidateFrame();
    this.introMeasuredWidth = 0;
    this.measureIntro();
  }

  private readingActionLabel(): string {
    return detailReadingActionText(this.book, this.inBookshelf);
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
  private shelfActionLabel(): string { return this.shelfAction().label; }
  private shelfActionAvailable(): boolean { return this.shelfAction().enabled; }
  private shelfActionColor(): ResourceColor {
    const action = this.shelfAction();
    if (action.busy) return Color.Transparent;
    return action.tone === 'ink' ? this.detailColor('TOK_INK', 'ink') : this.detailColor('TOK_GREEN', 'accent');
  }
  private commitShelfAction(identity: string): void {
    if (!this.shelfActionAvailable() || identity !== this.admissionIdentity) return;
    if (this.adding) this.onCancelAdd(identity); else this.onRemove(identity);
  }
  private detailBookAvailable(): boolean { return detailBookIsAvailable(this.book.sourceId, this.inBookshelf); }
  private displayCoverUrl(): string | undefined {
    return [bookCoverDisplayUrl(this.book.displayCoverUrl), bookCoverDisplayUrl(this.book.coverUrl)]
      .find((url: string | undefined): boolean => url !== undefined && !this.failedCoverUrls.includes(url));
  }

  private coverErrorHandler(url: string | undefined): () => void {
    const identity = this.shownBookIdentity;
    return (): void => {
      if (!this.mounted || url === undefined || identity !== this.shownBookIdentity ||
        url !== this.displayCoverUrl()) return;
      this.failedCoverUrls = [...this.failedCoverUrls, url];
    };
  }

  private hasCover(): boolean { return this.displayCoverUrl() !== undefined; }
}
