import type { ChapterPayDecision } from '../../../common/reading/ChapterPayActionPolicy';
import type { ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import { isReaderNativeChromeStyle, type ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import { readerMorePresentation, type ReaderUiSymbolKind } from '../../../ui/foundation/ReaderUiSymbolCatalog';
import type { ReaderExitRequest } from '../../reading/presentation/ReadingEntryPresentation';
import { ReaderDirectoryNavigationSurface } from '../../reading/ui/ReaderDirectoryNavigationSurface';
import { EMPTY_READING_DIRECTORY_RECOVERY, type ReadingDirectoryRecovery } from '../../reading/presentation/ReadingDirectoryRecovery';
import { ReaderWindowCoordinator, ReaderWindowChromeStyle, ReaderWindowPolicy } from '../../../app/ReaderWindowCoordinator';
import { ReaderThemeHost } from '../../../app/ReaderThemeHost';
import type { ReaderSettingsGateway } from '../../reading/application/ReaderSettingsGateway';
import { ReadingSessionGateway } from '../../reading/application/ReadingSessionGateway';
import type { RemoteReadingBookSeed, RemoteReadingSession } from '../../../common/reading/ReadingFlowTypes';
import type { ReadingGatewayRuntime } from '../../reading/application/ReadingGatewayRuntime';
import { MangaBookPresentation } from '../../../common/MangaBookPresentation';
import type { MangaDownloadAction, MangaDownloadActionId } from '../../../common/MangaDownloadContracts';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import { sourceSwitchTriggerFocusId } from '../../../common/SourceSwitchSurfaceLifecycle';
import { ReaderReadingTopBar } from '../../../ui/chrome/ReaderReadingTopBar';
import { ReaderSearchField } from '../../../ui/controls/ReaderSearchField';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { readerMoreSymbol, readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { READER_FONT_NOTO_SANS_SC_UI_BOLD, READER_FONT_NOTO_SANS_SC_UI_MEDIUM } from '../../../ui/foundation/ReaderFontFamilies';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerPressAnimation, readerPressOpacity, readerPressScale, readerPressTarget, ReaderPressTarget }
  from '../../../ui/foundation/ReaderPressMotion';
import { readerUnionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { readerMotionAnimateParam, readerMotionReducedFadeParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { TYPE_READER_CONTROL_SOURCE_ACTION } from '../../../ui/foundation/ReaderTypography';
import { readerInteractiveSafeInsets, type ReaderInsetsVp } from '../../../ui/foundation/ReaderWindowMetrics';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { ReaderBottomSheet } from '../../../ui/surfaces/ReaderBottomSheet';
import { ReaderBoundedSurfaceHeader } from '../../../ui/surfaces/ReaderBoundedSurfaceHeader';
import { defaultNavigationPreferences, ReaderModalScrimModifier } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { readerFloatingHudShadow, readerSurfaceElevation, resolveSheetSpec } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { MangaSessionController, MangaSessionGateway, mangaUserError, type MangaMaterializationToken, type MangaPageGeometry, type MangaTileRequest } from '../application/MangaSession';
import type { RemoteReadingPositionScope } from '../../../common/reading/RemoteReadingPositionMigration';
import { publishMangaPresentationRevision } from '../presentation/MangaSourceSwitchPresentation';
import { ReaderMangaDownloadPopup } from './ReaderMangaDownloadPopup';

interface MangaButtonMotion {
  pressed: boolean;
  reduceMotion: boolean;
  opacity: number;
  observe: (event: TouchEvent) => void;
  release: () => void;
}

@Extend(Button)
function mangaPress(motion: MangaButtonMotion) {
  .scale(readerPressScale(motion.pressed, motion.reduceMotion))
  .opacity(readerPressOpacity(motion.pressed, motion.reduceMotion, motion.opacity))
  .animation(readerPressAnimation(motion.reduceMotion))
  .onTouch(motion.observe)
  .onDisAppear(motion.release)
}

interface MangaPaint { manifest: string; page: number; region: number; uri: string; }
interface MangaMoreMenuRowInput { symbol: ReaderUiSymbolKind; label: string; enabled: boolean; action: () => void; }
interface MangaDockFooterButtonInput { symbol: ReaderUiSymbolKind; label: string; action: () => void; }
interface MangaViewportOffset { page: number; x: number; y: number; }
interface MangaAdjacentPaint { previous: MangaSessionController; position: MangaViewportOffset;
  candidate: MangaSessionController; gateway: MangaSessionGateway; token: MangaMaterializationToken; timer: number; closing: boolean;
  tokenSettled?: boolean; candidateClosed?: boolean; }

@Component
struct MangaTileItem {
  @Prop page: number = 0;
  @Prop region: number = 0;
  @Prop epoch: number = 0;
  @Prop geometryWidth: number = 1;
  @Prop geometryHeight: number = 1;
  @Prop geometryTileHeight: number = 1;
  @Link revision: number;
  @Link zoom: number;
  @Link fit: boolean;
  @Link viewportWidth: number;
  @Link viewportHeight: number;
  @Link failedRegion: number;
  readTileUri: (page: number, region: number, revision: number) => string = (): string => '';
  readTileError: (page: number, region: number, revision: number) => string = (): string => '';
  requiresLogin: (code: string) => boolean = (): boolean => false;
  onTilePaint: (page: number, region: number, uri: string, epoch: number) => void = (): void => {};
  onTileImageError: (page: number, region: number, uri: string, epoch: number) => void = (): void => {};
  onRetryTile: (page: number, region: number, code: string) => void = (): void => {};

  private computedHeight(): number {
    const widthScale = this.viewportWidth / Math.max(1, this.geometryWidth);
    const scale = this.fit ? Math.min(widthScale, this.viewportHeight / Math.max(1, this.geometryHeight)) : widthScale;
    return Math.max(1, Math.min(this.geometryTileHeight, this.geometryHeight - this.region * this.geometryTileHeight) * scale * this.zoom);
  }

  build() {
    Stack() {
      if (this.readTileUri(this.page, this.region, this.revision).length > 0 && this.failedRegion !== this.region) {
        Image(this.readTileUri(this.page, this.region, this.revision)).width('100%').height(this.computedHeight()).objectFit(ImageFit.Contain)
          .onComplete((): void => this.onTilePaint(this.page, this.region, this.readTileUri(this.page, this.region, this.revision), this.epoch))
          .onError((): void => this.onTileImageError(this.page, this.region, this.readTileUri(this.page, this.region, this.revision), this.epoch));
      } else {
        ReaderPageState({
          loading: this.readTileError(this.page, this.region, this.revision).length === 0,
          message: this.readTileError(this.page, this.region, this.revision).length === 0 ? '正在加载图片' :
            mangaUserError(this.readTileError(this.page, this.region, this.revision)),
          actionLabel: this.requiresLogin(this.readTileError(this.page, this.region, this.revision)) ? '登录书源' : '重试',
          actionEnabled: this.readTileError(this.page, this.region, this.revision).length > 0,
          onAction: (): void => this.onRetryTile(this.page, this.region, this.readTileError(this.page, this.region, this.revision)),
        });
      }
    }.width('100%').height(this.computedHeight());
  }
}

@Component
export struct MangaReadingSurface {
  settingsGateway: ReaderSettingsGateway | undefined = undefined;
  runtime: ReadingGatewayRuntime | undefined = undefined;
  sourceId: string = '';
  bookId: string = '';
  chapterIndex: number | undefined = undefined;
  expectedOfflineChapterId: string | undefined = undefined;
  startAtChapterFirst: boolean = false;
  directoryTargetProof: ReaderDirectoryTargetProof | undefined = undefined;
  @Prop remoteSession: RemoteReadingSession | undefined = undefined;
  remoteBookSeed: RemoteReadingBookSeed | undefined = undefined;
  onRemoteSessionReady: (session: RemoteReadingSession, refreshDirectoryDisplay?: boolean) => void = (): void => {};
  onChapterCommitted: (index: number, title: string) => void = (): void => {};
  onAdjacentChapterCommitted: (index: number, title: string) => void = (): void => {};
  offline: boolean = false;
  confirmChapterPay: ChapterPayDecision = async (): Promise<boolean> => false;
  onSaveFailure: (message: string) => void = (_message: string): void => {};
  onBack: () => void = (): void => {};
  @Prop bookTitle: string = '';
  @Prop sourceName: string = '';
  @Prop inBookshelf: boolean = true;
  @Prop reduceMotion: boolean = false;
  @Prop directoryRecovery: ReadingDirectoryRecovery = EMPTY_READING_DIRECTORY_RECOVERY;
  onReconcileOffline: (generation: number, presentationId: string) => void = (): void => {};
  onContinueOffline: (generation: number, presentationId: string) => void = (): void => {};
  @Prop @Watch('syncWindow') windowChromeActive: boolean = false;
  @Prop @Watch('syncWindow') windowChromeOverlayActive: boolean = false;
  @Prop @Watch('syncWindow') interactionBlocked: boolean = false;
  isReaderIdentityCurrent: () => boolean = (): boolean => true;
  inputCurrent: (() => boolean) | undefined = undefined;
  retainPreparationOnDisappear: () => boolean = (): boolean => false;
  onDetail: () => void = (): void => {};
  onToggleShelf: () => void = (): void => {};
  @Prop downloadEnabled: boolean = false;
  @Prop directoryProjection: LocalReadingTocEntry[] = [];
  @Prop directoryCurrentChapterIndex: number = -1;
  onLoadDownloadActions: (chapterIndex?: number) => Promise<MangaDownloadAction[]> = async (): Promise<MangaDownloadAction[]> => [];
  onDownloadAction: (action: MangaDownloadActionId, chapterIndex?: number) => Promise<void> = async (): Promise<void> => {};
  onSelectDirectoryTarget: (chapterIndex: number, proof?: ReaderDirectoryTargetProof) => void = (_index: number, _proof?: ReaderDirectoryTargetProof): void => {};
  onSwitchSource: (focusId?: string) => void = (): void => {};
  onLoginSource: () => Promise<void> = async (): Promise<void> => {};
  onExitRequestHandler: (requestExit: ReaderExitRequest) => (() => void) | undefined = () => undefined;
  onExitCancelled: () => void = (): void => {};
  onChapter: (direction: number) => void = (_direction: number): void => {};
  @StorageProp('readerAppScheme') @Watch('syncWindow') private scheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences') private navigationAppearance: ReaderNavigationPreferences =
    defaultNavigationPreferences();
  @StorageProp('readerWindowMetricsRevision') @Watch('syncWindow') private metrics: number = 0;
  @StorageProp('readerAppForeground') @Watch('syncWindow') private foreground: boolean = true;
  @State private revision: number = 0;
  @State private opening: boolean = true;
  @State private busy: boolean = false;
  @State private error: string = '';
  @State private activePress: ReaderPressTarget | undefined = undefined;
  @State private controls: boolean = false;
  @State private more: boolean = false;
  @State private modeSheet: boolean = false;
  @State private settingsSheet: boolean = false;
  @State private chapterTitle: string = '';
  @State private horizontal: boolean = false;
  @State private fit: boolean = false;
  @State private fitMode: 'source' | 'width' | 'contain' = 'source';
  @State private showPageNumbers: boolean = true;
  @State private refreshingChapter: boolean = false;
  @State private boundaryPullRatio: number = 0;
  @State private boundaryPullDir: number = 0;
  @State private viewportWidth: number = 1;
  @State private viewportHeight: number = 1;
  @State private directory: boolean = false;
  @State private query: string = '';
  @State private ascending: boolean = true;
  @State private locate: number = 0;
  @State private downloads: boolean = false;
  @State private downloadGeneration: number = 0;
  @State private downloadChapter: number | undefined = undefined;
  @State private downloadActions: MangaDownloadAction[] = [];
  @State private downloadLoading: boolean = false;
  @State private downloadError: string = '';
  @State private failedRegion: number = -1;
  @State private zoom: number = 1;
  @State private viewportEpoch: number = 0;
  @State private recoveryRequired: boolean = false;
  private pinchStartZoom: number = 1;
  private readonly scroller: Scroller = new Scroller();
  private controller: MangaSessionController | undefined;
  private generation: number = 0;
  private mounted: boolean = false;
  private ownsChrome: boolean = false;
  private withdraw: (() => void) | undefined;
  private painted: MangaPaint | undefined;
  private readonly paintedRegions: Map<number, string> = new Map<number, string>();
  private anchor: MangaViewportOffset = { page: 0, x: 0, y: 0 };
  private restore: MangaViewportOffset | undefined;
  private boundaryDirection: number = 0;
  private boundaryDistance: number = 0;
  private adjacent: MangaAdjacentPaint | undefined;
  private committedChapter: string = '';
  private readonly activeTiles: Set<number> = new Set<number>();

  aboutToAppear(): void {
    this.mounted = true;
    const currentSettings = this.settingsGateway?.current();
    this.horizontal = currentSettings?.mangaDirection === 'horizontal';
    this.fitMode = currentSettings?.mangaFit ?? 'source';
    this.fit = this.fitMode === 'contain';
    this.showPageNumbers = currentSettings?.mangaPageNumbers ?? true;
    this.withdraw = this.onExitRequestHandler((intent?: 'navigation'): void => { void this.exit(intent); });
    this.syncWindow();
    void this.open();
  }

  aboutToDisappear(): void {
    this.activePress = undefined;
    this.mounted = false; this.generation++;
    this.withdraw?.();
    const adjacent = this.adjacent;
    if (adjacent !== undefined) {
      clearTimeout(adjacent.timer);
      void this.retireAdjacent(adjacent, false);
      this.controller = adjacent.previous;
    }
    if (this.ownsChrome && this.isReaderIdentityCurrent()) {
      ReaderWindowCoordinator.requestAppChrome();
      void ReaderWindowCoordinator.requestAppWindowPolicy().catch((): void => {});
    }
    if (this.controller !== undefined) this.controller.onChange = undefined;
    const retain = this.retainPreparationOnDisappear();
    void this.controller?.close(retain ? 'chapter' : 'exit').catch((): void => {});
    if (!retain) this.runtime?.mangaProbes?.network?.finish(this.sourceId, this.bookId);
  }

  private current(generation: number = this.generation): boolean {
    return this.mounted && generation === this.generation && this.isReaderIdentityCurrent();
  }

  private canAct(): boolean { return this.current() && this.foreground && !this.interactionBlocked && (this.inputCurrent?.() ?? true); }

  private paper(): string { return readerAppColor('TOK_PAPER', this.scheme); }
  private ink(): string { return readerAppColor('TOK_MESSAGE_INK', this.scheme); }
  private insets(_revision: number): ReaderInsetsVp { return readerInteractiveSafeInsets(ReaderWindowCoordinator.metrics()); }

  private buttonFeedback(key: string, surface: ResourceColor, radius: number, enabled: boolean = true): ReaderPressFeedback {
    const available = enabled && this.canAct();
    const pressed = available && this.activePress?.key === key;
    return new ReaderPressFeedback(surface, this.scheme, radius, radius, available, pressed, false);
  }

  private buttonMotion(key: string, enabled: boolean = true, opacity: number = 1): MangaButtonMotion {
    const available = enabled && this.canAct();
    const pressed = available && this.activePress?.key === key;
    return {
      pressed, reduceMotion: this.reduceMotion, opacity,
      observe: (event: TouchEvent): void => {
        this.activePress = readerPressTarget(event, this.activePress, key, enabled && this.canAct());
      },
      release: (): void => { if (this.activePress?.key === key) this.activePress = undefined; },
    };
  }

  private controlTransition(y: number, enter: string = 'reader.control.show',
    exit: string = 'reader.control.hide'): TransitionEffect {
    if (this.reduceMotion) return TransitionEffect.OPACITY.animation(readerMotionReducedFadeParam());
    return TransitionEffect.asymmetric(
      TransitionEffect.translate({ y }).combine(TransitionEffect.OPACITY)
        .animation(readerMotionAnimateParam(enter, false)),
      TransitionEffect.translate({ y }).combine(TransitionEffect.OPACITY)
        .animation(readerMotionAnimateParam(exit, false)));
  }

  private drawerTransition(): TransitionEffect {
    if (this.reduceMotion) return TransitionEffect.OPACITY.animation(readerMotionReducedFadeParam());
    return TransitionEffect.asymmetric(
      TransitionEffect.move(TransitionEdge.END).animation(readerMotionAnimateParam('app.sheet.open', false)),
      TransitionEffect.move(TransitionEdge.END).animation(readerMotionAnimateParam('app.sheet.close', false)));
  }

  private syncWindow(): void {
    if (!this.foreground || this.interactionBlocked) this.activePress = undefined;
    if (!this.current()) return;
    if (!this.windowChromeActive) {
      if (!this.ownsChrome) return;
      this.ownsChrome = false;
      ReaderWindowCoordinator.requestAppChrome();
      void ReaderWindowCoordinator.requestAppWindowPolicy().catch((): void => {});
      return;
    }
    this.ownsChrome = true;
    const chrome = this.controls || this.directory || this.modeSheet || this.settingsSheet || this.opening ||
      this.error.length > 0 || this.windowChromeOverlayActive;
    const style = new ReaderWindowChromeStyle(this.paper(), this.scheme === 'night' ? 'light' : 'dark', this.ink(), '', !chrome);
    if (this.windowChromeOverlayActive) ReaderWindowCoordinator.requestOverlayChrome(style);
    else ReaderWindowCoordinator.requestReaderChrome(style);
    void ReaderWindowCoordinator.requestReaderWindowPolicy(new ReaderWindowPolicy('system', false, !chrome, !chrome, true))
      .catch((): void => {});
  }

  private async open(): Promise<void> {
    if (this.runtime === undefined || !this.current()) { this.fail('MANGA_RESOURCE_HOST_UNAVAILABLE'); return; }
    this.opening = true;
    this.error = '';
    this.recoveryRequired = false;
    const generation = ++this.generation;
    await this.controller?.close('chapter').catch((): void => {});
    const current = (): boolean => this.current(generation);
    if (!current()) return;
    const controller = new MangaSessionController(this.runtime);
    this.controller = controller;
    controller.onChange = (): void => {
      if (current()) {
        this.recoveryRequired = controller.recoveryRequired;
        this.revision++;
      }
    };
    const gateway = new MangaSessionGateway(this.runtime);
    try {
      await controller.awaitPendingProgress(this.sourceId, this.bookId);
      const prepared = await gateway.entry(this.sourceId, this.bookId, this.chapterIndex, current, this.directoryTargetProof);
      let catalog = this.remoteSession;
      if (prepared === null) {
        if (catalog === undefined && this.remoteBookSeed !== undefined) {
          if (this.offline) catalog = await ReadingSessionGateway.openCachedCatalogSession(this.runtime, this.remoteBookSeed, current, false, true);
          else catalog = await this.runtime.bookAcquisitions?.().acquireBook(this.remoteBookSeed, { isCurrent: current });
        }
        if (!current()) return;
        if (catalog !== undefined && (catalog.identity.sourceId !== this.sourceId || catalog.identity.bookId !== this.bookId ||
          (catalog.contentKind !== 'manga' && !this.offline))) throw new Error('MANGA_SESSION_IDENTITY_MISMATCH');
        const progress = await gateway.progress(this.sourceId, this.bookId, current);
        const index = this.chapterIndex ?? catalog?.entries.find(item => item.url === progress.location?.chapter.chapterId &&
          (item.navigable !== false || item.resumeOnly === true))?.index ??
          catalog?.entries.find(item => item.navigable !== false && item.url.length > 0)?.index;
        if (index === undefined) throw new Error('MANGA_CATALOG_REQUIRED');
        await controller.open(this.sourceId, this.bookId, index, this.offline, this.chapterIndex === undefined,
          this.directoryTargetProof, this.startAtChapterFirst, this.expectedOfflineChapterId, this.confirmChapterPay);
      } else {
        if (this.expectedOfflineChapterId !== undefined && prepared.chapter.manifest.chapter.chapterId !== this.expectedOfflineChapterId)
          throw new Error('MANGA_SESSION_IDENTITY_MISMATCH');
        await controller.openPrepared(prepared, this.offline, this.startAtChapterFirst);
        if (current()) {
          MangaBookPresentation.useOwner(this.runtime);
          MangaBookPresentation.admitEntry(this.sourceId, this.bookId, prepared);
          publishMangaPresentationRevision();
        }
      }
      if (!current()) return;
      if (catalog !== undefined && catalog.identity.sourceId === this.sourceId && catalog.identity.bookId === this.bookId)
        this.onRemoteSessionReady(catalog);
      const saved = controller.savedLocation;
      this.resetViewport(controller.displayedOrdinal, controller.recoveryRequired ? 0 : saved?.x ?? 0,
        controller.recoveryRequired ? 0 : saved?.y ?? 0);
    } catch (error) {
      if (current()) this.fail(error instanceof Error ? error.message : 'MANGA_IMAGE_FAILED');
    } finally {
      if (current()) { this.opening = false; this.revision++; this.syncWindow(); }
    }
  }

  private resetViewport(page: number, x: number = 0, y: number = 0): void {
    this.anchor = { page, x, y };
    this.restore = this.anchor;
    this.painted = undefined;
    this.paintedRegions.clear(); this.activeTiles.clear();
    this.failedRegion = -1;
    this.recoveryRequired = this.controller?.recoveryRequired === true;
    this.viewportEpoch++; this.revision++;
  }

  private ordinal(revision: number): number { return this.controller?.displayedOrdinal ?? 0; }
  private count(revision: number): number { return this.controller?.totalPages ?? 0; }
  private geometry(revision: number): MangaPageGeometry | undefined {
    return this.controller?.pageGeometry(this.ordinal(revision));
  }
  private tileHeight(region: number, geometry: MangaPageGeometry): number {
    const widthScale = this.viewportWidth / geometry.width;
    const scale = this.fit ? Math.min(widthScale, this.viewportHeight / geometry.height) : widthScale;
    return Math.max(1, Math.min(geometry.tileHeight, geometry.height - region * geometry.tileHeight) * scale * this.zoom);
  }
  private regions(revision: number): number[] {
    const geometry = this.geometry(revision);
    const regions: number[] = [];
    if (geometry === undefined) return regions;
    const count = Math.ceil(geometry.height / geometry.tileHeight);
    for (let index = 0; index < count; index += 1) regions.push(index);
    return regions;
  }

  private firstActiveTile(): number {
    let first = Number.POSITIVE_INFINITY;
    this.activeTiles.forEach((index: number): void => { first = Math.min(index, first); });
    return first;
  }

  private observeRegion(first: number, last: number): void {
    const controller = this.controller;
    const geometry = this.geometry(this.revision);
    if (controller === undefined || geometry === undefined || first < 0) return;
    const page = controller.displayedOrdinal;
    const regions = Math.ceil(geometry.height / geometry.tileHeight);
    const wanted: MangaTileRequest[] = [];
    this.activeTiles.clear();
    if (this.restore?.page === page) {
      const restore = this.restore;
      this.restore = undefined;
      const region = Math.min(regions - 1, Math.floor(restore.y * geometry.height / geometry.tileHeight));
      this.scroller.scrollTo({ xOffset: 0, yOffset: restore.y * this.tileHeight(0, geometry) * geometry.height / geometry.tileHeight, animation: false });
      first = region; last = Math.max(last, region);
    }
    for (let region = Math.max(0, first); region < Math.min(regions, last + 1, first + 8); region++) {
      wanted.push({ ordinal: page, tileIndex: region }); this.activeTiles.add(region);
    }
    controller.setNativeViewportTiles(wanted);
    void controller.setTileWindow(wanted).catch((error: Error): void => {
      if (this.current() && this.controller === controller && page === controller.displayedOrdinal) this.fail(error.message);
    });
    this.updateAnchor(first);
  }

  private updateAnchor(region: number): void {
    const controller = this.controller;
    const geometry = this.geometry(this.revision);
    const manifest = controller?.chapter?.manifest.manifestVersion;
    const uri = this.paintedRegions.get(region);
    const page = this.ordinal(this.revision);
    if (manifest === undefined || geometry === undefined || uri === undefined || !this.activeTiles.has(region)) return;
    const displayHeight = this.tileHeight(0, geometry) * geometry.height / geometry.tileHeight;
    const scroll = Number(this.scroller.currentOffset().yOffset);
    const y = Math.min(1, Math.max(0, Number.isFinite(scroll) && displayHeight > 0 ? scroll / displayHeight : region * geometry.tileHeight / geometry.height));
    this.painted = { manifest, page, region, uri }; this.anchor = { page, x: this.anchor.x, y };
  }

  private onPaint(page: number, region: number, uri: string, epoch: number): void {
    const controller = this.controller;
    const chapter = controller?.chapter;
    if (!this.current() || epoch !== this.viewportEpoch || chapter === undefined || controller?.displayedOrdinal !== page ||
      controller.tile(page, region)?.image?.fileUri !== uri) return;
    this.paintedRegions.set(region, uri);
    if (this.painted === undefined || region === this.firstActiveTile()) this.updateAnchor(region);
    const candidate = this.adjacent;
    if (candidate !== undefined && candidate.candidate === controller) {
      if (region === this.landingRegion(controller) && !candidate.closing) void this.confirmAdjacent(candidate);
      return;
    }
    controller.confirmPaint();
    this.chapterTitle = chapter.chapterTitle;
    if (this.committedChapter !== chapter.manifest.chapter.chapterId) {
      this.committedChapter = chapter.manifest.chapter.chapterId;
      this.onChapterCommitted(chapter.chapterIndex, chapter.chapterTitle);
    }
  }

  private async saveVisible(required: boolean): Promise<boolean> {
    const controller = this.controller;
    const paint = this.painted;
    if (controller === undefined || paint === undefined || controller.recoveryRequired ||
      controller.chapter?.manifest.manifestVersion !== paint.manifest || controller.displayedOrdinal !== paint.page ||
      controller.tile(paint.page, paint.region)?.image?.fileUri !== paint.uri) return !required;
    try { await controller.savePosition(paint.page, this.anchor.x, this.anchor.y); return this.current(); }
    catch (error) { if (this.current()) this.onSaveFailure(mangaUserError(error instanceof Error ? error.message : 'MANGA_IMAGE_FAILED')); return false; }
  }

  private async act(action: () => void | Promise<void>, save: boolean = true): Promise<void> {
    if (!this.canAct() || this.busy || this.adjacent !== undefined) return;
    this.busy = true;
    try { if ((!save || await this.saveVisible(false)) && this.canAct()) await action(); }
    catch (error) { if (this.current()) this.fail(error instanceof Error ? error.message : 'MANGA_IMAGE_FAILED'); }
    finally { if (this.current()) this.busy = false; }
  }

  private async turn(direction: number): Promise<void> {
    await this.act(async (): Promise<void> => {
      const controller = this.controller;
      if (controller === undefined) return;
      const next = controller.displayedOrdinal + direction;
      if (next < 0 || next >= controller.totalPages) { await this.openAdjacent(controller, direction); return; }
      await controller.selectPage(next);
      if (this.current()) {
        this.recoveryRequired = controller.recoveryRequired;
        this.resetViewport(next);
      }
    });
  }

  private landingRegion(controller: MangaSessionController): number {
    const geometry = controller.pageGeometry(controller.displayedOrdinal), location = controller.savedLocation;
    return geometry === undefined ? 0 : Math.min(Math.ceil(geometry.height / geometry.tileHeight) - 1,
      Math.floor((location?.y ?? 0) * geometry.height / geometry.tileHeight));
  }

  private async openAdjacent(previous: MangaSessionController, direction: number): Promise<void> {
    if (this.runtime === undefined || this.adjacent !== undefined) return;
    const session = this.remoteSession, origin = previous.chapter;
    if (session === undefined || origin === undefined || session.identity.sourceId !== this.sourceId ||
      session.identity.bookId !== this.bookId || session.sourceVersion !== origin.manifest.sourceRuleVersion) { this.onChapter(direction); return; }
    const index = session.entries.findIndex(item => item.index === origin.chapterIndex && item.url === origin.manifest.chapter.chapterId);
    const matches = session.entries.filter((item, position) => index >= 0 && (direction > 0 ? position > index : position < index) &&
      item.navigable !== false && item.url.trim().length > 0);
    const selected = direction > 0 ? matches[0] : matches[matches.length - 1];
    if (selected === undefined) return;
    const generation = this.generation;
    const current = (): boolean => this.current(generation) && this.canAct() && previous.chapter === origin;
    const gateway = new MangaSessionGateway(this.runtime);
    let entry = await gateway.entry(this.sourceId, this.bookId, selected.index, current);
    if (entry === null) {
      const chapter = await gateway.chapter(this.sourceId, this.bookId, selected.index, this.offline ? 'cacheOnly' : 'cacheFirst', current,
        undefined, undefined, undefined, undefined, 'foreground', this.confirmChapterPay);
      entry = await gateway.entry(chapter.manifest.chapter.sourceId, chapter.manifest.chapter.bookId, chapter.chapterIndex, current);
    }
    if (!current() || entry === null || entry.chapter.manifest.chapter.chapterId !== selected.url ||
      entry.chapter.manifest.sourceRuleVersion !== origin.manifest.sourceRuleVersion || entry.chapter.manifest.decodeRevision !== origin.manifest.decodeRevision)
      throw new Error('MANGA_SESSION_IDENTITY_MISMATCH');
    const token = await gateway.prepareMaterialization(entry.chapter, 'cache', current, 'foreground');
    const candidate = new MangaSessionController(this.runtime);
    try {
      await candidate.openCandidate(entry, direction > 0 ? 'first' : 'last', this.offline, current);
      if (!current()) throw new Error('MANGA_SESSION_CANCELLED');
      const pending: MangaAdjacentPaint = { previous, position: this.anchor, candidate, gateway, token, timer: -1, closing: false };
      pending.timer = setTimeout((): void => { if (this.adjacent === pending && !pending.closing) void this.retireAdjacent(pending, true); }, 8000);
      this.adjacent = pending;
      this.controller = candidate;
      candidate.onChange = (): void => {
        if (this.current(generation) && this.controller === candidate) {
          this.recoveryRequired = candidate.recoveryRequired;
          this.revision++;
        }
      };
      const location = candidate.savedLocation;
      this.resetViewport(candidate.displayedOrdinal, location?.x ?? 0, location?.y ?? 0);
    } catch (error) {
      await candidate.close('candidate').catch((): void => { /* Candidate close is best-effort. */ });
      await gateway.abortMaterialization(token).catch((): void => { /* Preparation lease abort is best-effort. */ });
      throw error as Error;
    }
  }

  private async closeAdjacentCandidate(pending: MangaAdjacentPaint): Promise<void> {
    if (pending.candidateClosed) return;
    pending.candidateClosed = true;
    await pending.candidate.close('candidate').catch((): void => { /* Candidate close is best-effort. */ });
  }

  private async settleAdjacentToken(pending: MangaAdjacentPaint): Promise<void> {
    if (pending.tokenSettled) return;
    pending.tokenSettled = true;
    await pending.gateway.abortMaterialization(pending.token).catch((): void => { /* Preparation lease abort is best-effort. */ });
  }

  private async confirmAdjacent(pending: MangaAdjacentPaint): Promise<void> {
    pending.closing = true; clearTimeout(pending.timer);
    const chapter = pending.candidate.chapter;
    if (chapter === undefined) { await this.retireAdjacent(pending, true); return; }
    let committed = false;
    try {
      await pending.candidate.confirmCandidate();
      if (this.adjacent !== pending || !this.current()) return;
      this.adjacent = undefined;
      committed = true;
      this.committedChapter = chapter.manifest.chapter.chapterId;
      this.chapterTitle = chapter.chapterTitle;
      await pending.previous.close('chapter');
      this.onAdjacentChapterCommitted(chapter.chapterIndex, chapter.chapterTitle);
    } catch (_) {
      await this.retireAdjacent(pending, true);
    } finally {
      if (!committed) {
        if (this.adjacent === pending) this.adjacent = undefined;
        await this.closeAdjacentCandidate(pending);
      }
      await this.settleAdjacentToken(pending);
    }
  }

  private async retireAdjacent(pending: MangaAdjacentPaint, restore: boolean): Promise<void> {
    if (this.adjacent !== pending) return;
    clearTimeout(pending.timer); this.adjacent = undefined;
    if (restore && this.current()) {
      this.controller = pending.previous;
      this.resetViewport(pending.position.page, pending.position.x, pending.position.y);
      this.fail('MANGA_TILE_FAILED');
    }
    await this.closeAdjacentCandidate(pending);
    await this.settleAdjacentToken(pending);
  }

  private async exit(intent?: 'navigation'): Promise<void> {
    if (!this.current() || (intent === undefined && !this.canAct()) || this.busy) return;
    if (this.adjacent !== undefined) await this.retireAdjacent(this.adjacent, true);
    if (intent === undefined && this.directory) { this.toggleDirectory(); return; }
    if (intent === undefined && this.zoom > 1) { this.zoom = 1; return; }
    this.busy = true;
    try {
      if (await this.saveVisible(false)) {
        await this.controller?.close();
        if (this.current()) this.onBack();
      } else if (intent === 'navigation') this.onExitCancelled();
    } finally { if (this.current()) this.busy = false; }
  }

  private fail(code: string): void { this.error = code; this.controls = true; this.syncWindow(); }
  private toggleDirectory(): void {
    this.directory = !this.directory; this.query = ''; this.syncWindow();
  }
  private tileError(page: number, region: number, revision: number): string {
    return (this.failedRegion === region ? 'MANGA_TILE_FAILED' : '') || this.controller?.tile(page, region)?.error ||
      this.controller?.visiblePages().find(row => row.ordinal === page)?.error || '';
  }
  private requiresLogin(code: string): boolean {
    return !this.offline && (code === 'READING_IMAGE_AUTH_REQUIRED' || code === 'READING_IMAGE_ACCESS_DENIED');
  }
  private retry(page: number, region: number, code: string): void {
    void this.act(async (): Promise<void> => {
      if (this.requiresLogin(code)) await this.onLoginSource();
      if (!this.canAct()) return;
      if (this.geometry(this.revision) === undefined) await this.controller?.retry(page);
      else await this.controller?.retryTile(page, region, this.failedRegion === region);
      if (this.current()) { this.failedRegion = -1; this.error = ''; this.revision++; }
    }, false);
  }

  private async loadDownloads(chapter?: number): Promise<void> {
    if (!this.canAct()) return;
    const generation = ++this.downloadGeneration;
    this.downloadChapter = chapter; this.downloads = true; this.downloadLoading = true; this.downloadError = '';
    try {
      const actions = await this.onLoadDownloadActions(chapter);
      if (this.current() && this.downloadGeneration === generation) this.downloadActions = actions;
    } catch (error) {
      if (this.current() && this.downloadGeneration === generation) this.downloadError = '读取下载状态失败';
    } finally {
      if (this.current() && this.downloadGeneration === generation) this.downloadLoading = false;
    }
  }

  private tileUri(page: number, region: number, _revision: number): string {
    return this.controller?.tile(page, region)?.image?.fileUri ?? '';
  }

  private handleTileError(page: number, region: number, uri: string, epoch: number): void {
    if (this.current() && epoch === this.viewportEpoch && this.controller?.tile(page, region)?.image?.fileUri === uri) {
      const pending = this.adjacent;
      if (pending !== undefined && pending.candidate === this.controller) { void this.retireAdjacent(pending, true); return; }
      this.paintedRegions.delete(region); this.painted = undefined; this.failedRegion = region;
    }
  }

  @Builder private viewport(epoch: number) {
    List({ scroller: this.scroller }) {
      ForEach(this.regions(this.revision), (region: number): void => {
        ListItem() {
          MangaTileItem({
            page: this.ordinal(this.revision),
            region,
            epoch: this.viewportEpoch,
            geometryWidth: this.geometry(this.revision)?.width ?? 1,
            geometryHeight: this.geometry(this.revision)?.height ?? 1,
            geometryTileHeight: this.geometry(this.revision)?.tileHeight ?? 1,
            revision: $revision,
            zoom: $zoom,
            fit: $fit,
            viewportWidth: $viewportWidth,
            viewportHeight: $viewportHeight,
            failedRegion: $failedRegion,
            readTileUri: (page: number, tileRegion: number, revision: number): string => this.tileUri(page, tileRegion, revision),
            readTileError: (page: number, tileRegion: number, revision: number): string => this.tileError(page, tileRegion, revision),
            requiresLogin: (code: string): boolean => this.requiresLogin(code),
            onTilePaint: (page: number, tileRegion: number, uri: string, tileEpoch: number): void => this.onPaint(page, tileRegion, uri, tileEpoch),
            onTileImageError: (page: number, tileRegion: number, uri: string, tileEpoch: number): void => this.handleTileError(page, tileRegion, uri, tileEpoch),
            onRetryTile: (page: number, tileRegion: number, code: string): void => this.retry(page, tileRegion, code),
          });
        }
      }, (region: number): string => `${this.viewportEpoch}:${this.ordinal(this.revision)}:${region}`);
    }.width('100%').height('100%').cachedCount(1).scrollBar(BarState.Off)
      .onScrollIndex((first: number, last: number): void => { if (epoch === this.viewportEpoch) this.observeRegion(first, last); })
      .onScrollStop((): void => {
        if (epoch === this.viewportEpoch) {
          this.updateAnchor(this.firstActiveTile());
          if (this.canAct() && !this.busy && this.adjacent === undefined) void this.saveVisible(false);
        }
      })
      .onClick((): void => { if (this.canAct()) { this.controls = !this.controls; this.more = false; this.syncWindow(); } })
      .parallelGesture(GestureGroup(GestureMode.Parallel,
        PinchGesture({ fingers: 2 })
          .onActionStart((): void => { this.pinchStartZoom = this.zoom; })
          .onActionUpdate((event: GestureEvent): void => {
            if (this.canAct() && event.scale > 0) this.zoom = Math.min(3, Math.max(1, this.pinchStartZoom * event.scale));
          }),
        PanGesture({ direction: this.horizontal ? PanDirection.Horizontal : PanDirection.Vertical })
          .onActionStart((): void => {
            this.boundaryDistance = 0;
            this.boundaryPullRatio = 0;
            this.boundaryDirection = this.horizontal || this.scroller.isAtEnd() ? 1 :
              Number(this.scroller.currentOffset().yOffset) <= 1 ? -1 : 0;
            this.boundaryPullDir = this.boundaryDirection;
          })
          .onActionUpdate((event: GestureEvent): void => {
            this.boundaryDistance = this.horizontal ? event.offsetX : event.offsetY;
            if (this.zoom <= 1 && this.boundaryDirection !== 0 &&
              ((this.boundaryDirection > 0 && this.boundaryDistance < 0) ||
                (this.boundaryDirection < 0 && this.boundaryDistance > 0))) {
              this.boundaryPullRatio = Math.min(1, Math.abs(this.boundaryDistance) / 64);
            } else {
              this.boundaryPullRatio = 0;
            }
          })
          .onActionEnd((): void => {
            const distance = this.boundaryDistance;
            const bDir = this.boundaryDirection;
            this.boundaryPullRatio = 0;
            this.boundaryPullDir = 0;
            if (this.zoom > 1 || !this.canAct() || Math.abs(distance) < 64) return;
            const direction = distance < 0 ? 1 : -1;
            if (this.horizontal || direction === bDir) void this.turn(direction);
          })
          .onActionCancel((): void => {
            this.boundaryPullRatio = 0;
            this.boundaryPullDir = 0;
          })
      ));
  }

  private nextChapterEntry(): LocalReadingTocEntry | undefined {
    const curIndex = this.controller?.chapter?.chapterIndex ?? this.directoryCurrentChapterIndex;
    const pos = this.directoryProjection.findIndex((item: LocalReadingTocEntry): boolean => item.index === curIndex);
    if (pos < 0) return undefined;
    for (let i = pos + 1; i < this.directoryProjection.length; i += 1) {
      const candidate = this.directoryProjection[i];
      if (candidate.navigable !== false) return candidate;
    }
    return undefined;
  }

  private setFitMode(mode: 'source' | 'width' | 'contain'): void {
    void this.act(async (): Promise<void> => {
      this.fitMode = mode;
      this.fit = mode === 'contain';
      await this.settingsGateway?.updateMangaFit(mode);
    }, false);
  }

  private refreshCurrentChapter(): void {
    void this.act(async (): Promise<void> => {
      this.refreshingChapter = true;
      try {
        await this.controller?.refreshChapter(this.ordinal(this.revision), this.confirmChapterPay);
        if (this.controller?.replacementRecoveryRequired !== true) {
          const saved = this.controller?.savedLocation;
          this.resetViewport(this.ordinal(this.revision), saved?.x ?? 0, saved?.y ?? 0);
        }
      } finally {
        if (this.current()) this.refreshingChapter = false;
      }
    });
  }

  @Builder private tools() {
    Column({ space: 6 }) {
      ReaderReadingTopBar({ variant: 'manga', bookTitle: this.bookTitle || this.remoteSession?.book.title || '漫画阅读',
        subtitle: this.chapterTitle, subtitleSource: this.sourceName, scheme: this.scheme, inputEnabled: this.canAct(),
        leading: (): void => { this.topBarBack(); }, trailing: (): void => { this.topBarActions(); } });
      if (this.more) {
        this.moreMenuPopover();
      }
    }
      .padding({ left: 8, right: 8, top: this.insets(this.metrics).top })
      .width('100%')
      .alignItems(HorizontalAlign.End)
      .transition(this.controlTransition(-8))
      .hitTestBehavior(HitTestMode.Transparent);
  }

  @Builder private moreMenuRow($$: MangaMoreMenuRowInput) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Row({ space: 10 }) {
        ReaderSymbolIcon({
          symbol: readerUiSymbol($$.symbol), iconSize: 16,
          iconColor: readerAppColor('TOK_INK', this.scheme),
        });
        Text($$.label).layoutWeight(1).fontSize(13.5).lineHeight('18fp').fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor('TOK_INK', this.scheme))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
      }.width('100%').padding({ left: 12, right: 12 }).alignItems(VerticalAlign.Center);
    }
      .mangaPress(this.buttonMotion(`menu-${$$.symbol}`, $$.enabled))
      .attributeModifier(this.buttonFeedback(`menu-${$$.symbol}`, Color.Transparent, 8, $$.enabled))
      .width('100%').height(44).padding(0)
      .enabled($$.enabled)
      .accessibilityText($$.label)
      .onClick((): void => { this.more = false; $$.action(); });
  }

  @Builder private moreMenuPopover() {
    Column() {
      this.moreMenuRow({ symbol: 'info', label: '漫画详情', enabled: true,
        action: (): void => { void this.act(this.onDetail); } });
      Divider().color(readerAppColor('TOK_LINE', this.scheme)).strokeWidth(TOK_BORDER_W);
      this.moreMenuRow({
        symbol: this.inBookshelf ? 'bookmarkFill' : 'bookmark',
        label: this.inBookshelf ? '移出书架' : '加入书架',
        enabled: true,
        action: (): void => { void this.act(this.onToggleShelf); },
      });
      Divider().color(readerAppColor('TOK_LINE', this.scheme)).strokeWidth(TOK_BORDER_W);
      this.moreMenuRow({ symbol: 'refresh', label: '重新加载本话', enabled: !this.offline,
        action: (): void => this.refreshCurrentChapter() });
      if (this.downloadEnabled && !this.directory) {
        Divider().color(readerAppColor('TOK_LINE', this.scheme)).strokeWidth(TOK_BORDER_W);
        this.moreMenuRow({ symbol: 'download', label: '下载管理', enabled: true,
          action: (): void => { void this.loadDownloads(); } });
      }
    }
      .transition(this.controlTransition(-6, 'dropdown.menu.expand', 'dropdown.menu.collapse'))
      .width(184).borderRadius(16).margin({ right: 4 }).padding({ top: 4, bottom: 4 }).clip(false)
      .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
      .shadow(readerFloatingHudShadow(this.scheme, 'top', false))
      .onTouch((event: TouchEvent): void => event.stopPropagation());
  }

  @Builder private dockFooterButton($$: MangaDockFooterButtonInput) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Column({ space: 4 }) {
        ReaderSymbolIcon({
          symbol: readerUiSymbol($$.symbol), iconSize: 20,
          iconColor: readerAppColor('TOK_READ_INK', this.scheme),
        });
        Text($$.label)
          .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM).fontWeight(FontWeight.Medium)
          .fontSize(12).lineHeight('16fp')
          .fontColor(readerAppColor('TOK_READ_INK', this.scheme))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
      }.justifyContent(FlexAlign.Center);
    }
      .mangaPress(this.buttonMotion(`dock-${$$.symbol}`))
      .attributeModifier(this.buttonFeedback(`dock-${$$.symbol}`, Color.Transparent, 12))
      .layoutWeight(1).height(52).padding(0)
      .accessibilityText($$.label)
      .onClick((): void => { if (this.canAct()) $$.action(); });
  }

  @Builder private bottomDock() {
    Column({ space: 8 }) {
      Row({ space: 6 }) {
        Button({ type: ButtonType.Circle, stateEffect: false }) {
          ReaderSymbolIcon({
            symbol: readerUiSymbol('chevronLeft'), iconSize: 16,
            iconColor: readerAppColor('TOK_READ_INK', this.scheme),
          });
        }
          .width(32).height(32).padding(0).borderRadius(16)
          .responseRegion({ x: -6, y: -6, width: 44, height: 44 })
          .mangaPress(this.buttonMotion('previous',
            this.ordinal(this.revision) > 0, this.ordinal(this.revision) > 0 ? 1 : 0.4))
          .attributeModifier(this.buttonFeedback('previous', Color.Transparent, 16, this.ordinal(this.revision) > 0))
          .enabled(this.ordinal(this.revision) > 0)
          .accessibilityText('上一页')
          .accessibilityDescription('上一页')
          .onClick((): void => { void this.turn(-1); });

        Slider({ value: this.ordinal(this.revision) + 1, min: 1, max: Math.max(2, this.count(this.revision)), step: 1 })
          .accessibilityText('漫画页码').id('reader-manga-page-slider').enabled(this.count(this.revision) > 1)
          .selectedColor(readerAppColor('TOK_READ_PRIMARY', this.scheme))
          .blockColor(readerAppColor('TOK_READ_PRIMARY', this.scheme))
          .trackColor(readerAppColor('TOK_READ_SLIDER_TRACK', this.scheme))
          .layoutWeight(1)
          .onChange((value: number, mode: SliderChangeMode): void => {
            if (mode === SliderChangeMode.End || mode === SliderChangeMode.Click) {
              void this.act(async (): Promise<void> => {
                const next = Math.min(this.count(this.revision) - 1, Math.floor(value) - 1);
                if (next < 0 || next === this.ordinal(this.revision)) return;
                await this.controller?.selectPage(next);
                if (this.current()) {
                  this.recoveryRequired = this.controller?.recoveryRequired === true;
                  this.resetViewport(next);
                }
              });
            }
          });

        Row({ space: 2 }) {
          Text((this.ordinal(this.revision) + 1) + ' / ' + this.count(this.revision))
            .fontSize(11).lineHeight('15fp').fontFeature('"tnum" 1').fontWeight(FontWeight.Medium)
            .fontColor(readerAppColor('TOK_READ_INK', this.scheme));
          Text('页').fontSize(11).lineHeight('15fp').fontColor(readerAppColor('TOK_READ_MUTED', this.scheme));
        }.flexShrink(0).alignItems(VerticalAlign.Center);

        Button({ type: ButtonType.Circle, stateEffect: false }) {
          ReaderSymbolIcon({
            symbol: readerUiSymbol('chevronRight'), iconSize: 16,
            iconColor: readerAppColor('TOK_READ_INK', this.scheme),
          });
        }
          .width(32).height(32).padding(0).borderRadius(16)
          .responseRegion({ x: -6, y: -6, width: 44, height: 44 })
          .mangaPress(this.buttonMotion('next',
            this.ordinal(this.revision) + 1 < this.count(this.revision), this.ordinal(this.revision) + 1 < this.count(this.revision) ? 1 : 0.4))
          .attributeModifier(this.buttonFeedback('next', Color.Transparent, 16, this.ordinal(this.revision) + 1 < this.count(this.revision)))
          .enabled(this.ordinal(this.revision) + 1 < this.count(this.revision))
          .accessibilityText('下一页')
          .accessibilityDescription('下一页')
          .onClick((): void => { void this.turn(1); });
      }.width('100%').padding({ left: 6, right: 6 }).alignItems(VerticalAlign.Center);

      Divider().color(readerAppColor('TOK_LINE', this.scheme)).strokeWidth(TOK_BORDER_W);

      Row({ space: 8 }) {
        this.dockFooterButton({ symbol: 'directory', label: '目录',
          action: (): void => { void this.act((): void => this.toggleDirectory()); } });
        this.dockFooterButton({ symbol: 'switchHorizontal', label: '阅读方式',
          action: (): void => { this.more = false; this.modeSheet = true; this.syncWindow(); } });
        this.dockFooterButton({ symbol: 'settings', label: '设置',
          action: (): void => { this.more = false; this.settingsSheet = true; this.syncWindow(); } });
      }.width('100%').alignItems(VerticalAlign.Center);
    }
      .width(Math.min(Math.max(260, this.viewportWidth - 24), this.viewportWidth >= 600 ? 440 : 560))
      .padding({ left: 12, right: 12, top: 10, bottom: 10 })
      .borderRadius(24)
      .backgroundColor(readerAppColor('TOK_READ_SURFACE', this.scheme))
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.scheme) })
      .shadow(readerFloatingHudShadow(this.scheme, 'bottom', false))
      .transition(this.controlTransition(18))
      .margin({ bottom: Math.max(16, this.insets(this.metrics).bottom + 10) })
      .onTouch((event: TouchEvent): void => event.stopPropagation());
  }

  @Builder private pageBadge() {
    Row({ space: 6 }) {
      Text(`${this.chapterTitle ? `${this.chapterTitle} · ` : ''}${this.ordinal(this.revision) + 1} / ${this.count(this.revision)}`)
        .fontSize(11).lineHeight('15fp').fontFeature('"tnum" 1').fontWeight(FontWeight.Medium)
        .fontColor(readerAppColor('TOK_READ_INK', this.scheme))
        .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
    }
      .transition(this.controlTransition(6))
      .constraintSize({ maxWidth: 230 })
      .padding({ left: 10, right: 10, top: 5, bottom: 5 })
      .borderRadius(999)
      .backgroundColor(readerAppColor('TOK_READ_SURFACE', this.scheme))
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
      .margin({ left: Math.max(12, this.insets(this.metrics).left + 12), bottom: Math.max(16, this.insets(this.metrics).bottom + 10) })
      .hitTestBehavior(HitTestMode.None);
  }

  @Builder private boundaryFeedbackBar() {
    Row({ space: 8 }) {
      ReaderSymbolIcon({
        symbol: readerUiSymbol('chevronDown'), iconSize: 14,
        iconColor: readerAppColor('TOK_READ_PRIMARY', this.scheme),
        iconRotation: this.boundaryPullRatio >= 1 ? (this.boundaryPullDir > 0 ? 180 : 0) : (this.boundaryPullDir > 0 ? 0 : 180),
      });
      Text(this.boundaryPullDir > 0 ?
        (this.nextChapterEntry() !== undefined ?
          (this.boundaryPullRatio >= 1 ? `释放进入下一话：${this.nextChapterEntry()?.displayTitle ?? this.nextChapterEntry()?.title ?? ''}` :
            `上拉进入下一话：${this.nextChapterEntry()?.displayTitle ?? this.nextChapterEntry()?.title ?? ''}`) :
          '已读至最新一话 · 返回继续') :
        (this.boundaryPullRatio >= 1 ? '释放返回上一话' : '下拉返回上一话'))
        .fontSize(12.5).lineHeight('17fp').fontWeight(FontWeight.Medium)
        .fontColor(readerAppColor('TOK_READ_PRIMARY', this.scheme))
        .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
    }
      .height(44).padding({ left: 16, right: 16 }).borderRadius(22)
      .backgroundColor(readerAppColor('TOK_READ_SURFACE', this.scheme))
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.scheme) })
      .shadow(readerSurfaceElevation('floating', this.scheme))
      .opacity(Math.max(0.35, this.boundaryPullRatio))
      .margin({ bottom: Math.max(20, this.insets(this.metrics).bottom + 14) })
      .hitTestBehavior(HitTestMode.None);
  }

  @Builder private modeSheetHeader() {
    ReaderBoundedSurfaceHeader({
      specId: 'bookshelf-book-action',
      scheme: this.scheme === 'night' ? 'night' : 'day',
      title: '阅读方式',
      showCloseButton: true,
      onClose: (): void => { this.modeSheet = false; this.syncWindow(); },
    });
  }

  @Builder private modeSheetBody() {
    Column({ space: 14 }) {
      Column({ space: 8 }) {
        Text('翻页方向').fontFamily(READER_FONT_NOTO_SANS_SC_UI_BOLD).fontSize(13).lineHeight('18fp').fontWeight(FontWeight.Bold)
          .fontColor(readerAppColor('TOK_INK', this.scheme)).width('100%');
        Row({ space: 8 }) {
          Button('竖向连续', { type: ButtonType.Normal, stateEffect: false })
            .layoutWeight(1).height(46).borderRadius(12)
            .fontSize(13.5).fontWeight(FontWeight.Medium)
            .fontColor(readerAppColor(!this.horizontal ? 'TOK_ON_PRIMARY' : 'TOK_INK', this.scheme))
            .mangaPress(this.buttonMotion('vertical'))
            .attributeModifier(this.buttonFeedback('vertical',
              readerAppColor(!this.horizontal ? 'TOK_READ_PRIMARY' : 'TOK_SURFACE_FIELD', this.scheme), 12))
            .accessibilitySelected(!this.horizontal)
            .onClick((): void => {
              void this.act(async (): Promise<void> => {
                this.horizontal = false;
                await this.settingsGateway?.updateMangaDirection(false);
              }, false);
            });
          Button('横向分页', { type: ButtonType.Normal, stateEffect: false })
            .layoutWeight(1).height(46).borderRadius(12)
            .fontSize(13.5).fontWeight(FontWeight.Medium)
            .fontColor(readerAppColor(this.horizontal ? 'TOK_ON_PRIMARY' : 'TOK_INK', this.scheme))
            .mangaPress(this.buttonMotion('horizontal'))
            .attributeModifier(this.buttonFeedback('horizontal',
              readerAppColor(this.horizontal ? 'TOK_READ_PRIMARY' : 'TOK_SURFACE_FIELD', this.scheme), 12))
            .accessibilitySelected(this.horizontal)
            .onClick((): void => {
              void this.act(async (): Promise<void> => {
                this.horizontal = true;
                await this.settingsGateway?.updateMangaDirection(true);
              }, false);
            });
        }.width('100%');
      }.width('100%');

      Column({ space: 8 }) {
        Text('图片适配').fontFamily(READER_FONT_NOTO_SANS_SC_UI_BOLD).fontSize(13).lineHeight('18fp').fontWeight(FontWeight.Bold)
          .fontColor(readerAppColor('TOK_INK', this.scheme)).width('100%');
        Column({ space: 6 }) {
          ForEach(['source', 'width', 'contain'] as ('source' | 'width' | 'contain')[],
            (mode: 'source' | 'width' | 'contain', idx: number): void => {
              Button({ type: ButtonType.Normal, stateEffect: false }) {
                Row({ space: 8 }) {
                  Text(['跟随书源', '适合屏幕宽度', '完整图片高度'][idx])
                    .fontSize(13.5).lineHeight('18fp').fontWeight(this.fitMode === mode ? FontWeight.Medium : FontWeight.Normal)
                    .fontColor(readerAppColor(this.fitMode === mode ? 'TOK_PRIMARY_DARK' : 'TOK_INK', this.scheme))
                    .layoutWeight(1).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
                  if (this.fitMode === mode) {
                    ReaderSymbolIcon({
                      symbol: readerUiSymbol('check'), iconSize: 15,
                      iconColor: readerAppColor('TOK_PRIMARY_DARK', this.scheme),
                    });
                  }
                }.width('100%').padding({ left: 14, right: 14 }).alignItems(VerticalAlign.Center);
              }
                .width('100%').height(44).padding(0).borderRadius(12)
                .border({ width: TOK_BORDER_W, color: readerAppColor(this.fitMode === mode ? 'TOK_PRIMARY_BORDER' : 'TOK_LINE', this.scheme) })
                .mangaPress(this.buttonMotion(`fit-${mode}`))
                .attributeModifier(this.buttonFeedback(`fit-${mode}`,
                  readerAppColor(this.fitMode === mode ? 'TOK_PRIMARY_SOFT' : 'TOK_SURFACE_FIELD', this.scheme), 12))
                .accessibilitySelected(this.fitMode === mode)
                .onClick((): void => this.setFitMode(mode));
            }, (mode: 'source' | 'width' | 'contain'): string => mode);
        }.width('100%');
      }.width('100%');
    }.width('100%').padding({ left: 16, right: 16, bottom: 20 });
  }

  @Builder private settingsSheetHeader() {
    ReaderBoundedSurfaceHeader({
      specId: 'bookshelf-book-action',
      scheme: this.scheme === 'night' ? 'night' : 'day',
      title: '漫画阅读设置',
      showCloseButton: true,
      onClose: (): void => { this.settingsSheet = false; this.syncWindow(); },
    });
  }

  @Builder private settingsSheetBody() {
    Column({ space: 14 }) {
      Column({ space: 8 }) {
        Text('阅读底色（自动同步日夜）')
          .fontFamily(READER_FONT_NOTO_SANS_SC_UI_BOLD).fontSize(13).lineHeight('18fp').fontWeight(FontWeight.Bold)
          .fontColor(readerAppColor('TOK_INK', this.scheme)).width('100%');
        Row({ space: 8 }) {
          Button('暖纸', { type: ButtonType.Normal, stateEffect: false })
            .layoutWeight(1).height(48).borderRadius(14).fontSize(14).fontWeight(FontWeight.Medium)
            .fontColor(readerAppColor(this.scheme === 'day' ? 'TOK_ON_PRIMARY' : 'TOK_INK', this.scheme))
            .mangaPress(this.buttonMotion('paper'))
            .attributeModifier(this.buttonFeedback('paper',
              readerAppColor(this.scheme === 'day' ? 'TOK_READ_PRIMARY' : 'TOK_SURFACE_FIELD', this.scheme), 14))
            .accessibilitySelected(this.scheme === 'day')
            .onClick((): void => {
              void ReaderThemeHost.selectManga('day', (): boolean => this.current()).catch((): void => { /* Theme selection best effort */ });
              void this.settingsGateway?.updateMangaPreferences({ mangaBackground: 'paper' }).catch((): void => { /* Persist paper background */ });
            });
          Button('深墨', { type: ButtonType.Normal, stateEffect: false })
            .layoutWeight(1).height(48).borderRadius(14).fontSize(14).fontWeight(FontWeight.Medium)
            .fontColor(readerAppColor(this.scheme === 'night' ? 'TOK_ON_PRIMARY' : 'TOK_INK', this.scheme))
            .mangaPress(this.buttonMotion('ink'))
            .attributeModifier(this.buttonFeedback('ink',
              readerAppColor(this.scheme === 'night' ? 'TOK_READ_PRIMARY' : 'TOK_SURFACE_FIELD', this.scheme), 14))
            .accessibilitySelected(this.scheme === 'night')
            .onClick((): void => {
              void ReaderThemeHost.selectManga('night', (): boolean => this.current()).catch((): void => { /* Theme selection best effort */ });
              void this.settingsGateway?.updateMangaPreferences({ mangaBackground: 'ink' }).catch((): void => { /* Persist ink background */ });
            });
        }.width('100%');
      }.width('100%');

      Row({ space: 10 }) {
        Text('常驻左下角页码').fontSize(14).lineHeight('19fp').fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor('TOK_INK', this.scheme)).layoutWeight(1);
        ReaderToggle({
          value: this.showPageNumbers,
          accessibilityLabel: '常驻左下角页码',
          inputIdentity: 'reader-manga-page-numbers',
          onToggle: (enabled: boolean): void => {
            if (!this.canAct()) return;
            this.showPageNumbers = enabled;
            void this.settingsGateway?.updateMangaPreferences({ mangaPageNumbers: enabled }).catch((): void => { /* Persist page badge toggle */ });
          },
        });
      }
        .width('100%').height(48).padding({ left: 14, right: 12 }).borderRadius(14)
        .backgroundColor(readerAppColor('TOK_SURFACE_FIELD', this.scheme));

      Button('恢复默认设置', { type: ButtonType.Normal, stateEffect: false })
        .width('100%').height(42).borderRadius(21)
        .fontSize(13.5).fontWeight(FontWeight.Medium)
        .fontColor(readerAppColor('TOK_INK', this.scheme))
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
        .responseRegion(readerUnionTouchRegion('100%', 42))
        .mangaPress(this.buttonMotion('defaults'))
        .attributeModifier(this.buttonFeedback('defaults', readerAppColor('TOK_SURFACE_FIELD', this.scheme), 21))
        .onClick((): void => {
          this.horizontal = false;
          this.fitMode = 'source';
          this.fit = false;
          this.showPageNumbers = true;
          void this.settingsGateway?.updateMangaPreferences({
            mangaDirection: 'vertical',
            mangaFit: 'source',
            mangaPageNumbers: true,
          }).catch((): void => { /* Reset manga prefs best-effort */ });
        });
    }.width('100%').padding({ left: 16, right: 16, bottom: 20 });
  }

  @Builder private topBarBack() {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      ReaderSymbolIcon({
        symbol: readerUiSymbol('back'), iconSize: 22, iconColor: this.ink(),
      });
    }.mangaPress(this.buttonMotion('back'))
      .attributeModifier(this.buttonFeedback('back', Color.Transparent, 18))
      .width(36).height(44).padding(0)
      .responseRegion({ x: -8, y: 0, width: 44, height: 44 })
      .accessibilityText('退出阅读，返回上一页').onClick((): void => { void this.exit(); });
  }

  @Builder private topBarActions() {
    Row({ space: 6 }) {
      Button({ type: ButtonType.Normal, stateEffect: false }) {
        Row({ space: 4 }) {
          ReaderSymbolIcon({
            symbol: readerUiSymbol('switchHorizontal'), iconSize: 13, iconColor: this.ink(),
          });
          Text('换源').fontFamily(TYPE_READER_CONTROL_SOURCE_ACTION.fontFamily)
            .fontWeight(TYPE_READER_CONTROL_SOURCE_ACTION.fontWeight).fontSize(TYPE_READER_CONTROL_SOURCE_ACTION.fontSizeFp)
            .lineHeight(`${TYPE_READER_CONTROL_SOURCE_ACTION.lineHeightFp}fp`).fontColor(this.ink());
        }.alignItems(VerticalAlign.Center);
      }.constraintSize({ minWidth: 48 }).height(32).padding({ left: 8, right: 10 }).borderRadius(16)
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
        .responseRegion(readerUnionTouchRegion('100%', 32))
        .mangaPress(this.buttonMotion('source'))
        .attributeModifier(this.buttonFeedback('source', readerAppColor('TOK_SURFACE_FIELD', this.scheme), 16))
        .id(sourceSwitchTriggerFocusId(this.sourceId, this.bookId, 'manga-source')).accessibilityText('换源')
        .onClick((): void => { void this.act((): void => this.onSwitchSource(sourceSwitchTriggerFocusId(this.sourceId, this.bookId, 'manga-source'))); });
      Button({ type: ButtonType.Circle, stateEffect: false }) {
        ReaderSymbolIcon({
          symbol: readerMoreSymbol(isReaderNativeChromeStyle(this.navigationAppearance)), iconSize: 18,
          iconColor: this.more ? readerAppColor('TOK_READ_PRIMARY', this.scheme) : this.ink(),
          presentation: readerMorePresentation(isReaderNativeChromeStyle(this.navigationAppearance)),
        });
      }.width(32).height(32).padding(0).borderRadius(16)
        .responseRegion(readerUnionTouchRegion(32, 32))
        .mangaPress(this.buttonMotion('more'))
        .attributeModifier(this.buttonFeedback('more',
          this.more ? readerAppColor('TOK_READ_ACTIVE_SOFT', this.scheme) : Color.Transparent, 16))
        .accessibilityText('更多').accessibilitySelected(this.more)
        .onClick((): void => { if (this.canAct()) this.more = !this.more; });
    }.alignItems(VerticalAlign.Center);
  }

  @Builder private downloadPopup() {
    ReaderMangaDownloadPopup({ visible: this.downloads, reduceMotion: this.reduceMotion, generation: this.downloadGeneration,
      availableWidth: this.viewportWidth, actions: this.downloadActions, loading: this.downloadLoading,
      directoryRecovery: this.directoryRecovery, recoveryActive: this.canAct(), failureMessage: this.downloadError,
      onOpen: (): void => { void this.loadDownloads(); },
      onClosed: (generation: number): void => { if (generation === this.downloadGeneration) this.downloads = false; },
      onRetry: (generation: number): void => { if (generation === this.downloadGeneration) void this.loadDownloads(this.downloadChapter); },
      onAction: (action: MangaDownloadActionId, generation: number): void => {
        if (!this.canAct() || generation !== this.downloadGeneration) return;
        const chapter = this.downloadChapter;
        this.downloads = false; this.downloadGeneration++;
        void this.act((): Promise<void> => this.onDownloadAction(action, chapter), false);
      },
      onReconcileOffline: (generation: number, presentation: string, popup: number): void => {
        if (this.canAct() && popup === this.downloadGeneration) this.onReconcileOffline(generation, presentation);
      },
      onContinueOffline: (generation: number, presentation: string, popup: number): void => {
        if (this.canAct() && popup === this.downloadGeneration) this.onContinueOffline(generation, presentation);
      },
    });
  }

  @Builder private catalogBody() {
    Column({ space: 8 }) {
      Row({ space: 8 }) {
        ReaderSearchField({
          variant: 'readerDirectory',
          mode: 'live',
          compactSheet: true,
          readingPalette: false,
          text: this.query,
          placeholder: '搜索话名或序号…',
          clearable: true,
          submitEnabled: this.canAct() && this.directory,
          onTextChange: (value: string): void => { this.query = value; },
          onSubmit: (): void => {},
        }).layoutWeight(1);
        Button({ type: ButtonType.Normal, stateEffect: false }) {
          Row({ space: 4 }) {
            ReaderSymbolIcon({
              symbol: readerUiSymbol('chevronDown'), iconSize: 12,
              iconColor: readerAppColor(this.ascending ? 'TOK_INK' : 'TOK_PRIMARY_DARK', this.scheme),
            })
              .rotate({ angle: this.ascending ? 0 : 180 })
              .animation(this.reduceMotion ? null : readerMotionAnimateParam('manga.directory.fold', false));
            Text(this.ascending ? '正序' : '倒序')
              .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM).fontWeight(FontWeight.Medium)
              .fontSize(12).lineHeight('16fp')
              .fontColor(readerAppColor(this.ascending ? 'TOK_INK' : 'TOK_PRIMARY_DARK', this.scheme));
          }.alignItems(VerticalAlign.Center);
        }
          .height(36).padding({ left: 12, right: 12 }).borderRadius(18)
          .responseRegion({ x: 0, y: -4, width: '100%', height: 44 })
          .border({ width: TOK_BORDER_W, color: readerAppColor(this.ascending ? 'TOK_LINE' : 'TOK_PRIMARY_BORDER', this.scheme) })
          .mangaPress(this.buttonMotion('sort'))
          .attributeModifier(this.buttonFeedback('sort',
            readerAppColor(this.ascending ? 'TOK_SURFACE_FIELD' : 'TOK_PRIMARY_SOFT', this.scheme), 18))
          .accessibilityText(this.ascending ? '正序排列' : '倒序排列')
          .accessibilitySelected(!this.ascending)
          .onClick((): void => { this.ascending = !this.ascending; });
        if (this.downloadEnabled) {
          Button({ type: ButtonType.Circle, stateEffect: false }) {
            ReaderSymbolIcon({
              symbol: readerUiSymbol('download'), iconSize: 16,
              iconColor: readerAppColor('TOK_INK', this.scheme),
            });
          }
            .width(36).height(36).padding(0).borderRadius(18)
            .responseRegion({ x: -4, y: -4, width: 44, height: 44 })
            .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
            .mangaPress(this.buttonMotion('download'))
            .attributeModifier(this.buttonFeedback('download', readerAppColor('TOK_SURFACE_FIELD', this.scheme), 18))
            .accessibilityText('下载管理')
            .onClick((): void => { void this.loadDownloads(); });
        }
      }.width('100%').padding({ bottom: 6 }).border({ width: { bottom: TOK_BORDER_W }, color: readerAppColor('TOK_LINE', this.scheme) });

      ReaderDirectoryNavigationSurface({
        sourceId: this.sourceId,
        bookId: this.bookId,
        mangaDisplay: true,
        compactSheet: true,
        mangaQuickDisplay: true,
        inputCurrent: (): boolean => this.canAct() && this.directory,
        chapterEntries: this.directoryProjection,
        query: this.query,
        ascending: this.ascending,
        currentChapterIndex: this.revision >= 0 ? (this.controller?.chapter?.chapterIndex ?? this.directoryCurrentChapterIndex) : this.directoryCurrentChapterIndex,
        locateCurrentRevision: this.locate,
        openRevision: this.revision >= 0 ? this.committedChapter : this.committedChapter,
        chapterDownloadEnabled: this.downloadEnabled,
        chapterDownloadActionsEnabled: this.downloadEnabled,
        onDownloadChapter: (index: number): void => { void this.loadDownloads(index); },
        onSelectTarget: (index: number, _offset: number, _scope?: RemoteReadingPositionScope, proof?: ReaderDirectoryTargetProof): void => {
          void this.act((): void => { this.toggleDirectory(); this.onSelectDirectoryTarget(index, proof); });
        },
      }).layoutWeight(1).width('100%');

      Row({ space: 6 }) {
        Button({ type: ButtonType.Normal, stateEffect: false }) {
          Row({ space: 6 }) {
            ReaderSymbolIcon({
              symbol: readerUiSymbol('directory'), iconSize: 14,
              iconColor: readerAppColor('TOK_PRIMARY_DARK', this.scheme),
            });
            Text(`当前话：${this.chapterTitle || '定位当前章节'}`)
              .layoutWeight(1).fontSize(12.5).lineHeight('16fp').fontWeight(FontWeight.Medium)
              .fontColor(readerAppColor('TOK_PRIMARY_DARK', this.scheme))
              .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
          }.width('100%').padding({ left: 10, right: 10 }).alignItems(VerticalAlign.Center);
        }
          .layoutWeight(1).height(38).padding(0).borderRadius(19)
          .responseRegion({ x: 0, y: -3, width: '100%', height: 44 })
          .mangaPress(this.buttonMotion('locate'))
          .attributeModifier(this.buttonFeedback('locate', readerAppColor('TOK_PRIMARY_SOFT', this.scheme), 19))
          .onClick((): void => { this.query = ''; this.locate++; });
      }
        .width('100%').padding(5).borderRadius(24)
        .backgroundColor(readerAppColor('TOK_SURFACE_ELEVATED', this.scheme))
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
        .shadow(readerSurfaceElevation('floating', this.scheme));
    }.width('100%').height('100%').padding({ left: 14, right: 14, bottom: 10 });
  }

  @Builder private catalogHeader() {
    ReaderBoundedSurfaceHeader({
      specId: 'bookshelf-book-action',
      scheme: this.scheme === 'night' ? 'night' : 'day',
      title: '章节目录',
      showCloseButton: true,
      onClose: (): void => this.toggleDirectory(),
    });
  }

  @Builder private catalog() {
    if (this.viewportWidth >= 600) {
      Stack({ alignContent: Alignment.End }) {
        Stack().width('100%').height('100%').attributeModifier(new ReaderModalScrimModifier(defaultNavigationPreferences(),
          this.scheme, readerAppColor(resolveSheetSpec('bookshelf-book-action').hostMaskRole, this.scheme), false))
          .transition(TransitionEffect.OPACITY.animation(readerMotionAnimateParam('app.sheet.scrim', this.reduceMotion)))
          .onClick((): void => this.toggleDirectory());
        Column() {
          this.catalogHeader();
          Column() { this.catalogBody(); }.layoutWeight(1).width('100%');
        }
          .transition(this.drawerTransition())
          .width(336).height('100%').borderRadius({ topLeft: 22, bottomLeft: 22 })
          .backgroundColor(readerAppColor('TOK_PAPER', this.scheme))
          .border({ width: { left: TOK_BORDER_W }, color: readerAppColor('TOK_LINE', this.scheme) })
          .padding({ top: this.insets(this.metrics).top, bottom: this.insets(this.metrics).bottom })
          .onTouch((event: TouchEvent): void => event.stopPropagation());
      }.width('100%').height('100%');
    }
  }

  build() {
    Stack({ alignContent: Alignment.Top }) {
      if (this.geometry(this.revision) !== undefined) {
        ForEach([this.viewportEpoch], (epoch: number): void => {
          this.viewport(epoch);
        }, (epoch: number): string => String(epoch));
      } else {
        ReaderPageState({ loading: this.opening || this.error.length === 0 && this.tileError(this.ordinal(this.revision), 0, this.revision).length === 0,
          message: this.opening ? '正在打开漫画' :
            mangaUserError(this.error || this.tileError(this.ordinal(this.revision), 0, this.revision)),
          actionLabel: '重试', actionEnabled: !this.opening,
          onAction: (): void => {
            if (this.error.length > 0) void this.open();
            else this.retry(this.ordinal(this.revision), 0, this.tileError(this.ordinal(this.revision), 0, this.revision));
          },
        });
      }

      if (this.controls || this.error.length > 0) this.tools();

      if ((this.controls || this.error.length > 0) && !this.directory) {
        Stack({ alignContent: Alignment.Bottom }) {
          this.bottomDock();
        }.width('100%').height('100%').hitTestBehavior(HitTestMode.Transparent);
      } else if (this.showPageNumbers && !this.controls && !this.directory && this.count(this.revision) > 0) {
        Stack({ alignContent: Alignment.BottomStart }) {
          this.pageBadge();
        }.width('100%').height('100%').hitTestBehavior(HitTestMode.Transparent);
      }

      if (this.boundaryPullRatio > 0 && !this.directory) {
        Stack({ alignContent: Alignment.Bottom }) {
          this.boundaryFeedbackBar();
        }.width('100%').height('100%').hitTestBehavior(HitTestMode.None);
      }

      if (this.refreshingChapter) {
        Stack({ alignContent: Alignment.Bottom }) {
          Row({ space: 6 }) {
            Text('正在更新本章').fontSize(12).lineHeight('16fp').fontWeight(FontWeight.Medium)
              .fontColor(readerAppColor('TOK_READ_INK', this.scheme));
          }
            .padding({ left: 14, right: 14, top: 8, bottom: 8 }).borderRadius(18)
            .backgroundColor(readerAppColor('TOK_READ_SURFACE', this.scheme))
            .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
            .transition(this.controlTransition(6, 'message.feedback.enter', 'message.feedback.exit'))
            .margin({ bottom: Math.max(84, this.insets(this.metrics).bottom + 76) });
        }.width('100%').height('100%').hitTestBehavior(HitTestMode.None);
      }

      if (this.recoveryRequired) {
        Stack({ alignContent: Alignment.Top }) {
          Row({ space: 10 }) {
            Text('章节内容已更新，请确认当前位置后继续').layoutWeight(1)
              .fontSize(13).lineHeight('18fp').fontColor(readerAppColor('TOK_INK', this.scheme))
              .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis });
            Button('确认位置', { type: ButtonType.Normal, stateEffect: false }).height(34).padding({ left: 12, right: 12 }).borderRadius(17)
              .fontSize(12.5).fontWeight(FontWeight.Medium)
              .fontColor(readerAppColor('TOK_ON_PRIMARY', this.scheme))
              .responseRegion(readerUnionTouchRegion('100%', 34))
              .mangaPress(this.buttonMotion('confirm', !this.busy))
              .attributeModifier(this.buttonFeedback('confirm', readerAppColor('TOK_READ_PRIMARY', this.scheme), 17, !this.busy))
              .enabled(!this.busy)
              .onClick((): void => { void this.act(async (): Promise<void> => {
                if (this.controller?.replacementRecoveryRequired === true) {
                  await this.controller.confirmReplacement();
                  this.recoveryRequired = this.controller.recoveryRequired;
                  this.resetViewport(this.ordinal(this.revision));
                } else {
                  await this.controller?.selectPage(this.ordinal(this.revision));
                  this.recoveryRequired = this.controller?.recoveryRequired === true;
                }
              }, false); });
          }
            .width('100%').padding(12).borderRadius(14)
            .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
            .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
            .shadow(readerSurfaceElevation('floating', this.scheme))
            .transition(this.controlTransition(-6, 'message.feedback.enter', 'message.feedback.exit'))
            .margin({ top: this.insets(this.metrics).top + 56, left: 12, right: 12 });
        }.width('100%').height('100%').hitTestBehavior(HitTestMode.Transparent);
      }

      if (this.directory) this.catalog();

      if (this.downloadEnabled && this.downloads) this.downloadPopup();

      ReaderBottomSheet({
        visible: this.directory && this.viewportWidth < 600,
        specId: 'bookshelf-book-action',
        scheme: this.scheme,
        reduceMotion: this.reduceMotion,
        nativeId: 'reader-manga-directory-sheet',
        maxSurfaceHeight: Math.max(360, Math.round(this.viewportHeight * 0.78)),
        fillSurfaceHeight: true,
        hasHeader: true,
        scrollable: false,
        header: (): void => { this.catalogHeader(); },
        content: (): void => { this.catalogBody(); },
        onRequestClose: (): void => { this.directory = false; this.syncWindow(); },
      });

      ReaderBottomSheet({
        visible: this.modeSheet,
        specId: 'bookshelf-book-action',
        scheme: this.scheme,
        reduceMotion: this.reduceMotion,
        nativeId: 'reader-manga-mode-sheet',
        hasHeader: true,
        scrollable: false,
        header: (): void => { this.modeSheetHeader(); },
        content: (): void => { this.modeSheetBody(); },
        onRequestClose: (): void => { this.modeSheet = false; this.syncWindow(); },
      });

      ReaderBottomSheet({
        visible: this.settingsSheet,
        specId: 'bookshelf-book-action',
        scheme: this.scheme,
        reduceMotion: this.reduceMotion,
        nativeId: 'reader-manga-settings-sheet',
        hasHeader: true,
        scrollable: false,
        header: (): void => { this.settingsSheetHeader(); },
        content: (): void => { this.settingsSheetBody(); },
        onRequestClose: (): void => { this.settingsSheet = false; this.syncWindow(); },
      });
    }.width('100%').height('100%').backgroundColor(this.paper())
      .onAreaChange((_old: Area, area: Area): void => {
        this.viewportWidth = Math.max(1, readerPageAreaLength(area.width));
        this.viewportHeight = Math.max(1, readerPageAreaLength(area.height));
      });
  }
}
