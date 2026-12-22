import { LengthMetrics } from '@kit.ArkUI';
import inputMethod from '@ohos.inputMethod';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { RemoteReadingPositionScope } from '../../../common/reading/RemoteReadingPositionMigration';
import type { ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import type { MangaDownloadAction, MangaDownloadActionId } from '../../../common/MangaDownloadContracts';
import { isReaderNativeChromeStyle, isReaderRealtimeBlurEnabled, type ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import { currentRuntimeRequestPort } from '../../../app/ReaderRuntimePort';
import { ReaderMangaDownloadPopup } from '../../manga/ui/ReaderMangaDownloadPopup';
import { PageBackBar } from '../../../ui/chrome/PageBackBar';
import { readerSecondaryActionPadding, type ReaderSecondaryAction, type ReaderSecondaryChrome } from '../../../ui/chrome/ReaderSecondaryChrome';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderIconButton } from '../../../ui/controls/ReaderIconButton';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { readerMoreSymbol, readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { readerMorePresentation } from '../../../ui/foundation/ReaderUiSymbolCatalog';
import { TOK_SCREEN_INSET } from '../../../ui/foundation/ReaderLayoutTokens';
import { TYPE_PAGE_TITLE } from '../../../ui/foundation/ReaderTypography';
import { registerReaderFonts } from '../../../ui/foundation/ReaderFonts';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { readerInteractiveSafeBottom } from '../../../ui/foundation/ReaderWindowMetrics';
import { consumeReaderControlKeyboardBack } from '../../../ui/foundation/ReaderKeyboardBack';
import type { ReaderFrameStyle } from '../../../ui/layout/ReaderFrameStyle';
import { READER_STANDARD_PAGE_CONTENT_GAP, readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { ReaderPageScaffold } from '../../../ui/layout/ReaderPageScaffold';
import { ReaderPostLayoutFrame, scheduleReaderPostLayoutScrollAnchor, triggerReaderAppearanceFadeIn } from '../../../ui/layout/ReaderPostLayoutFrame';
import { readReaderScrollerOffsetY } from '../../../ui/layout/ReaderPageScrollHost';
import { ReaderPageGeometry, ReaderPageGeometryInput, resolveReaderPageGeometry } from '../../../ui/layout/ReaderPageGeometry';
import { ReaderImmersiveTopContent } from '../../../ui/layout/ReaderImmersiveTopVeil';
import { READER_FLOATING_ACTION_DISC_MARGIN_VP, READER_PRIMARY_ACTION_TOP_GAP_VP,
  readerFloatingHeaderBarFallbackHeight, readerNativeSecondaryContentStartInset, readerTopFadeProgress,
  resolveReaderStandardScrollAnchor, type ReaderScrollInsetAnchorRequest } from '../../../ui/layout/ReaderScrollLayout';
import { applyReaderPageChromeHeader, resolveReaderPageChromeFrameStyle, type ReaderPageChromeMode } from '../../../ui/layout/ReaderPageChromeFrame';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { sourceSwitchTriggerFocusId } from '../../../common/SourceSwitchSurfaceLifecycle';
import { isReaderLocalTxtFormat, type ReaderDirectoryNavigationPortFactory } from '../application/ReaderDirectoryNavigation';
import type {
  ReaderBookIdentity,
  ReaderDirectoryChapterStartBookmarkRequest,
} from '../presentation/ReaderBookmarkProjection';
import { EMPTY_READING_DIRECTORY_RECOVERY, type ReadingDirectoryRecovery } from '../presentation/ReadingDirectoryRecovery';
import { ReaderCatalogContent } from './ReaderCatalogContent';
import { ReaderDirectoryRecoverySurface } from './ReaderDirectoryRecoverySurface';
import { ReaderDirectoryRules, type ReaderDirectoryRulesRecoveryProjection } from './ReaderDirectoryRules';

interface ReaderMangaDirectoryMenuInput {
  opening: string;
  anchorOnly: boolean;
}

let catalogMountGeneration = 0;

@Component
export struct ReaderFullDirectory {
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences') @Watch('resize')
  private navigation: ReaderNavigationPreferences = defaultNavigationPreferences();
  @StorageProp('readerWindowMetricsRevision') @Watch('resize') private metricsRevision: number = 0;
  @Prop @Watch('reset') sourceId: string = '';
  @Prop @Watch('reset') bookId: string = '';
  @Prop bookTitle: string = '';
  @Prop bookKind: string = '';
  @Prop chapterTitle: string = '';
  @Prop currentChapterIndex: number = -1;
  @Prop currentChapterOffsetScalar: number = 0;
  @Prop currentPageOrdinal: number = -1;
  @Prop currentPageTotal: number = -1;
  @Prop entries: LocalReadingTocEntry[] = [];
  @Prop catalogMessage: string = '';
  @Prop catalogBusy: boolean = false;
  @Prop directoryRecovery: ReadingDirectoryRecovery = EMPTY_READING_DIRECTORY_RECOVERY;
  @Prop catalogContext: 'detail' | 'reader' = 'reader';
  @Prop @Watch('resize') headerTopSafeInset: number = -1;
  secondaryChrome: ReaderSecondaryChrome | undefined = undefined;
  @Prop @Watch('onInteractiveChanged') interactive: boolean = true;
  @Prop selectionBusy: boolean = false;
  @Prop reduceMotion: boolean = false;
  @Prop mangaSearch: boolean = false;
  @Prop manga: boolean = false;
  @Prop mangaDownloadEnabled: boolean = false;
  @Prop offlineBookOperationActive: boolean = false;
  @Prop chapterStartBookmarkCreationEnabled: boolean = false;
  bookmarkIdentity?: ReaderBookIdentity;
  navigationPortFactory?: ReaderDirectoryNavigationPortFactory;
  isOpeningCurrent: () => boolean = (): boolean => true;
  onRetryCatalog: () => void = (): void => {};
  onReconcileBookmarks: (generation: number, identity: string) => void = (): void => {};
  onContinueBookmarks: (generation: number, identity: string) => void = (): void => {};
  onReconcileOffline: (generation: number, identity: string) => void = (): void => {};
  onContinueOffline: (generation: number, identity: string) => void = (): void => {};
  onSelectChapter: (index: number) => void = (_index: number): void => {};
  onSelectNavigationTarget: (index: number, offset: number, scope?: RemoteReadingPositionScope, proof?: ReaderDirectoryTargetProof) => void = (): void => {};
  onSelectBookmark?: (id: string, index: number, offset: number, scope?: RemoteReadingPositionScope) => void;
  onDownloadChapter: (index: number) => void = (_index: number): void => {};
  onDownloadBook: () => void = (): void => {};
  onOpenCacheManagement: () => void = (): void => {};
  onClearBookOffline: () => void = (): void => {};
  onDeleteBookmarks: (times: number[]) => void = (_times: number[]): void => {};
  onCreateChapterStartBookmark: (request: ReaderDirectoryChapterStartBookmarkRequest) => void = (_request: ReaderDirectoryChapterStartBookmarkRequest): void => {};
  onLoadDownloadActions: (chapterIndex?: number) => Promise<MangaDownloadAction[]> = async (): Promise<MangaDownloadAction[]> => [];
  onDownloadAction: (action: MangaDownloadActionId, chapterIndex?: number) => Promise<void> = async (): Promise<void> => {};
  onSwitchSource: (focusId?: string) => void = (): void => {};
  onExit: () => void = (): void => {};
  onTemporaryBackBridge: (handler: (() => boolean) | undefined, identity: string) => void = (): void => {};

  @State private geometry: ReaderPageGeometry = new ReaderPageGeometry();
  @State @Watch('onTabChanged') private tab: string = 'directory';
  @State private rulesOpened: boolean = false;
  @State @Watch('syncHeaderScrolled') private rules: boolean = false;
  @State private headerScrolled: boolean = false;
  @State private topFadeProgress: number = 0;
  @State private headerAppearanceOpacity: number = 1;
  @State private catalogAnchorRequest: ReaderScrollInsetAnchorRequest | undefined = undefined;
  private catalogAnchorCounter: number = 0;
  private catalogOffset: number = 0;
  private rulesOffset: number = 0;
  private lastNativeTitle: boolean = false;
  private hasGeometry: boolean = false;
  private awaitingClassicHeaderMeasurement: boolean = false;
  private headerMeasurementAdjustPending: boolean = false;
  private appearanceFadeGeneration: number = 0;
  private rulesAnchorGeneration: number = 0;
  private pendingRulesAnchorTargetY: number | undefined = undefined;
  @State private rulesRevision: number = 0;
  @State private rulesRecovery: ReaderDirectoryRulesRecoveryProjection | undefined = undefined;
  @State private offlineMenu: boolean = false;
  @State private mangaMenu: boolean = false;
  @State private mangaGeneration: number = 0;
  @State private mangaActions: MangaDownloadAction[] = [];
  @State private mangaLoading: boolean = false;
  @State private mangaError: string = '';
  @State private mangaCloseTimer: number = -1;
  private mangaChapter: number | undefined = undefined;
  private mounted: boolean = false;
  @State private leaving: boolean = false;
  private mountIdentity: string = '';
  private viewportWidth: number = 0;
  private viewportHeight: number = 0;
  private origin: number = 0;
  private headerHeight: number = 54;
  private headerHeightRevision: number = -1;
  private readonly rulesScroller: Scroller = new Scroller();

  aboutToAppear(): void {
    this.mounted = true;
    this.leaving = false;
    this.lastNativeTitle = this.nativeTitle();
    this.mountIdentity = 'reader-catalog:' + String(++catalogMountGeneration);
    const mount = this.mountIdentity;
    registerReaderFonts(this.getUIContext().getFont());
    this.onTemporaryBackBridge((): boolean => this.back(mount), mount);
    this.resize();
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.appearanceFadeGeneration += 1;
    this.rulesAnchorGeneration += 1;
    this.pendingRulesAnchorTargetY = undefined;
    this.headerAppearanceOpacity = 1;
    this.hasGeometry = false;
    this.awaitingClassicHeaderMeasurement = false;
    this.headerMeasurementAdjustPending = false;
    this.onTemporaryBackBridge(undefined, this.mountIdentity);
    this.reset();
  }

  private onTabChanged(): void {
    this.catalogOffset = 0;
    this.syncHeaderScrolled();
  }

  private syncHeaderScrolled(): void {
    const offset = this.rules ? this.rulesOffset : this.catalogOffset;
    const scrolled = offset > 4;
    const progress = readerTopFadeProgress(offset);
    if (scrolled !== this.headerScrolled) this.headerScrolled = scrolled;
    if (progress !== this.topFadeProgress) this.topFadeProgress = progress;
  }

  private updateHeaderScrolled(offset: number, forRules: boolean): void {
    if (forRules) this.rulesOffset = offset;
    else this.catalogOffset = offset;
    this.syncHeaderScrolled();
  }

  private reset(): void {
    this.leaving = false;
    this.catalogOffset = 0;
    this.rulesOffset = 0;
    this.pendingRulesAnchorTargetY = undefined;
    this.headerScrolled = false;
    this.topFadeProgress = 0;
    this.rules = false;
    this.rulesOpened = false;
    this.rulesRevision = 0;
    this.rulesRecovery = undefined;
    this.offlineMenu = false;
    this.closeMangaMenu();
    this.tab = 'directory';
  }

  private onInteractiveChanged(): void {
    if (this.interactive) this.leaving = false;
  }

  private opening(): string { return JSON.stringify([this.mountIdentity, this.sourceId, this.bookId]); }
  private current(): boolean { return this.mounted && !this.leaving && this.interactive && this.isOpeningCurrent(); }
  private catalogCurrent(opening: string): boolean { return this.current() && !this.selectionBusy && !this.rules && opening === this.opening(); }
  private offlineReady(): boolean { return this.sourceId !== 'local' && !this.offlineBookOperationActive && this.directoryRecovery.offlineBlocked !== true; }

  private canEditRules(): boolean {
    if (this.manga || this.sourceId !== 'local' || this.bookId.length === 0 || !isReaderLocalTxtFormat(this.bookKind)) return false;
    try { return currentRuntimeRequestPort().supportsCoreCapability('reading.directory.view.v2'); }
    catch (_) { return false; }
  }

  private back(mount: string): boolean {
    if (mount !== this.mountIdentity || !this.current()) return false;
    if (consumeReaderControlKeyboardBack(readerWindowMetrics(), {
      hideTextInput: (): Promise<void> => inputMethod.getController().hideTextInput(),
      onFailure: (_error: Error): void => {},
    })) return true;
    if (this.mangaCloseTimer >= 0) return true;
    if (this.mangaMenu) this.requestMangaClose();
    else if (this.offlineMenu) this.offlineMenu = false;
    else if (this.rules) this.rules = false;
    else { this.leaving = true; this.onExit(); }
    return true;
  }

  private requestMangaClose(): void {
    if (!this.mangaMenu || this.mangaCloseTimer >= 0) return;
    const generation = this.mangaGeneration;
    const opening = this.opening();
    this.mangaMenu = false;
    this.mangaCloseTimer = setTimeout((): void => this.finishMangaMenu(opening, generation), 750);
  }

  private closeMangaMenu(): void {
    if (this.mangaCloseTimer >= 0) clearTimeout(this.mangaCloseTimer);
    this.mangaCloseTimer = -1;
    this.mangaMenu = false;
    this.mangaGeneration += 1;
    this.mangaLoading = false;
  }

  private finishMangaMenu(opening: string, generation: number): void {
    if (!this.mounted || opening !== this.opening() || generation !== this.mangaGeneration) return;
    this.closeMangaMenu();
    if (!this.nativeTitle() || !this.catalogCurrent(opening)) return;
    const closedGeneration = this.mangaGeneration;
    const context = this.getUIContext();
    try {
      context.postFrameCallback(new ReaderPostLayoutFrame(context, (): void => {
        if (!this.catalogCurrent(opening) || this.mangaGeneration !== closedGeneration || !this.nativeTitle()) return;
        try { context.getFocusController().requestFocus('reader-manga-download:' + opening); }
        catch (_) { /* A retiring native title no longer owns focus. */ }
      }));
    } catch (_) { /* A detached directory cannot restore native focus. */ }
  }

  private async loadManga(chapter?: number): Promise<void> {
    const opening = this.opening();
    if (!this.mangaDownloadEnabled || !this.catalogCurrent(opening) || this.mangaCloseTimer >= 0) return;
    const generation = ++this.mangaGeneration;
    this.mangaChapter = chapter;
    this.mangaMenu = true;
    this.mangaActions = [];
    this.mangaError = '';
    this.mangaLoading = true;
    const current = (): boolean => this.catalogCurrent(opening) && this.mangaMenu && this.mangaGeneration === generation;
    try {
      const actions = await this.onLoadDownloadActions(chapter);
      if (current()) this.mangaActions = actions;
    } catch (_) {
      if (current()) this.mangaError = '下载状态暂时无法读取，请重试';
    } finally {
      if (current()) this.mangaLoading = false;
    }
  }

  private chooseManga(action: MangaDownloadActionId, generation: number): void {
    const opening = this.opening();
    if (!this.catalogCurrent(opening) || generation !== this.mangaGeneration || !this.mangaMenu || this.mangaLoading ||
      !this.mangaActions.some((item: MangaDownloadAction): boolean => item.id === action)) return;
    const chapter = this.mangaChapter;
    this.requestMangaClose();
    void this.onDownloadAction(action, chapter).catch((): void => {});
  }

  private resize(): void {
    if (!this.mounted) return;
    const headerMeasurementAdjust = this.headerMeasurementAdjustPending;
    this.headerMeasurementAdjustPending = false;
    const previousNativeTitle = this.lastNativeTitle;
    const previousStartInset = this.geometry.content.startInset;
    const metrics = readerWindowMetrics();
    const input = new ReaderPageGeometryInput(metrics);
    input.viewportWidth = this.viewportWidth;
    input.viewportHeight = this.viewportHeight;
    input.originX = this.origin;
    input.contentHorizontalPadding = TOK_SCREEN_INSET;
    input.contentHorizontalSafeArea = 'interactive';
    input.contentMaxWidth = this.manga ? 1000 : 740;
    if (this.nativeTitle()) {
      input.contentGap = readerNativeSecondaryContentStartInset(this.safeTop());
    } else {
      input.contentGap = READER_STANDARD_PAGE_CONTENT_GAP;
      applyReaderPageChromeHeader(input, { floatingHeader: true, navigationPreferences: this.navigation,
        chromeMode: this.chromeMode(), topSafeInset: this.safeTop(),
        measuredHeaderHeight: this.headerHeightRevision === this.metricsRevision ? this.headerHeight : undefined,
        fallbackFloatingHeight: readerFloatingHeaderBarFallbackHeight(
          metrics.systemFontScale, TYPE_PAGE_TITLE.lineHeightFp as number, this.subtitle().length > 0) });
      if (this.secondaryContract()) {
        input.headerTop += this.safeTop();
        input.headerInsetLeft = Math.max(input.headerInsetLeft, TOK_SCREEN_INSET);
        input.headerInsetRight = Math.max(input.headerInsetRight, TOK_SCREEN_INSET);
      }
    }
    this.geometry = resolveReaderPageGeometry(input);
    const nextNativeTitle = this.nativeTitle();
    const nextStartInset = this.geometry.content.startInset;
    const chromeChanged = this.hasGeometry && previousNativeTitle !== nextNativeTitle;
    this.lastNativeTitle = nextNativeTitle;
    this.hasGeometry = true;
    if (chromeChanged) {
      this.awaitingClassicHeaderMeasurement = !nextNativeTitle;
    } else if (nextNativeTitle) {
      this.awaitingClassicHeaderMeasurement = false;
    }
    if (chromeChanged || (headerMeasurementAdjust && !nextNativeTitle && Math.abs(nextStartInset - previousStartInset) > 0.05)) {
      this.applyChromeTransitionContinuity(previousStartInset, nextStartInset, nextNativeTitle, chromeChanged);
    }
  }

  private applyChromeTransitionContinuity(
    previousStartInset: number,
    nextStartInset: number,
    nextNativeTitle: boolean,
    animateHeader: boolean = true,
  ): void {
    if (this.rules) {
      const currentY = this.pendingRulesAnchorTargetY !== undefined ?
        this.pendingRulesAnchorTargetY : (readReaderScrollerOffsetY(this.rulesScroller) ?? this.rulesOffset);
      const decision = resolveReaderStandardScrollAnchor({
        previousStartInset,
        nextStartInset,
        previousImmersiveTitleHeight: 0,
        nextImmersiveTitleHeight: 0,
        currentOffsetY: currentY,
        chromeChanged: true,
      });
      if (decision.compensate) {
        const generation = ++this.rulesAnchorGeneration;
        this.pendingRulesAnchorTargetY = decision.targetOffsetY;
        scheduleReaderPostLayoutScrollAnchor(
          (): UIContext => this.getUIContext(),
          this.rulesScroller,
          decision.targetOffsetY,
          (): boolean => this.mounted && generation === this.rulesAnchorGeneration,
          (appliedY: number): void => {
            this.pendingRulesAnchorTargetY = undefined;
            this.updateHeaderScrolled(appliedY, true);
          },
        );
      }
    } else if (this.catalogOffset > 0 && Math.abs(nextStartInset - previousStartInset) > 0.05) {
      this.catalogAnchorRequest = {
        token: ++this.catalogAnchorCounter,
        previousStartInset,
        nextStartInset,
      };
    }
    if (!animateHeader) return;
    const fadeGeneration = ++this.appearanceFadeGeneration;
    if (!nextNativeTitle) {
      triggerReaderAppearanceFadeIn(
        (): UIContext => this.getUIContext(),
        this.reduceMotion,
        (): boolean => this.mounted && fadeGeneration === this.appearanceFadeGeneration,
        (opacity: number): void => { this.headerAppearanceOpacity = opacity; },
      );
    } else {
      this.headerAppearanceOpacity = 1;
    }
  }

  private sourceSwitchFocusId(): string {
    return sourceSwitchTriggerFocusId(this.sourceId, this.bookId, 'directory-source');
  }

  private secondaryContract(): boolean {
    this.metricsRevision;
    return this.secondaryChrome?.enabled() === true;
  }

  private nativeTitle(): boolean {
    return this.secondaryContract() && this.secondaryChrome?.nativeTitle(this.navigation) === true;
  }

  private safeTop(): number { return Math.max(0, this.headerTopSafeInset); }

  private chromeMode(): ReaderPageChromeMode {
    if (!this.secondaryContract()) return 'auto';
    return this.nativeTitle() ? 'nativeEdge' : 'floatingPill';
  }

  private frameStyle(): ReaderFrameStyle {
    const background = readerAppColor('TOK_PAPER', this.scheme);
    return resolveReaderPageChromeFrameStyle({ appThemeScheme: this.scheme, backgroundColor: background,
      chromeMode: this.chromeMode(), floatingHeader: true, navigationPreferences: this.navigation,
      scrolled: this.headerScrolled && !this.secondaryContract(), topSafeInset: this.safeTop() });
  }

  private subtitle(): string {
    if (this.manga && this.currentPageOrdinal >= 0 && this.currentPageTotal > 0) {
      return `${this.bookTitle} · ${this.currentPageOrdinal + 1}/${this.currentPageTotal}`;
    }
    const unit = this.manga ? '话' : '章';
    const base = this.bookTitle.length > 0 ? this.bookTitle : this.chapterTitle;
    return this.entries.length > 0 ? `${base} · 共 ${this.entries.length} ${unit}` : base;
  }

  @Builder
  private mangaDownloadMenu($$: ReaderMangaDirectoryMenuInput) {
    ReaderMangaDownloadPopup({ visible: this.mangaMenu, generation: this.mangaGeneration, anchorOnly: $$.anchorOnly,
      reduceMotion: this.reduceMotion, availableWidth: this.geometry.content.frame.width,
      focusId: 'reader-manga-download:' + $$.opening, actions: this.mangaActions, loading: this.mangaLoading,
      failureMessage: this.mangaError, directoryRecovery: this.directoryRecovery, recoveryActive: this.current(), inFullDirectory: true,
      onOpen: (): void => { if (this.catalogCurrent($$.opening)) void this.loadManga(); },
      onClosed: (generation: number): void => this.finishMangaMenu($$.opening, generation),
      onAction: (action: MangaDownloadActionId, generation: number): void => this.chooseManga(action, generation),
      onRetry: (generation: number): void => {
        if (this.catalogCurrent($$.opening) && generation === this.mangaGeneration) void this.loadManga(this.mangaChapter);
      },
      onReconcileOffline: (generation: number, id: string, popup: number): void => {
        if (this.catalogCurrent($$.opening) && popup === this.mangaGeneration) this.onReconcileOffline(generation, id);
      }, onContinueOffline: (generation: number, id: string, popup: number): void => {
        if (this.catalogCurrent($$.opening) && popup === this.mangaGeneration) this.onContinueOffline(generation, id);
      } });
  }

  @Builder
  private menuHeader(opening: string) {
    if (this.manga && this.mangaDownloadEnabled) {
      this.mangaDownloadMenu({ opening, anchorOnly: false });
    } else if (!this.manga && (this.sourceId !== 'local' || this.canEditRules())) {
      if (this.canEditRules()) {
        ReaderButton({ label: '目录规则', variant: 'tonal', visualSize: 'small', scheme: this.scheme,
          actionEnabled: this.catalogCurrent(opening), onAction: (): void => this.openDirectoryActions(opening) });
      } else {
        ReaderIconButton({
          symbol: readerMoreSymbol(this.moreUsesSystemSymbol()),
          presentation: readerMorePresentation(this.moreUsesSystemSymbol()),
          accessibilityLabel: '更多',
          focusId: 'reader-directory-more',
          actionEnabled: this.catalogCurrent(opening),
          onTap: (): void => this.openDirectoryActions(opening),
        });
      }
    }
  }

  private moreUsesSystemSymbol(): boolean {
    return this.secondaryChrome?.nativeTitle(this.navigation) ?? isReaderNativeChromeStyle(this.navigation);
  }

  private secondaryActions(opening: string): ReaderSecondaryAction[] {
    const enabled = this.catalogCurrent(opening);
    if (this.manga) {
      return this.mangaDownloadEnabled ? [{
        label: '漫画下载管理', id: 'reader-manga-download:' + opening, enabled,
        symbol: readerUiSymbol('download'), onAction: (): void => { if (this.catalogCurrent(opening)) void this.loadManga(); },
      }] : [];
    }
    if (this.canEditRules()) {
      return [{ label: '目录规则', id: 'reader-directory-more', enabled, symbol: readerUiSymbol('settings'),
        onAction: (): void => this.openDirectoryActions(opening) }];
    }
    return this.sourceId !== 'local' ? [{ label: '更多', id: 'reader-directory-more', enabled,
      symbol: readerMoreSymbol(true), presentation: readerMorePresentation(true), onAction: (): void => this.openDirectoryActions(opening) }] : [];
  }

  private openDirectoryActions(opening: string): void {
    if (!this.catalogCurrent(opening)) return;
    if (this.canEditRules()) {
      this.rulesOpened = true;
      this.rules = true;
    } else {
      this.offlineMenu = !this.offlineMenu;
    }
  }

  private offlineAction(opening: string, requiresAdmission: boolean, action: () => void): void {
    if (!this.catalogCurrent(opening) || !this.offlineMenu || requiresAdmission && !this.offlineReady()) return;
    this.offlineMenu = false;
    action();
  }

  @Builder
  private tabs(opening: string) {
    Flex({
      wrap: FlexWrap.Wrap,
      justifyContent: FlexAlign.Center,
      alignItems: ItemAlign.Center,
      space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(6) },
    }) {
      ReaderButton({ label: '目录', variant: this.tab === 'directory' ? 'primary' : 'subtle', visualSize: 'small',
        scheme: this.scheme, selectionSemantic: true, primary: this.tab === 'directory',
        onAction: (): void => { if (this.catalogCurrent(opening)) this.tab = 'directory'; } });
      ReaderButton({ label: '书签', variant: this.tab === 'bookmarks' ? 'primary' : 'subtle', visualSize: 'small',
        scheme: this.scheme, selectionSemantic: true, primary: this.tab === 'bookmarks',
        onAction: (): void => { if (this.catalogCurrent(opening)) this.tab = 'bookmarks'; } });
      if (this.sourceId !== 'local' && this.catalogContext === 'reader') {
        ReaderButton({ label: '换源', variant: 'tonal', visualSize: 'small', scheme: this.scheme,
          focusId: this.sourceSwitchFocusId(), onAction: (): void => {
            if (this.catalogCurrent(opening)) this.onSwitchSource(this.sourceSwitchFocusId());
          } });
      }
    }.width('100%');
  }

  @Builder
  private ruleEditor(opening: string) {
    Scroll(this.rulesScroller) {
      Column({ space: 6 }) {
        if (this.rulesRecovery !== undefined && this.rulesRecovery.view.visible) {
          ReaderRecoveryNotice({ view: this.rulesRecovery.view, tag: '目录规则', busy: this.rulesRecovery.busy,
            actionLabel: this.rulesRecovery.actionLabel, secondaryActionLabel: this.rulesRecovery.secondaryActionLabel,
            onReconcile: (generation: number): void => {
              if (this.current() && this.rules && opening === this.opening()) this.rulesRecovery?.onReconcile(generation);
            },
            onSecondaryAction: (generation: number): void => {
              if (this.current() && this.rules && opening === this.opening()) this.rulesRecovery?.onSecondaryAction(generation);
            } });
        }
        ReaderDirectoryRules({ bookId: this.bookId, reduceMotion: this.reduceMotion, interactionEnabled: this.rules && this.current(),
          focusTargetId: 'reader-directory-rules',
          previewActive: this.rules, availableWidthVp: this.geometry.content.frame.width, availableHeightVp: this.viewportHeight,
          isPresentationCurrent: (): boolean => this.current() && this.rules && opening === this.opening(),
          onApplied: (): void => { if (this.current() && opening === this.opening()) this.rulesRevision += 1; },
          onRecoveryChanged: (recovery: ReaderDirectoryRulesRecoveryProjection | undefined): void => {
            if (this.current() && opening === this.opening() && (recovery === undefined || recovery.bookId === this.bookId)) {
              this.rulesRecovery = recovery;
            }
          } });
      }.width('100%').padding({ top: this.geometry.content.startInset, bottom: readerInteractiveSafeBottom(readerWindowMetrics()) });
    }.width('100%').layoutWeight(1).align(Alignment.TopStart).scrollBar(BarState.Off)
      .onWillStartDragging((): void => {
        this.rulesAnchorGeneration += 1;
        this.pendingRulesAnchorTargetY = undefined;
      })
      .onDidScroll((): void => {
        const offset = readReaderScrollerOffsetY(this.rulesScroller);
        if (offset !== undefined) this.updateHeaderScrolled(offset, true);
      });
  }

  @Builder
  private catalog(opening: string) {
    Column({ space: 6 }) {
      if (!this.manga && this.catalogContext === 'reader') this.tabs(opening);
      if (this.offlineMenu && this.sourceId !== 'local') {
        Flex({
          wrap: FlexWrap.Wrap,
          justifyContent: FlexAlign.Center,
          alignItems: ItemAlign.Center,
          space: { main: LengthMetrics.vp(6), cross: LengthMetrics.vp(6) },
        }) {
          ReaderButton({ label: '下载本书', variant: 'tonal', visualSize: 'medium', scheme: this.scheme,
            actionEnabled: this.offlineReady(), onAction: (): void => this.offlineAction(opening, true, this.onDownloadBook) });
          ReaderButton({ label: '缓存管理', variant: 'subtle', visualSize: 'medium', scheme: this.scheme,
            onAction: (): void => this.offlineAction(opening, false, this.onOpenCacheManagement) });
          ReaderButton({ label: '清除本书离线', scheme: this.scheme, variant: 'danger', actionEnabled: this.offlineReady(),
            onAction: (): void => this.offlineAction(opening, true, this.onClearBookOffline) });
        }.width('100%');
      }
      ReaderDirectoryRecoverySurface({ recovery: this.directoryRecovery, grouped: true,
        presentationActive: this.current(), isPresentationCurrent: (): boolean => this.catalogCurrent(opening),
        onReconcileBookmarks: this.onReconcileBookmarks, onContinueBookmarks: this.onContinueBookmarks,
        onReconcileOffline: this.onReconcileOffline, onContinueOffline: this.onContinueOffline });
      ReaderCatalogContent({ entries: this.entries, tab: this.tab, opening, catalogBusy: this.catalogBusy,
        catalogMessage: this.catalogMessage, manga: this.manga, sourceId: this.sourceId, bookId: this.bookId,
        rowHeight: this.manga ? 58 : 48, bookmarkIdentity: this.bookmarkIdentity,
        bookmarkLoadFailed: this.directoryRecovery.bookmarksReadbackFailed === true,
        bookmarkLoadMessage: this.directoryRecovery.bookmarks.message,
        navigationRevision: this.rulesRevision, navigationPortFactory: this.navigationPortFactory,
        prepareLocalTxt: this.catalogContext === 'detail' && this.sourceId === 'local' && isReaderLocalTxtFormat(this.bookKind),
        currentChapterIndex: this.currentChapterIndex,
        currentChapterOffsetScalar: this.currentChapterOffsetScalar,
        availableWidth: this.geometry.content.frame.width,
        interactionEnabled: this.current() && !this.selectionBusy && !this.rules,
        inputCurrent: (): boolean => this.catalogCurrent(opening), downloadEnabled: this.manga ? this.mangaDownloadEnabled : this.sourceId !== 'local',
        bookmarkWriteEnabled: this.directoryRecovery.bookmarkWriteEnabled === true, bookmarkCreationEnabled: this.chapterStartBookmarkCreationEnabled,
        onRequireCatalog: this.onRetryCatalog,
        onRetryBookmarks: this.onRetryCatalog,
        onOpenCacheManagement: this.manga && this.mangaDownloadEnabled ? this.onOpenCacheManagement : undefined,
        onReturnDirectory: (): void => { if (this.catalogCurrent(opening)) this.tab = 'directory'; },
        onSelectChapter: this.onSelectChapter, onSelectTarget: this.onSelectNavigationTarget, onSelectBookmark: this.onSelectBookmark,
        onDownloadChapter: (index: number): void => {
          if (!this.catalogCurrent(opening)) return;
          if (this.manga) void this.loadManga(index);
          else if (this.directoryRecovery.offlineBlocked !== true) this.onDownloadChapter(index);
        },
        onDeleteBookmarks: this.onDeleteBookmarks, onCreateBookmark: this.onCreateChapterStartBookmark,
        scrollAnchorRequest: this.catalogAnchorRequest,
        onScrollOffset: (offset: number): void => this.updateHeaderScrolled(offset, false),
      }).width('100%').layoutWeight(1);
    }.width('100%').layoutWeight(1).padding({ top: this.geometry.content.startInset, bottom: readerInteractiveSafeBottom(readerWindowMetrics()) });
  }

  @Builder
  private directoryHeaderTrailing() {
    ForEach([this.opening()], (opening: string): void => {
      this.menuHeader(opening);
    }, (opening: string): string => opening);
  }

  @Builder
  private directoryHeader() {
    PageBackBar({ title: this.rules ? '目录规则' : '目录', subtitle: this.subtitle(), floating: true, centered: true,
      secondaryChrome: this.secondaryChrome, secondaryActions: this.secondaryActions(this.opening()),
      secondaryHeaderCovered: !this.interactive || this.leaving || this.mangaMenu ||
        this.mangaCloseTimer >= 0,
      backFocusId: 'reader-directory-back', balancedCenteredSlots: true, trailingWidthVp: 96,
      onBack: (): void => { this.back(this.mountIdentity); },
      trailing: (): void => { this.directoryHeaderTrailing(); } });
  }

  @Builder
  private pageContent() {
    Stack({ alignContent: Alignment.Top }) {
      Column() {
        ForEach([this.opening()], (opening: string): void => {
          this.catalog(opening);
        }, (opening: string): string => opening);
      }.width('100%').height('100%')
        .visibility(this.rules ? Visibility.Hidden : Visibility.Visible)
        .hitTestBehavior(this.rules ? HitTestMode.None : HitTestMode.Default)
        .accessibilityLevel(this.rules ? 'no-hide-descendants' : 'auto');
      if (this.rulesOpened) {
        Column() {
          ForEach([this.opening()], (opening: string): void => {
            this.ruleEditor(opening);
          }, (opening: string): string => opening);
        }.width('100%').height('100%')
          .visibility(this.rules ? Visibility.Visible : Visibility.Hidden)
          .hitTestBehavior(this.rules ? HitTestMode.Default : HitTestMode.None)
          .accessibilityLevel(this.rules ? 'auto' : 'no-hide-descendants');
      }
    }.width('100%').height('100%').constraintSize({ maxWidth: Math.max(1, this.geometry.content.frame.width) })
      .margin({ left: this.geometry.content.frame.left });
  }

  @Builder
  private immersiveBody() {
    if (this.secondaryChrome !== undefined) {
      ReaderImmersiveTopContent({ immersiveEnabled: this.nativeTitle(), safeTop: this.safeTop(),
        progress: this.topFadeProgress, scheme: this.scheme, effects: isReaderRealtimeBlurEnabled(this.navigation),
        content: (): void => { this.pageContent(); } });
    } else {
      this.pageContent();
    }
  }

  @Builder
  private directoryFrame() {
    ReaderPageScaffold({ frameStyle: this.frameStyle(), geometry: this.geometry,
      headerVisible: !this.nativeTitle(), headerPresentationOnly: this.nativeTitle(),
      headerOpacity: this.headerAppearanceOpacity,
      headerMeasurementKey: this.metricsRevision,
      header: (): void => { this.directoryHeader(); },
      onHeaderHeightChange: (height: number, key: number): void => {
        if (!this.mounted || key !== this.metricsRevision || this.nativeTitle() || height <= 0) return;
        const pendingMeasure = this.awaitingClassicHeaderMeasurement;
        this.awaitingClassicHeaderMeasurement = false;
        if (this.headerHeightRevision !== key || Math.abs(this.headerHeight - height) >= 1) {
          this.headerHeight = height;
          this.headerHeightRevision = key;
          this.headerMeasurementAdjustPending = pendingMeasure;
          this.resize();
        }
      },
      content: (): void => { this.immersiveBody(); },
    }).onAreaChange(this.viewportAreaHandler(this.metricsRevision, this.mountIdentity));
  }

  private viewportAreaHandler(revision: number, mount: string): (_old: Area, area: Area) => void {
    return (_old: Area, area: Area): void => {
      if (!this.mounted || mount !== this.mountIdentity || revision !== this.metricsRevision) return;
      const width = readerPageAreaLength(area.width), height = readerPageAreaLength(area.height);
      const origin = readerPageAreaLength(area.globalPosition.x);
      if (Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0 &&
        (width !== this.viewportWidth || height !== this.viewportHeight || origin !== this.origin)) {
        this.viewportWidth = width;
        this.viewportHeight = height;
        this.origin = Number.isFinite(origin) ? origin : 0;
        this.resize();
      }
    };
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      this.directoryFrame();
      if (this.nativeTitle() && this.manga && this.mangaDownloadEnabled) {
        Row() { this.mangaDownloadMenu({ opening: this.opening(), anchorOnly: true }); }
          .width('100%').justifyContent(FlexAlign.End).padding({
            right: readerSecondaryActionPadding(readerWindowMetrics()) + READER_FLOATING_ACTION_DISC_MARGIN_VP,
          })
          .margin({ top: this.safeTop() + READER_PRIMARY_ACTION_TOP_GAP_VP + READER_FLOATING_ACTION_DISC_MARGIN_VP })
          .hitTestBehavior(HitTestMode.None).accessibilityLevel('no-hide-descendants');
      }
    }.width('100%').height('100%')
      .hitTestBehavior(this.leaving || !this.interactive ? HitTestMode.None : HitTestMode.Default)
      .accessibilityLevel(this.leaving || !this.interactive ? 'no-hide-descendants' : 'auto');
  }
}
