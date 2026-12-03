import type { ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import { ReaderActionAccessibility, readerActionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { ReaderPanelFrame, readerPanelOuterRadius, readerPanelOuterShadow } from '../../../ui/surfaces/ReaderPanelFrame';
import { readerSurfaceElevation } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { READER_NO_SHADOW } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { MangaDirectoryCurrentFooter } from './MangaDirectoryCurrentFooter';
import { MangaDirectoryPressFeedback } from '../../../ui/foundation/MangaDirectoryPressFeedback';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { MANGA_DIRECTORY_VISUAL as visual, mangaDirectoryColor, mangaDirectoryScale, mangaDirectoryQuickMinimumListHeight } from './MangaDirectoryVisual';
import { mangaDirectoryUtilityGeometry, type MangaDirectoryUtilityGeometry } from './MangaDirectoryUtilityGeometry';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import type { RemoteReadingSession, RemoteReadingTocEntry } from '../../../common/reading/ReadingFlowTypes';
import { ReaderSearchField } from '../../../ui/controls/ReaderSearchField';
import { ReaderDirectoryNavigationSurface } from '../../../app/composition/ReaderDirectoryNavigationSurfaceBridge';
import { ReaderDirectoryDataPublication } from '../../../common/reading/ReaderDirectoryDataSnapshot';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { RemoteReadingPositionScope } from '../../../common/reading/RemoteReadingPositionMigration';
import { mangaUsesPersistentDirectory, mangaDirectoryColumnWidth } from './MangaLayoutPolicy';
import { MangaBookPresentation } from '../presentation/MangaBookPresentation';
import { mangaDirectoryDisplay } from './MangaDirectoryDisplay';
import { MangaReadingDirectoryFallback } from './MangaReadingDirectoryFallback';
import { READER_FONT_NOTO_SANS_SC_UI_BOLD, READER_FONT_NOTO_SANS_SC_UI_REGULAR, READER_FONT_NOTO_SANS_SC_UI_MEDIUM } from '../../../ui/foundation/ReaderFontFamilies';
import type { MangaSessionController } from '../application/MangaSessionController';
import type { ReaderInsetsVp } from '../../../ui/foundation/ReaderWindowMetrics';
import type { ReaderSurfaceMaterialDecision, ReaderSurfaceMaterialRole } from '../../../app/HarmonyCapabilityPolicy';
import type {
  MangaChromeDirectory,
  MangaDirectoryChapterNavigation,
  MangaDirectoryPosition,
  MangaDirectorySheetControls,
  MangaViewportDirectory,
} from './MangaReaderUiContracts';
export type {
  MangaDirectoryChapterNavigation,
  MangaDirectoryPosition,
  MangaDirectorySheetControls,
} from './MangaReaderUiContracts';

@Observed
export class MangaDirectoryRenderState {
  @Track quickHeaderMeasured: number = 0;
  @Track directoryUtilityMeasured: number = 0;
  @Track quickFooterMeasured: number = 0;
  @Track directoryQuery: string = '';
  @Track directoryAscending: boolean = true;
  @Track directoryRevision: number = 0;
  @Track directoryOpenRevision: number = 0;
  @Track directoryScrolled: boolean = false;
}

export interface MangaDirectoryBook {
  readonly sourceId: string;
  readonly bookId: string;
  readonly bookTitle: string;
  readonly controller: MangaSessionController | undefined;
  readonly remoteSession: RemoteReadingSession | undefined;
  readonly directoryCurrentChapterIndex: number;
  readonly directoryProjection: LocalReadingTocEntry[];
  readonly downloadEnabled: boolean;
  readonly isReaderIdentityCurrent: () => boolean;
}

export interface MangaDirectoryWindow {
  readonly panel: string;
  readonly reduceMotion: boolean;
  readonly stageWidth: number;
  readonly stageHeight: number;
  readonly windowInteractiveInsets: (_revision: number) => ReaderInsetsVp;
  readonly windowMetricsRevision: number;
}

export interface MangaDirectoryChapter {
  readonly setChapterEnd: (value: boolean) => void;
  readonly mounted: boolean;
  readonly title: string;
}

export interface MangaDirectoryActions {
  readonly onDirectory: () => void;
  readonly onRemoteSessionReady: (session: RemoteReadingSession, refreshDirectoryDisplay?: boolean) => void;
  readonly onSelectDirectoryTarget: (chapterIndex: number, proof?: ReaderDirectoryTargetProof) => void;
}

export interface MangaDirectoryNativeSlots {
  readonly directoryFallback: (catalog: boolean, identity: string) => void;
}

export interface MangaDirectoryMount {
  readonly book: MangaDirectoryBook;
  readonly window: MangaDirectoryWindow;
  readonly chapter: MangaDirectoryChapter;
  readonly actions: MangaDirectoryActions;
  readonly slots: MangaDirectoryNativeSlots;
  readonly sheet: () => MangaDirectorySheetControls;
  readonly position: () => MangaDirectoryPosition;
  readonly navigation: () => MangaDirectoryChapterNavigation;
}

/** Directory mount identity, search/sort scope and the rail or drawer scroll admission. */
export class MangaDirectoryDrawer implements MangaChromeDirectory, MangaViewportDirectory {
  readonly scene: MangaDirectoryMount;
  private readonly readState: () => MangaDirectoryRenderState;

  constructor(scene: MangaDirectoryMount, readState: () => MangaDirectoryRenderState) {
    this.scene = scene;
    this.readState = readState;
  }

  get state(): MangaDirectoryRenderState { return this.readState(); }

  readonly directoryListScroller: Scroller = new Scroller();
  readonly directoryPublication: ReaderDirectoryDataPublication = new ReaderDirectoryDataPublication();
  directoryEntriesRevision(): number {
    return this.directoryPublication.publish(this.directoryEntries());
  }
  async openDirectory(focusSearch: boolean = false): Promise<void> {
    const session = this.scene.book.remoteSession;
    if (session?.contentKind === 'manga' && session.identity.sourceId === this.scene.book.sourceId && session.identity.bookId === this.scene.book.bookId)
      this.scene.actions.onRemoteSessionReady(session, true);
    await this.scene.sheet().openPanel('directory', '', focusSearch);
  }
  async selectDirectoryTarget(index: number, proof?: ReaderDirectoryTargetProof, fromCatalog: boolean = false): Promise<void> {
    if (fromCatalog) {
      if (!this.persistentDirectory() || (this.scene.sheet().phase !== 'closed' && this.scene.sheet().phase !== 'open')) return;
    } else if (this.scene.sheet().phase !== 'open' || this.scene.window.panel !== 'directory') return;
    await this.scene.sheet().performPanelAction((): void => {
      if (!fromCatalog && !this.scene.sheet().readerPanelForeground()) return;
      this.scene.chapter.setChapterEnd(false);
      this.scene.actions.onSelectDirectoryTarget(index, proof);
    });
  }
  persistentDirectory(): boolean {
    return mangaUsesPersistentDirectory(this.scene.window.stageWidth, this.scene.window.stageHeight, ReaderWindowCoordinator.isTabletDevice());
  }
  directoryColumnWidth(): number { return mangaDirectoryColumnWidth(this.scene.window.stageWidth); }
  directoryEntries(): LocalReadingTocEntry[] {
    const session = this.scene.book.remoteSession;
    if (session === undefined) return this.scene.book.directoryProjection ?? [];
    if (session.contentKind !== 'manga' || session.identity.sourceId !== this.scene.book.sourceId ||
      session.identity.bookId !== this.scene.book.bookId || (session.requiresContextRefresh === true && session.acquisitionMode !== 'offline')) return [];
    const chapter = this.scene.book.controller?.chapter;
    if (session.acquisitionMode === 'offline' && chapter !== undefined &&
      (chapter.manifest.chapter.sourceId !== this.scene.book.sourceId || chapter.manifest.chapter.bookId !== this.scene.book.bookId ||
      !session.entries.some((entry: RemoteReadingTocEntry): boolean => entry.index === chapter.chapterIndex && entry.url === chapter.manifest.chapter.chapterId))) return [];
    const displayFactsCurrent = session.acquisitionMode !== 'offline' || chapter !== undefined &&
      session.sourceVersion !== undefined && session.sourceVersion === chapter.manifest.sourceRuleVersion;
    const projection: Map<number, LocalReadingTocEntry> = new Map();
    for (const row of this.scene.book.directoryProjection ?? []) projection.set(row.index, row);
    return session.entries.map((entry: RemoteReadingTocEntry): LocalReadingTocEntry => {
      const row = projection.get(entry.index);
      const proved = displayFactsCurrent && (session.acquisitionMode !== 'offline' || entry.proofState === 'verified');
      return { index: entry.index, title: entry.title, level: proved ? entry.level : undefined, navigable: entry.navigable,
        displayTitle: proved ? entry.displayTitle : undefined, isVip: proved ? entry.isVip : undefined,
        isPay: proved ? entry.isPay : undefined, contextTitle: proved ? entry.contextTitle : undefined,
        downloadState: row?.title === entry.title ? row.downloadState : 'unknown' };
    });
  }
  measureDirectorySheetHeader(height: number): void {
    if (this.scene.window.panel === 'directory' && Number.isFinite(height) && height > 0 && Math.abs(height - this.state.quickHeaderMeasured) > .1) {
      this.state.quickHeaderMeasured = height;
    }
  }
  directoryUtilityGeometry(): MangaDirectoryUtilityGeometry {
    return mangaDirectoryUtilityGeometry(this.directoryFontScale());
  }
  directoryUtilityHeight(): number {
    return Math.max(this.directoryUtilityGeometry().searchHeight + 12, this.state.directoryUtilityMeasured);
  }
  directoryPositionSummary(): string {
    const entries = this.directoryEntries();
    const currentIndex = this.directoryCurrentIndex();
    if (currentIndex < 0) return '';
    let readable = 0;
    let rank = -1;
    for (const entry of entries) {
      if (entry.navigable === false) continue;
      if (entry.index === currentIndex) rank = readable;
      readable += 1;
    }
    if (rank >= 0 && readable > 0) return `${rank + 1}/${readable}`;
    return this.directoryCurrentPagePosition();
  }
  directorySortIcon(): Resource {
    if (this.state.directoryAscending) return this.scene.sheet().sheetScheme() === 'night' ? $r('app.media.manga_directory_sort_ascending_theme_night') :
      $r('app.media.manga_directory_sort_ascending');
    return this.scene.sheet().sheetScheme() === 'night' ? $r('app.media.manga_directory_sort_descending_theme_night') :
      $r('app.media.manga_directory_sort_descending');
  }
  directoryCurrentIndex(): number {
    const live = this.scene.navigation().catalogChapterIndex(this.scene.book.controller);
    if (live !== undefined && Number.isSafeInteger(live) && live >= 0) return live;
    const confirmed = MangaBookPresentation.get(this.scene.book.sourceId, this.scene.book.bookId)?.chapterIndex;
    if (confirmed !== undefined && Number.isSafeInteger(confirmed) && confirmed >= 0) return confirmed;
    return this.directoryCurrentCatalogEntry(this.scene.book.directoryCurrentChapterIndex)?.index ?? -1;
  }
  private directoryCurrentCatalogEntry(index: number): LocalReadingTocEntry | undefined {
    if (!Number.isSafeInteger(index) || index < 0 || !this.scene.book.isReaderIdentityCurrent()) return undefined;
    const session = this.scene.book.remoteSession;
    if (session !== undefined) {
      if (session.contentKind !== 'manga' || session.identity.sourceId !== this.scene.book.sourceId ||
        session.identity.bookId !== this.scene.book.bookId || (session.requiresContextRefresh === true && session.acquisitionMode !== 'offline')) return undefined;
      return this.directoryEntries().find((entry: LocalReadingTocEntry): boolean => entry.index === index && entry.navigable !== false);
    }
    // The Shell binds this projection to the same source/book reader identity.
    // A missing canonical session does not certify any page count or position.
    return this.scene.book.directoryProjection?.find((entry: LocalReadingTocEntry): boolean => entry.index === index && entry.navigable !== false);
  }
  directoryCurrentTitle(): string {
    const session = this.scene.book.remoteSession;
    const index = this.directoryCurrentIndex();
    if (session?.contentKind === 'manga' && session.identity.sourceId === this.scene.book.sourceId &&
      session.identity.bookId === this.scene.book.bookId && (session.requiresContextRefresh !== true || session.acquisitionMode === 'offline')) {
      const entry = session.entries.find((entry: RemoteReadingTocEntry): boolean => entry.index === index);
      if (entry !== undefined) return mangaDirectoryDisplay(entry).title;
    }
    if (this.scene.book.controller?.chapter !== undefined || index < 0) return this.scene.chapter.title;
    const saved = MangaBookPresentation.get(this.scene.book.sourceId, this.scene.book.bookId);
    if (saved?.chapterIndex === index && saved.chapterTitle !== undefined) return saved.chapterTitle;
    const entry = this.directoryCurrentCatalogEntry(index);
    return entry === undefined ? this.scene.chapter.title : mangaDirectoryDisplay(entry).title;
  }
  directoryCurrentPagePosition(): string {
    if (this.scene.book.controller?.chapter !== undefined && (this.scene.book.controller?.totalPages ?? 0) > 0)
      return `${this.scene.position().pageOrdinal() + 1} / ${this.scene.book.controller?.totalPages ?? 0} 页`;
    const saved = MangaBookPresentation.get(this.scene.book.sourceId, this.scene.book.bookId);
    const index = this.directoryCurrentIndex();
    if (index < 0 || saved === undefined || saved.chapterIndex !== index || !Number.isSafeInteger(saved.pageOrdinal) ||
      saved.pageOrdinal < 0 || saved.totalPages === undefined || !Number.isSafeInteger(saved.totalPages) ||
      saved.totalPages <= saved.pageOrdinal) return '';
    return `${saved.pageOrdinal + 1} / ${saved.totalPages} 页`;
  }
  onDirectoryMetricsChanged(): void {
    this.state.quickHeaderMeasured = 0; this.state.quickFooterMeasured = 0;
    this.state.directoryUtilityMeasured = 0;
  }
  directoryOuterIdentity(): string {
    return JSON.stringify([this.scene.book.sourceId, this.scene.book.bookId, this.state.directoryOpenRevision]);
  }
  directorySheetInputCurrent(identity: string): boolean {
    return this.scene.window.panel === 'directory' && this.scene.sheet().phase === 'open' && identity === this.directoryOuterIdentity() &&
      this.scene.sheet().readerPanelForeground();
  }
  directoryContentInputCurrent(catalog: boolean, identity: string): boolean {
    return catalog ? this.scene.sheet().readerPanelForeground() && (this.scene.sheet().phase === 'closed' || this.scene.sheet().phase === 'open') :
      this.directorySheetInputCurrent(identity);
  }
  locateCurrentChapter(identity: string): void {
    if (!this.directorySheetInputCurrent(identity) || this.directoryCurrentIndex() < 0) return;
    if (this.state.directoryQuery.length > 0) this.state.directoryQuery = '';
    this.state.directoryRevision += 1;
  }
  scrollDirectoryEdge(edge: Edge, identity: string): void {
    if (!this.directorySheetInputCurrent(identity)) return;
    try {
      this.directoryListScroller.scrollEdge(edge);
    } catch (_error) {
      return;
    }
  }
  beginSheetOpening(): void {
    this.state.directoryQuery = ''; this.state.directoryScrolled = false; this.state.directoryOpenRevision += 1; this.resetDirectoryOuterLayout();
  }

  settleSheetOpening(): void {}

  resetDirectoryOuterLayout(): void {
    this.state.quickFooterMeasured = 0;
  }
  directoryFontScale(): number {
    const revision = this.scene.window.windowMetricsRevision;
    return mangaDirectoryScale(revision < 0 ? 1 : ReaderWindowCoordinator.metrics().systemFontScale);
  }
  directoryInitialWidth(catalog: boolean): number {
    if (catalog) return Math.max(0, this.directoryColumnWidth() - this.scene.window.windowInteractiveInsets(this.scene.window.windowMetricsRevision).left);
    const insets = this.scene.sheet().panelInsets(this.scene.window.windowMetricsRevision);
    const horizontal = this.scene.sheet().widePanel() ? this.scene.sheet().panelContentInset() - 8 : visual.quickPaddingX;
    return Math.max(0, (this.scene.sheet().widePanel() ? Number(this.scene.sheet().panelWidth()) : this.scene.position().viewportWidth) - insets.left - insets.right - horizontal * 2);
  }
  directoryHeaderChrome(): number {
    if (this.scene.sheet().widePanel()) return (this.state.quickHeaderMeasured > 0 ? this.state.quickHeaderMeasured :
      Math.max(44 + visual.wideHeaderPaddingY * 2 + 1, visual.wideHeaderMinHeight, visual.wideHeaderLineHeight * this.directoryFontScale() + visual.wideHeaderPaddingY * 2)) + visual.wideHeaderBottom;
    return Math.max(visual.closeTop + 44 + 8, visual.handleZone + (this.state.quickHeaderMeasured > 0 ? this.state.quickHeaderMeasured : visual.quickHeaderLineHeight * this.directoryFontScale() + visual.quickHeaderPaddingBottom));
  }
  private directoryQuickRemainingHeight(): number {
    const bottomReserve = this.scene.sheet().widePanel() ? 22 : 0;
    const chrome = this.directoryHeaderChrome() + bottomReserve;
    return this.scene.sheet().panelContentHeight() - chrome - this.directoryUtilityHeight();
  }
  directoryQuickHeight(): number {
    return Math.min(visual.quickMaxListHeight + 60, Math.max(mangaDirectoryQuickMinimumListHeight(this.directoryFontScale()), this.directoryQuickRemainingHeight()));
  }
  directoryCurrentOpenInset(catalog: boolean): number {
    if (!catalog && this.scene.sheet().widePanel()) return 7;
    if (catalog) return 50;
    return this.directoryQuickHeight() < mangaDirectoryQuickMinimumListHeight(this.directoryFontScale()) + 50 ? 0 : 50;
  }
}

interface MangaTabletDirectoryInput {
  readonly host: MangaDirectoryDrawer;
}

@Builder
export function MangaTabletDirectory($$: MangaTabletDirectoryInput) {
    Column() {
      if ($$.host.scene.sheet().panelFontsReady) {
        Column({ space: visual.sidebarHeaderGap }) {
          Text($$.host.scene.book.bookTitle).fontFamily(READER_FONT_NOTO_SANS_SC_UI_BOLD).fontWeight(700)
            .fontSize($$.host.scene.window.stageWidth <= 700 ? visual.sidebarNarrowTitleFontSize : visual.sidebarTitleFontSize)
            .lineHeight(`${visual.sidebarTitleLineHeight}fp`).halfLeading(true)
            .minFontScale(Math.min(1, $$.host.directoryFontScale())).maxFontScale(Math.max(1, $$.host.directoryFontScale())).fontColor($$.host.scene.sheet().inkColor());
          Text('章节目录').fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR).fontWeight(400)
            .fontSize(visual.sidebarCaptionFontSize).lineHeight(`${visual.sidebarCaptionLineHeight}fp`).halfLeading(true)
            .minFontScale(Math.min(1, $$.host.directoryFontScale())).maxFontScale(Math.max(1, $$.host.directoryFontScale())).fontColor($$.host.scene.sheet().mutedColor());
        }.width('100%').constraintSize({ minHeight: visual.sidebarHeaderMinHeight }).alignItems(HorizontalAlign.Start)
          .padding({ top: visual.sidebarPaddingTop, left: $$.host.scene.window.stageWidth <= 700 ? visual.sidebarNarrowPaddingX : visual.sidebarPaddingX,
            right: $$.host.scene.window.stageWidth <= 700 ? visual.sidebarNarrowPaddingX : visual.sidebarPaddingX, bottom: visual.sidebarPaddingBottom })
          .border({ width: { bottom: 1 }, color: $$.host.scene.sheet().lineColor() });
        MangaDirectoryBody($$.host, true, $$.host.directoryOuterIdentity());
      } else {
        Column() {
          ReaderPageState({ loading: $$.host.scene.sheet().panelFontsLoading,
            loadingActive: $$.host.scene.sheet().readerPanelForeground() && !$$.host.scene.window.reduceMotion,
            title: $$.host.scene.sheet().panelFontsFailed ? '目录暂时无法显示' : '',
            message: $$.host.scene.sheet().panelFontsLoading ? '正在准备目录…' :
              ($$.host.scene.sheet().panelFontsFailed ? '目录字体暂时无法载入，请重试' : '目录尚未就绪，请重试'),
            actionLabel: $$.host.scene.sheet().panelFontsLoading ? '' : '重试', actionGeneration: $$.host.scene.sheet().panelFontGeneration,
            actionEnabled: !$$.host.scene.sheet().panelFontsLoading,
            inkColor: $$.host.scene.sheet().inkColor(), mutedColor: $$.host.scene.sheet().mutedColor(),
            onAction: (generation: number): void => $$.host.scene.sheet().retryPanelFonts(generation) });
        }.width('100%').height('100%').justifyContent(FlexAlign.Center);
      }
    }.width($$.host.directoryColumnWidth()).height('100%')
      .padding({ left: $$.host.scene.window.windowInteractiveInsets($$.host.scene.window.windowMetricsRevision).left,
        top: $$.host.scene.window.windowInteractiveInsets($$.host.scene.window.windowMetricsRevision).top,
        bottom: $$.host.scene.window.windowInteractiveInsets($$.host.scene.window.windowMetricsRevision).bottom })
      .attributeModifier(new ReaderPanelFrame('manga-directory-rail', $$.host.scene.sheet().chromeScheme()))
      .onAppear((): void => { void $$.host.scene.sheet().preparePanelFonts(); });
  }

@Builder
export function MangaDirectorySheet(host: MangaDirectoryDrawer, directoryIdentity: string, opening: number) {
    Column() {
      Stack({ alignContent: Alignment.TopEnd }) {
        Column() {
          if (host.scene.sheet().widePanel()) { MangaDirectorySideHeader(host, opening); }
          else { MangaDirectoryBottomHeader(host, opening); }
          MangaDirectoryUtility(host, directoryIdentity);
          MangaDirectoryPanel(host, directoryIdentity);
        }.width('100%').height(host.scene.sheet().widePanel() ? host.scene.sheet().panelContentHeight() : undefined)
          .constraintSize({ minHeight: host.scene.sheet().widePanel() ? 0 : Math.min(260, host.scene.sheet().panelContentHeight()),
            maxHeight: host.scene.sheet().panelContentHeight() });
        if (!host.scene.sheet().widePanel()) {
          Button({ type: ButtonType.Normal, stateEffect: false }) {
            Image(host.scene.sheet().sheetScheme() === 'night' ? $r('app.media.manga_sheet_close_theme_night') : $r('app.media.manga_sheet_close'))
              .width(visual.closeIcon).height(visual.closeIcon);
          }.id(host.scene.sheet().panelCloseFocusId(opening)).width(44).height(44).padding(0)
            .backgroundColor(Color.Transparent).borderRadius(12)
            .attributeModifier(new MangaDirectoryPressFeedback(true, true, host.scene.sheet().sheetScheme(), 'nativeButton'))
            .margin({ top: visual.closeTop, right: visual.closeRight })
            .onClick((): void => {
              if (host.scene.sheet().panelInputCurrent(opening) && host.directorySheetInputCurrent(directoryIdentity)) void host.scene.sheet().closePanel();
            }).accessibilityText('关闭面板');
        }
      }.width(host.scene.sheet().panelWidth()).padding({
        left: host.scene.sheet().panelInsets(host.scene.window.windowMetricsRevision).left,
        right: host.scene.sheet().panelInsets(host.scene.window.windowMetricsRevision).right,
        top: host.scene.sheet().widePanel() ? host.scene.sheet().panelInsets(host.scene.window.windowMetricsRevision).top : 0,
        bottom: host.scene.sheet().panelInsets(host.scene.window.windowMetricsRevision).bottom,
      }).attributeModifier(new ReaderPanelFrame('manga-directory-sheet', host.scene.sheet().sheetScheme(), host.scene.sheet().widePanel(), undefined,
        host.scene.sheet().surfaceMaterial('modalSheet')));
    }.width(host.scene.sheet().panelWidth()).height(host.scene.sheet().widePanel() ? host.scene.sheet().panelHeight() : undefined)
      .borderRadius(readerPanelOuterRadius('manga-directory-sheet', host.scene.sheet().widePanel()))
      .shadow(readerPanelOuterShadow('manga-directory-sheet', host.scene.sheet().sheetScheme(),
        host.scene.sheet().surfaceMaterial('modalSheet'), host.scene.sheet().widePanel()))
      .clip(false)
      .translate({ x: host.scene.sheet().widePanel() ? host.scene.sheet().panelOffset : 0, y: host.scene.sheet().widePanel() ? 0 : host.scene.sheet().panelOffset })
      .opacity(host.scene.sheet().panelOpacity)
      // Keep hit-testing enabled on sheet children across wide and narrow viewports.
      .hitTestBehavior(HitTestMode.Default);
  }

@Builder
function MangaDirectorySideHeader(host: MangaDirectoryDrawer, opening: number) {
    Column() {
      Row({ space: 12 }) {
        Text(host.scene.sheet().panelTitle()).fontSize(visual.wideHeaderFontSize)
          .fontFamily(READER_FONT_NOTO_SANS_SC_UI_BOLD).fontWeight(visual.wideHeaderFontWeight)
          .fontColor(host.scene.sheet().inkColor(host.scene.sheet().sheetScheme())).lineHeight(`${visual.wideHeaderLineHeight}fp`).halfLeading(true)
          .minFontScale(Math.min(1, host.directoryFontScale())).maxFontScale(Math.max(1, host.directoryFontScale())).layoutWeight(1);
        Button({ type: ButtonType.Normal, stateEffect: false }) {
          Image(host.scene.sheet().sheetScheme() === 'night' ? $r('app.media.manga_sheet_close_theme_night') : $r('app.media.manga_sheet_close'))
            .width(18).height(18);
        }.id(host.scene.sheet().panelCloseFocusId(opening)).width(44).height(44).padding(0)
          .attributeModifier(new ReaderPressFeedback(Color.Transparent, host.scene.sheet().sheetScheme(), 12, 12, host.scene.sheet().panelInputCurrent(opening)))
          .onClick((): void => { if (host.scene.sheet().panelInputCurrent(opening)) void host.scene.sheet().closePanel(); }).accessibilityText('关闭宽屏面板');
      }.width('100%').constraintSize({ minHeight: Math.max(visual.wideHeaderMinHeight, 44 + visual.wideHeaderPaddingY * 2 + 1) })
        .padding({ top: visual.wideHeaderPaddingY, bottom: visual.wideHeaderPaddingY })
        .onAreaChange((_old: Area, area: Area): void => host.measureDirectorySheetHeader(Number(area.height)))
        .border({ width: { bottom: 1 }, color: host.scene.sheet().lineColor(host.scene.sheet().sheetScheme()) });
    }.width('100%').padding({ left: host.scene.sheet().panelContentInset(), right: host.scene.sheet().panelContentInset() })
      .margin({ bottom: visual.wideHeaderBottom });
  }

@Builder
function MangaDirectoryBottomHeader(host: MangaDirectoryDrawer, opening: number) {
    Row() {
      Column().width(visual.handleWidth).height(visual.handleHeight).borderRadius(3)
        .backgroundColor(mangaDirectoryColor('handle', host.scene.sheet().sheetScheme()));
    }.width('100%').height(visual.handleZone).justifyContent(FlexAlign.Center)
      .gesture(PanGesture({ fingers: 1, direction: PanDirection.Vertical, distance: 1 })
        .onActionStart((): void => { if (host.scene.sheet().panelInputCurrent(opening)) host.scene.sheet().beginPanelDrag(); })
        .onActionUpdate((event: GestureEvent): void => { if (host.scene.sheet().panelInputCurrent(opening)) host.scene.sheet().updatePanelDrag(event.offsetY); })
        .onActionEnd((event: GestureEvent): void => { if (host.scene.sheet().panelInputCurrent(opening)) host.scene.sheet().finishPanelDrag(event.offsetY, event.velocityY); })
        .onActionCancel((): void => { if (host.scene.sheet().panelInputCurrent(opening)) host.scene.sheet().finishPanelDrag(0, 0); }));
    Text(host.scene.sheet().panelTitle()).fontSize(visual.quickHeaderFontSize)
      .fontFamily(READER_FONT_NOTO_SANS_SC_UI_BOLD).fontWeight(700).fontColor(host.scene.sheet().inkColor(host.scene.sheet().sheetScheme()))
      .width('100%').padding({ left: visual.quickPaddingX, right: Math.max(visual.quickHeaderPaddingRight, 44 + visual.closeRight + 8), bottom: visual.quickHeaderPaddingBottom })
      .lineHeight(`${visual.quickHeaderLineHeight}fp`).halfLeading(true)
      .minFontScale(Math.min(1, host.directoryFontScale())).maxFontScale(Math.max(1, host.directoryFontScale()))
      .onAreaChange((_old: Area, area: Area): void => {
        if (opening === host.scene.sheet().actionPanelPresentationGeneration) host.measureDirectorySheetHeader(Number(area.height));
      });
  }

@Builder
function MangaDirectoryPanel(host: MangaDirectoryDrawer, directoryIdentity: string) {
    Stack({ alignContent: Alignment.Bottom }) {
      Column() {
        MangaDirectoryBody(host, false, directoryIdentity);
      }.width('100%').height(host.scene.sheet().widePanel() ? '100%' : undefined)
        .padding({ left: host.scene.sheet().widePanel() ? host.scene.sheet().panelContentInset() - 8 : visual.quickPaddingX,
          right: host.scene.sheet().widePanel() ? host.scene.sheet().panelContentInset() - 8 : visual.quickPaddingX });
      MangaDirectoryFooterContent({ host: host, directoryIdentity: directoryIdentity });
    }.layoutWeight(host.scene.sheet().widePanel() ? 1 : 0).width('100%');
  }

@Builder
function MangaDirectoryUtility(host: MangaDirectoryDrawer, identity: string) {
    Row({ space: 8 }) {
      Row() {
        ReaderSearchField({ variant: 'readerDirectory', mode: 'live', colorScheme: host.scene.sheet().sheetScheme(), text: host.state.directoryQuery,
          naturalFieldHeightVp: host.directoryUtilityGeometry().searchHeight,
          placeholder: host.directoryFontScale() >= 1.75 ? '话名或序号' : '搜索话名或序号…',
          accessibilityLabel: '搜索话名或序号', editingFocusId: `reader-manga-directory-query:${identity}`,
          editingCurrent: (): boolean => host.directorySheetInputCurrent(identity),
          onTextChange: (value: string): void => {
            if (host.directorySheetInputCurrent(identity)) host.state.directoryQuery = value;
          } });
      }.layoutWeight(1).constraintSize({ minWidth: 0 });
      Button({ type: ButtonType.Normal, stateEffect: false }) {
        Row({ space: 5 }) {
          Image(host.directorySortIcon()).width(14).height(14).accessibilityLevel('no');
          Text(host.state.directoryAscending ? '正序' : '倒序')
            .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM).fontWeight(FontWeight.Medium).fontSize(12)
            .lineHeight('16fp').halfLeading(true).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
            .minFontScale(Math.min(1, host.directoryFontScale())).maxFontScale(Math.max(1, host.directoryFontScale()))
            .fontColor(host.state.directoryAscending ? host.scene.sheet().inkColor(host.scene.sheet().sheetScheme()) :
              readerAppColor('TOK_PRIMARY_DARK', host.scene.sheet().sheetScheme()));
        }.accessibilityLevel('no-hide-descendants');
      }.height(host.directoryUtilityGeometry().searchHeight).padding({ left: 12, right: 12 }).flexShrink(0)
        .border({ width: 1, color: host.state.directoryAscending ?
          host.scene.sheet().lineColor(host.scene.sheet().sheetScheme()) :
          readerAppColor('TOK_PRIMARY_BORDER', host.scene.sheet().sheetScheme()) })
        .responseRegion(readerActionTouchRegion('100%', host.directoryUtilityGeometry().searchHeight))
        .attributeModifier(new ReaderActionAccessibility(host.state.directoryAscending ? '正序，切换倒序' : '倒序，切换正序',
          true, !host.state.directoryAscending, true,
          new ReaderPressFeedback(host.state.directoryAscending ?
            readerAppColor('TOK_CARD_BG', host.scene.sheet().sheetScheme()) :
            readerAppColor('TOK_PRIMARY_SOFT', host.scene.sheet().sheetScheme()),
            host.scene.sheet().sheetScheme(), 999, 999, true),
          'nativeButton'))
        .onClick((): void => {
          if (host.directorySheetInputCurrent(identity)) host.state.directoryAscending = !host.state.directoryAscending;
        });
    }.width('100%').alignItems(VerticalAlign.Center)
      .padding({ left: host.scene.sheet().panelContentInset(), right: host.scene.sheet().panelContentInset(), bottom: 10 })
      .border({ width: { bottom: 1 }, color: { bottom: host.scene.sheet().lineColor(host.scene.sheet().sheetScheme()) } })
      .shadow(host.state.directoryScrolled ?
        readerSurfaceElevation('floating', host.scene.sheet().sheetScheme()) :
        READER_NO_SHADOW)
      .onAreaChange((_old: Area, area: Area): void => {
        const height = Number(area.height);
        if (identity === host.directoryOuterIdentity() && Number.isFinite(height) && height > 0 &&
          Math.abs(height - host.state.directoryUtilityMeasured) > .1) host.state.directoryUtilityMeasured = height;
      });
  }

interface MangaDirectoryFooterContentInput {
  readonly host: MangaDirectoryDrawer;
  readonly directoryIdentity: string;
}

@Builder
function MangaDirectoryFooterContent($$: MangaDirectoryFooterContentInput) {
    Row() {
    MangaDirectoryCurrentFooter({ title: $$.host.directoryCurrentTitle(),
      pagePosition: $$.host.directoryCurrentPagePosition(),
      positionSummary: $$.host.directoryPositionSummary(),
      scheme: $$.host.scene.sheet().sheetScheme(),
      availableWidth: $$.host.directoryInitialWidth(false),
      widePanel: $$.host.scene.sheet().widePanel(),
      locateEnabled: $$.host.directoryCurrentIndex() >= 0,
      edgeEnabled: $$.host.directoryEntries().length > 0,
      onLocateCurrent: (): void => $$.host.locateCurrentChapter($$.directoryIdentity),
      onTop: (): void => $$.host.scrollDirectoryEdge(Edge.Top, $$.directoryIdentity),
      onBottom: (): void => $$.host.scrollDirectoryEdge(Edge.Bottom, $$.directoryIdentity),
      onHeightChanged: (height: number): void => { if (Math.abs(height - $$.host.state.quickFooterMeasured) > .1) $$.host.state.quickFooterMeasured = height; },
    }).width('100%');
    }.width('100%').hitTestBehavior(HitTestMode.Transparent);
  }

@Builder
function MangaDirectoryBody(host: MangaDirectoryDrawer, catalog: boolean, directoryIdentity: string) {
    ReaderDirectoryNavigationSurface({
      inputCurrent: (): boolean => host.directoryContentInputCurrent(catalog, directoryIdentity),
      sourceId: host.scene.book.sourceId, bookId: host.scene.book.bookId, query: catalog ? '' : host.state.directoryQuery, ascending: host.state.directoryAscending,
      currentChapterIndex: host.directoryCurrentIndex(),
      openRevision: catalog ? host.scene.position().manifestRevision : `${host.scene.position().manifestRevision}:${host.state.directoryOpenRevision}`,
      locateCurrentRevision: host.state.directoryRevision, mangaDisplay: true,
      mangaInitialViewportWidth: host.directoryInitialWidth(catalog),
      mangaScheme: catalog ? host.scene.sheet().chromeScheme() : host.scene.sheet().sheetScheme(), rowHeight: 58, listPaddingX: 0, listPaddingY: 0,
      listPaddingBottom: catalog ? 18 : 66,
      scroller: catalog ? undefined : host.directoryListScroller,
      chapterEntries: host.directoryEntries(),
      directoryPublication: host.directoryPublication,
      directoryEntriesRevision: host.directoryEntriesRevision(),
      mangaRowMinHeight: 58,
      mangaCurrentOpenInset: host.directoryCurrentOpenInset(catalog),
      mangaCatalogDisplay: catalog, mangaCatalogNarrow: catalog ? host.scene.window.stageWidth <= 700 :
        host.scene.sheet().widePanel() ? Number(host.scene.sheet().panelWidth()) <= 340 : (host.scene.window.stageWidth > 0 ? host.scene.window.stageWidth : host.scene.position().viewportWidth) <= visual.narrowWidth,
      mangaQuickDisplay: !catalog,
      interactionEnabled: catalog ? host.scene.sheet().phase === 'closed' || host.scene.sheet().phase === 'open' : host.directorySheetInputCurrent(directoryIdentity),
      chapterStartBookmarkCreationEnabled: false, bookmarkActionsEnabled: false, chapterDownloadEnabled: host.scene.book.downloadEnabled,
      chapterDownloadActionsEnabled: host.scene.book.downloadEnabled,
      onDownloadChapter: (index: number): void => {
        if (catalog || host.directorySheetInputCurrent(directoryIdentity)) void host.scene.sheet().openDownloadActions(index);
      },
      onClearSearch: (): void => { if (catalog || host.directorySheetInputCurrent(directoryIdentity)) host.state.directoryQuery = ''; },
      onScrollOffset: (offset: number): void => {
        if (catalog) return;
        const scrolled = Number.isFinite(offset) && offset > 4;
        if (scrolled !== host.state.directoryScrolled) host.state.directoryScrolled = scrolled;
      },
      fallbackBuilder: (): void => { host.scene.slots.directoryFallback(catalog, directoryIdentity); },
      onSelectTarget: (chapterIndex: number, _offset: number, _scope?: RemoteReadingPositionScope, proof?: ReaderDirectoryTargetProof): void => {
        if (catalog || host.directorySheetInputCurrent(directoryIdentity)) void host.selectDirectoryTarget(chapterIndex, proof, catalog);
      },
    }).width('100%').height(catalog || host.scene.sheet().widePanel() ? undefined : host.directoryQuickHeight())
      .layoutWeight(catalog || host.scene.sheet().widePanel() ? 1 : 0);
  }

@Builder
export function MangaDirectoryFallback(host: MangaDirectoryDrawer, catalog: boolean, directoryIdentity: string) {
    MangaReadingDirectoryFallback({
      inputCurrent: (): boolean => host.directoryContentInputCurrent(catalog, directoryIdentity),
      sourceId: host.scene.book.sourceId, bookId: host.scene.book.bookId, entries: host.directoryEntries(),
      query: catalog ? '' : host.state.directoryQuery, ascending: host.state.directoryAscending,
      currentChapterIndex: host.directoryCurrentIndex(),
      locateCurrentRevision: host.state.directoryRevision,
      mangaScheme: catalog ? host.scene.sheet().chromeScheme() : host.scene.sheet().sheetScheme(),
      rowHeight: 58, initialViewportWidth: host.directoryInitialWidth(catalog), mangaCatalogDisplay: catalog, mangaCatalogNarrow: catalog ? host.scene.window.stageWidth <= 700 :
        host.scene.sheet().widePanel() ? Number(host.scene.sheet().panelWidth()) <= 340 : (host.scene.window.stageWidth > 0 ? host.scene.window.stageWidth : host.scene.position().viewportWidth) <= visual.narrowWidth,
      currentOpenInset: host.directoryCurrentOpenInset(catalog),
      scroller: catalog ? undefined : host.directoryListScroller,
      chapterDownloadEnabled: host.scene.book.downloadEnabled,
      onDownloadChapter: (index: number): void => {
        if (catalog || host.directorySheetInputCurrent(directoryIdentity)) void host.scene.sheet().openDownloadActions(index);
      },
      onSelectChapter: (index: number): void => {
        if (catalog || host.directorySheetInputCurrent(directoryIdentity)) void host.selectDirectoryTarget(index, undefined, catalog);
      },
      onClearSearch: (): void => { if (catalog || host.directorySheetInputCurrent(directoryIdentity)) host.state.directoryQuery = ''; },
    }).hitTestBehavior((catalog ? host.scene.sheet().phase === 'closed' || host.scene.sheet().phase === 'open' : host.directorySheetInputCurrent(directoryIdentity)) ?
      HitTestMode.Default : HitTestMode.None);
  }
