import { FrameCallback } from '@kit.ArkUI';
import { mangaTileDisplayHeight } from '../../../common/reading/MangaTileGeometry';
import inputMethod from '@ohos.inputMethod';
import { common } from '@kit.AbilityKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { errorMessageOf, isLoginCancelledError } from '../../../common/ErrorMessage';
import type { ChapterPayDecision } from '../../../common/reading/ChapterPayActionPolicy';
import type { ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import { isReaderNativeChromeStyle, resolveReaderModalScrimColor, type ReaderCustomSurfacePaint, type ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import { acquireAppOverlayChrome, type ReaderOverlayChromeLease } from '../../../common/ReaderOverlayChromePort';
import { readerMorePresentation, type ReaderUiSymbolKind } from '../../../ui/foundation/ReaderUiSymbolCatalog';
import type { ReaderExitRequest } from '../../reading/presentation/ReadingEntryPresentation';
import { ReaderDirectoryNavigationSurface } from '../../reading/ui/ReaderDirectoryNavigationSurface';
import { EMPTY_READING_DIRECTORY_RECOVERY, type ReadingDirectoryRecovery } from '../../reading/presentation/ReadingDirectoryRecovery';
import { ReaderWindowCoordinator, ReaderWindowChromeStyle, ReaderWindowPolicy, ReaderWindowPolicyOwner } from '../../../app/ReaderWindowCoordinator';
import { ReaderThemeHost, type ReaderMangaThemeRollback } from '../../../app/ReaderThemeHost';
import type { ReaderMangaPreferences, ReaderSettingsGateway } from '../../reading/application/ReaderSettingsGateway';
import type { ReaderSettingsSnapshot } from '../../../common/reading/ReaderSettingsState';
import { ReadingSessionGateway } from '../../reading/application/ReadingSessionGateway';
import { readingImageResourcesOf, type RemoteReadingBookSeed, type RemoteReadingSession }
  from '../../../common/reading/ReadingFlowTypes';
import { readerBrightnessControlPercent, readerBrightnessWindowValue } from '../../../common/reading/ReaderBrightnessCurve';
import type { MangaManifestPage, MangaResourceRequest } from '../../../common/MangaContracts';
import { ReaderDocumentSaveHost, type ReaderDocumentSaveResult } from '../../reading/application/ReadingPlatformBridge';
import type { ReadingGatewayRuntime } from '../../reading/application/ReadingGatewayRuntime';
import { MangaBookPresentation } from '../../../common/MangaBookPresentation';
import type { MangaDownloadAction, MangaDownloadActionId } from '../../../common/MangaDownloadContracts';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import { sourceSwitchTriggerFocusId } from '../../../common/SourceSwitchSurfaceLifecycle';
import { ReaderReadingTopBar, readerReadingTopBarHeight } from '../../../ui/chrome/ReaderReadingTopBar';
import { ReaderSearchField } from '../../../ui/controls/ReaderSearchField';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { readerMoreSymbol, readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { READER_FONT_NOTO_SANS_SC_UI_BOLD, READER_FONT_NOTO_SANS_SC_UI_MEDIUM } from '../../../ui/foundation/ReaderFontFamilies';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerPressAnimation, readerPressOpacity, readerPressScale, readerPressTarget, ReaderPressTarget }
  from '../../../ui/foundation/ReaderPressMotion';
import { readerUnionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { readerMotionAnimateParam, readerMotionReducedFadeParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { TYPE_READER_CONTROL_SOURCE_ACTION } from '../../../ui/foundation/ReaderTypography';
import { readerInteractiveSafeInsets, type ReaderInsetsVp } from '../../../ui/foundation/ReaderWindowMetrics';
import { readerReadableFontScale, readerScaledBarHeight, readerScaledControlHeight } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { consumeReaderControlKeyboardBack } from '../../../ui/foundation/ReaderKeyboardBack';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { ReaderBottomSheet } from '../../../ui/surfaces/ReaderBottomSheet';
import { ReaderBoundedSurfaceHeader } from '../../../ui/surfaces/ReaderBoundedSurfaceHeader';
import { readerUiScrimmedStatusChrome } from '../../../ui/surfaces/ReaderOverlayChromeHelper';
import { defaultNavigationPreferences, readerCustomSurfacePaint, ReaderModalScrimModifier } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { READER_EFFECT_SYS_OPTIONS, readerFloatingHudShadow, readerFrostedPanelMaterial, readerFrostedSheetMaterial,
  readerFrostedSurfaceElevation, readerSurfaceElevation, readerSurfaceLayerSpec, resolveSheetSpec } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { MangaSessionController, MangaSessionGateway, mangaErrorCodeOf, mangaTileNonRetryable, mangaUserError, type MangaMaterializationToken, type MangaPageGeometry, type MangaTileRequest } from '../application/MangaSession';
import type { RemoteReadingPositionScope } from '../../../common/reading/RemoteReadingPositionMigration';
import {
  clampMangaPanAxis,
  clampMangaZoom,
  MangaScreenAwakeController,
  resolveMangaAdjacentChapterInfo,
  resolveMangaChapterStepAvailability,
  resolveMangaAnchorScrollOffset,
  resolveMangaBackAction,
  resolveMangaBottomDockMaxHeight,
  resolveMangaBoundaryPageIndex,
  resolveMangaBoundaryPullDirection,
  resolveMangaBoundaryPullOffset,
  resolveMangaBoundaryPullRatio,
  resolveMangaBoundaryPullThreshold,
  resolveMangaBoundaryTurnDirection,
  resolveMangaContinuousActivePage,
  formatMangaTileFailureIdentity,
  isMangaHorizontalDominantSwipe,
  isMangaTileFailureCurrent,
  resolveMangaRetryTargetTile,
  resolveVisibleMangaFailedTiles,
  shouldClearMangaExplicitContinuousPage,
  resolveMangaContinuousAnchorY,
  resolveMangaContinuousRelayoutRange,
  resolveMangaContinuousTileWindow,
  resolveMangaDockWidth,
  resolveEffectiveMangaFit,
  resolveMangaFeedbackBottomMargin,
  resolveMangaLoginRetryRecovery,
  resolveMangaMoreMenuMaxHeight,
  resolveMangaPageIndicator,
  resolveMangaRecoveryBannerTop,
  resolveMangaScaledContentSize,
  type MangaAdjacentChapterInfo,
  type MangaCatalogEntryItem,
  type MangaContinuousRelayoutRange,
  type MangaContinuousTileRowInput,
  type MangaScaledContentSize,
  resolveMangaSliderPageIndex,
  resolveMangaToolsPadding,
  resolveMangaUnknownRowHeight,
  resolveMangaVisibleTileWindow,
  type MangaChapterStepAvailability,
  type MangaPageIndicatorState,
} from '../presentation/MangaControlPolicy';
import { publishMangaPresentationRevision } from '../presentation/MangaSourceSwitchPresentation';
import {
  MangaReadingPreferencesCoordinator,
  coordinateMangaBackgroundSelection,
  readConfirmedGatewaySettings,
  type MangaReadingPreferencesView,
} from '../presentation/MangaPreferencesSyncPolicy';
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

type MangaActionErrorScope = 'tile' | 'chapterRefresh';
interface MangaPaint { manifest: string; page: number; region: number; uri: string; }
interface MangaMoreMenuRowInput { symbol: ReaderUiSymbolKind; label: string; enabled: boolean; action: () => void; key?: string; }
interface MangaDockFooterButtonInput { symbol: ReaderUiSymbolKind; label: string; action: () => void; }
interface MangaDownloadPopupInput { visible: boolean; }
interface MangaViewportOffset { page: number; x: number; y: number; }
interface MangaContinuousRow {
  key: string;
  epoch: number;
  page: number;
  region: number;
  geometryWidth: number;
  geometryHeight: number;
  geometryTileHeight: number;
  geometryKnown: boolean;
}
class MangaFrameCallback extends FrameCallback {
  private readonly action: () => void;
  constructor(action: () => void) {
    super();
    this.action = action;
  }
  onFrame(_time: number): void { this.action(); }
  onIdle(_remaining: number): void {}
}
interface MangaAdjacentPaint { previous: MangaSessionController; position: MangaViewportOffset;
  candidate: MangaSessionController; gateway: MangaSessionGateway; token: MangaMaterializationToken; timer: number; closing: boolean;
  tokenSettled?: boolean; candidateClosed?: boolean; }
interface MangaTileKey { page: number; region: number; }

@Component
struct MangaTileItem {
  @Prop page: number = 0;
  @Prop region: number = 0;
  @Prop epoch: number = 0;
  @Prop geometryWidth: number = 1;
  @Prop geometryHeight: number = 1;
  @Prop geometryTileHeight: number = 1;
  @Prop geometryKnown: boolean = true;
  @Link revision: number;
  @Link zoom: number;
  @Link panX: number;
  @Link fit: boolean;
  @Link viewportWidth: number;
  @Link viewportHeight: number;
  @Link failedTileKeys: string[];
  readTileUri: (page: number, region: number, revision: number) => string = (): string => '';
  readTileError: (page: number, region: number, revision: number) => string = (): string => '';
  isTileFailed: (page: number, region: number, revision: number) => boolean = (): boolean => false;
  requiresLogin: (code: string) => boolean = (): boolean => false;
  onTilePaint: (page: number, region: number, uri: string, epoch: number) => void = (): void => {};
  onTileImageError: (page: number, region: number, uri: string, epoch: number) => void = (): void => {};
  onRetryTile: (page: number, region: number, code: string) => void = (): void => {};

  private computedSize(): MangaScaledContentSize {
    return resolveMangaScaledContentSize(
      this.geometryWidth,
      this.geometryHeight,
      this.viewportWidth,
      this.viewportHeight,
      this.fit,
      this.zoom,
    );
  }

  private computedHeight(): number {
    if (!this.geometryKnown) {
      return resolveMangaUnknownRowHeight(this.viewportWidth, this.viewportHeight);
    }
    return mangaTileDisplayHeight(this.geometryHeight, this.geometryTileHeight, this.region, this.computedSize().height);
  }

  private tileKey(): string {
    return `${this.page}:${this.region}`;
  }

  build() {
    Stack({ alignContent: Alignment.Center }) {
      if (this.readTileUri(this.page, this.region, this.revision).length > 0 &&
        !(this.failedTileKeys.includes(this.tileKey()) && this.isTileFailed(this.page, this.region, this.revision))) {
        ForEach([this.readTileUri(this.page, this.region, this.revision)], (uri: string): void => {
          Image(uri)
            .width(this.computedSize().width)
            .height(this.computedHeight())
            .objectFit(ImageFit.Fill)
            .translate({ x: this.panX })
            .onComplete((): void => this.onTilePaint(this.page, this.region, uri, this.epoch))
            .onError((): void => this.onTileImageError(this.page, this.region, uri, this.epoch));
        }, (uri: string): string => uri);
      } else {
        ReaderPageState({
          loading: this.readTileError(this.page, this.region, this.revision).length === 0,
          message: this.readTileError(this.page, this.region, this.revision).length === 0 ? '正在加载图片' :
            mangaUserError(this.readTileError(this.page, this.region, this.revision)),
          actionLabel: this.requiresLogin(this.readTileError(this.page, this.region, this.revision)) ? '登录书源' :
            (mangaTileNonRetryable(this.readTileError(this.page, this.region, this.revision)) ? '' : '重试'),
          actionEnabled: this.readTileError(this.page, this.region, this.revision).length > 0 &&
            (this.requiresLogin(this.readTileError(this.page, this.region, this.revision)) ||
              !mangaTileNonRetryable(this.readTileError(this.page, this.region, this.revision))),
          onAction: (): void => this.onRetryTile(this.page, this.region, this.readTileError(this.page, this.region, this.revision)),
        });
      }
    }.width('100%').height(this.computedHeight()).clip(true);
  }
}

interface MangaPendingFactsRange {
  controller: MangaSessionController;
  startPage: number;
  count: number;
  generation: number;
  epoch: number;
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
  onOpenDownloads?: () => void = undefined;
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
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @State private revision: number = 0;
  @State private opening: boolean = true;
  @State private busy: boolean = false;
  @State private error: string = '';
  @State private actionError: string = '';
  private actionErrorScope: MangaActionErrorScope = 'tile';
  @State private activePress: ReaderPressTarget | undefined = undefined;
  @State private controls: boolean = false;
  @State private more: boolean = false;
  @State @Watch('syncSheetMounts') private modeSheet: boolean = false;
  @State @Watch('syncSheetMounts') private settingsSheet: boolean = false;
  @State @Watch('syncSheetMounts') private replacementTargetSheet: boolean = false;
  @State private directorySheetMounted: boolean = false;
  @State private modeSheetMounted: boolean = false;
  @State private settingsSheetMounted: boolean = false;
  @State private replacementTargetSheetMounted: boolean = false;
  @State private chapterTitle: string = '';
  @State private horizontal: boolean = false;
  @State private fit: boolean = false;
  @State private fitMode: 'source' | 'width' | 'contain' = 'source';
  @State private showPageNumbers: boolean = true;
  @State private refreshingChapter: boolean = false;
  @State private boundaryPullRatio: number = 0;
  @State private boundaryPullDir: number = 0;
  @State private boundaryPullOffsetVp: number = 0;
  @State private sliderPreviewPage: number = -1;
  @State private bottomDockHeight: number = 0;
  @State private viewportWidth: number = 1;
  @State private viewportHeight: number = 1;
  @State @Watch('syncSheetMounts') private directory: boolean = false;
  @State private directoryDismissRevision: number = 0;
  @State private query: string = '';
  @State private ascending: boolean = true;
  @State private locate: number = 0;
  @State private downloads: boolean = false;
  @State private downloadGeneration: number = 0;
  @State private downloadChapter: number | undefined = undefined;
  @State private downloadActions: MangaDownloadAction[] = [];
  @State private downloadLoading: boolean = false;
  @State private downloadError: string = '';
  @State private failedTileKeys: string[] = [];
  @State private zoom: number = 1;
  @State private panX: number = 0;
  @State private viewportEpoch: number = 0;
  @State private recoveryRequired: boolean = false;
  @State private savingPageImage: boolean = false;
  @State private brightnessPercent: number = 50;
  @State private automaticBrightness: boolean = true;
  private brightnessOwner: number = 0;
  private brightnessGeneration: number = 0;
  private pinchStartZoom: number = 1;
  private panStartX: number = 0;
  private panMoved: boolean = false;
  private pinching: boolean = false;
  private panActive: boolean = false;
  private sawPinch: boolean = false;
  private lastGestureDragEndMs: number = 0;
  private readonly scroller: Scroller = new Scroller();
  private readonly directoryScroller: Scroller = new Scroller();
  private controller: MangaSessionController | undefined;
  private generation: number = 0;
  private mounted: boolean = false;
  private exiting: boolean = false;
  private ownsChrome: boolean = false;
  private windowPolicyOwner: ReaderWindowPolicyOwner | undefined = undefined;
  private catalogChromeLease: ReaderOverlayChromeLease | undefined = undefined;
  private catalogChromeKey: string = '';
  private readonly screenAwake: MangaScreenAwakeController = new MangaScreenAwakeController();
  private readonly prefsCoordinator: MangaReadingPreferencesCoordinator = new MangaReadingPreferencesCoordinator();
  private readonly transientFeedback: ReaderTransientFeedback = new ReaderTransientFeedback();
  private withdraw: (() => void) | undefined;
  private painted: MangaPaint | undefined;
  private readonly paintedRegions: Map<string, string> = new Map<string, string>();
  private anchor: MangaViewportOffset = { page: 0, x: 0, y: 0 };
  private restore: MangaViewportOffset | undefined;
  private pendingAnchorRestore: MangaViewportOffset | undefined;
  private anchorLayoutKey: string = '';
  private anchorRestoreGeneration: number = 0;
  private boundaryDirection: number = 0;
  private boundaryDistance: number = 0;
  private boundaryDistanceY: number = 0;
  private adjacent: MangaAdjacentPaint | undefined;
  private committedChapter: string = '';
  private readonly activeTiles: Set<string> = new Set<string>();
  private readonly continuousDataSource: ReaderArrayDataSource<MangaContinuousRow> = new ReaderArrayDataSource<MangaContinuousRow>();
  private continuousRows: MangaContinuousRow[] = [];
  private firstVisibleRowIndex: number = 0;
  private lastVisibleRowIndex: number = 0;
  private firstVisiblePage: number = 0;
  private lastVisiblePage: number = 0;
  private explicitContinuousPage: number | undefined = undefined;
  private explicitContinuousScrollY: number | undefined = undefined;
  private pendingContinuousSavePage: number | undefined = undefined;
  private knownGeometryCount: number = 0;
  private ensuringFactsController: MangaSessionController | undefined = undefined;
  private pendingFactsRange: MangaPendingFactsRange | undefined = undefined;
  private failedTileIdentities: Map<string, string> = new Map<string, string>();

  aboutToAppear(): void {
    this.mounted = true;
    this.windowPolicyOwner = new ReaderWindowPolicyOwner((): boolean =>
      this.mounted && this.isReaderIdentityCurrent() && this.foreground && this.windowChromeActive);
    this.prefsCoordinator.syncFromGateway(this.readConfirmedSettingsSnapshot());
    this.applyMangaPreferencesView(this.prefsCoordinator.currentView());
    const gateway = this.settingsGateway;
    if (gateway !== undefined) {
      void this.prefsCoordinator.syncWhenReady(
        gateway,
        this.preferenceSurfaceOwner(gateway),
        (): 'width' | 'contain' | undefined => this.controller?.displayHints()?.fit,
        (view: MangaReadingPreferencesView): void => this.applyMangaPreferencesView(view),
      ).catch((error: Error): void => {
        hilog.warn(0x5244, 'Reader', 'Manga settings sync warning: %{private}s', error.message);
      });
    }
    this.withdraw = this.onExitRequestHandler((intent?: 'navigation'): void => { void this.exit(intent); });
    this.syncWindow();
    void this.open();
  }

  aboutToDisappear(): void {
    this.activePress = undefined;
    this.sliderPreviewPage = -1;
    this.mounted = false; this.generation++;
    this.directorySheetMounted = false;
    this.modeSheetMounted = false;
    this.settingsSheetMounted = false;
    this.replacementTargetSheetMounted = false;
    this.savingPageImage = false;
    this.releaseBrightness();
    this.prefsCoordinator.reset();
    this.screenAwake.release();
    this.transientFeedback.reset();
    this.releaseCatalogChrome();
    this.withdraw?.();
    const adjacent = this.adjacent;
    if (adjacent !== undefined) {
      clearTimeout(adjacent.timer);
      void this.retireAdjacent(adjacent, false);
      this.controller = adjacent.previous;
    }
    if (this.ownsChrome && this.isReaderIdentityCurrent()) {
      ReaderWindowCoordinator.requestAppChrome();
      void ReaderWindowCoordinator.requestAppWindowPolicy(this.windowPolicyOwner).catch((): void => {});
    }
    this.windowPolicyOwner = undefined;
    if (this.controller !== undefined) this.controller.onChange = undefined;
    const retain = this.retainPreparationOnDisappear();
    void this.controller?.close(retain ? 'chapter' : 'exit', true).catch((): void => {});
    if (!retain) this.runtime?.mangaProbes?.network?.finish(this.sourceId, this.bookId);
  }

  private current(generation: number = this.generation): boolean {
    return this.mounted && generation === this.generation && this.isReaderIdentityCurrent();
  }

  private canAct(): boolean {
    return this.current() && !this.exiting && this.foreground && !this.interactionBlocked && (this.inputCurrent?.() ?? true);
  }

  private paper(): string { return readerAppColor('TOK_PAPER', this.scheme); }
  private ink(): string { return readerAppColor('TOK_MESSAGE_INK', this.scheme); }
  private insets(_revision: number): ReaderInsetsVp { return readerInteractiveSafeInsets(ReaderWindowCoordinator.metrics()); }
  private fontScale(): number { return readerReadableFontScale(this.systemFontScale); }
  private scaledTopBarHeight(): number {
    return readerReadingTopBarHeight(this.getUIContext(), 'manga', 54, this.systemFontScale);
  }
  private dismissDirectorySearch(): void {
    this.directoryDismissRevision += 1;
    try {
      void inputMethod.getController().hideTextInput().catch((): void => {});
    } catch (_error) {
      // Ignore detached inputMethod controller on teardown.
    }
  }
  private releaseCatalogChrome(): void {
    const lease = this.catalogChromeLease;
    this.catalogChromeKey = '';
    this.catalogChromeLease = undefined;
    lease?.release();
  }
  private syncCatalogChrome(): void {
    const active = this.current() && this.foreground && this.windowChromeActive &&
      !this.windowChromeOverlayActive && this.directory && this.viewportWidth >= 600;
    const key = active ? `${this.scheme}:${this.navigationAppearance.override}:${this.navigationAppearance.renderMode}` : '';
    if (key === this.catalogChromeKey && (key.length === 0 || this.catalogChromeLease?.isActive())) return;
    const previous = this.catalogChromeLease;
    this.catalogChromeKey = key;
    this.catalogChromeLease = undefined;
    if (active) {
      const scrimColor = resolveReaderModalScrimColor(this.navigationAppearance, this.scheme,
        readerAppColor(resolveSheetSpec('bookshelf-book-action').hostMaskRole, this.scheme), false, false, false, false);
      this.catalogChromeLease = acquireAppOverlayChrome(
        `manga-catalog:${this.sourceId}:${this.bookId}`,
        readerUiScrimmedStatusChrome(this.scheme, scrimColor),
        {
          owner: 'manga-catalog-drawer',
          mountId: `${this.sourceId}:${this.bookId}`,
          accepts: (): boolean => this.current() && this.foreground && this.windowChromeActive &&
            !this.windowChromeOverlayActive && this.directory && this.viewportWidth >= 600,
        },
      );
    }
    previous?.release();
  }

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

  private isWindowPolicyActive(): boolean {
    return this.current() && this.foreground && this.windowChromeActive;
  }

  private onScreenAwakeExpired(): void {
    if (!this.isWindowPolicyActive()) return;
    this.syncWindow();
  }

  private rearmScreenAwake(): void {
    if (!this.isWindowPolicyActive()) return;
    const settings = this.settingsGateway?.current();
    const wasOn = this.screenAwake.isKeepScreenOn();
    const isOn = this.screenAwake.rearm(settings?.screenTimeout, true, (): void => {
      this.onScreenAwakeExpired();
    });
    if (isOn !== wasOn) this.syncWindow();
  }

  private isChromeVisible(): boolean {
    return this.controls || this.more || this.directory || this.downloads || this.modeSheet || this.settingsSheet ||
      this.replacementTargetSheet || this.opening || this.error.length > 0 || this.windowChromeOverlayActive;
  }

  private resetGesture(_reason: string): void {
    this.pinching = false;
    this.panActive = false;
    this.sawPinch = false;
    this.panMoved = false;
    this.boundaryDirection = 0;
    this.boundaryDistance = 0;
    this.boundaryDistanceY = 0;
    this.resetBoundaryPull(false);
  }

  private syncWindow(): void {
    if (!this.foreground || this.interactionBlocked || !this.windowChromeActive) {
      this.activePress = undefined;
      this.resetGesture('inactive');
    }
    if (!this.current()) {
      this.resetGesture('disposed');
      this.screenAwake.release();
      this.releaseCatalogChrome();
      this.releaseBrightness();
      return;
    }
    this.syncMangaSettingsFromGateway();
    if (!this.windowChromeActive) {
      this.screenAwake.release();
      this.releaseCatalogChrome();
      this.releaseBrightness();
      if (!this.ownsChrome) return;
      this.ownsChrome = false;
      ReaderWindowCoordinator.requestAppChrome();
      void ReaderWindowCoordinator.requestAppWindowPolicy(this.windowPolicyOwner).catch((): void => {});
      return;
    }
    if (!this.foreground) {
      this.screenAwake.release();
      this.releaseCatalogChrome();
      this.releaseBrightness();
      if (this.ownsChrome && this.windowPolicyOwner !== undefined) {
        void ReaderWindowCoordinator.requestAppWindowPolicy(this.windowPolicyOwner).catch((): void => {});
      }
      return;
    }
    this.restoreBrightness();
    this.ownsChrome = true;
    const settings = this.settingsGateway?.current();
    const chrome = this.isChromeVisible();
    const style = new ReaderWindowChromeStyle(this.paper(), this.scheme === 'night' ? 'light' : 'dark', this.ink(), '', false);
    style.navigationUnderlayColor = this.paper();
    style.navigationContentColor = this.ink();
    if (this.windowChromeOverlayActive) ReaderWindowCoordinator.requestOverlayChrome(style);
    else ReaderWindowCoordinator.requestReaderChrome(style);
    this.syncCatalogChrome();
    const orientation = settings?.screenDirection ?? 'system';
    const keepScreenOn = this.screenAwake.sync(settings?.screenTimeout, true, (): void => {
      this.onScreenAwakeExpired();
    });
    const extendIntoCutout = settings?.extendIntoCutout ?? false;
    void ReaderWindowCoordinator.requestReaderWindowPolicy(
      new ReaderWindowPolicy(orientation, keepScreenOn, !chrome, !chrome, extendIntoCutout),
      this.windowPolicyOwner,
    ).catch((): void => {});
  }

  private async open(): Promise<void> {
    if (this.runtime === undefined || !this.current()) { this.fail('MANGA_RESOURCE_HOST_UNAVAILABLE'); return; }
    this.syncMangaSettingsFromGateway();
    this.opening = true;
    this.error = '';
    this.actionError = '';
    this.actionErrorScope = 'tile';
    this.controls = false;
    this.replacementTargetSheet = false;
    this.sliderPreviewPage = -1;
    this.recoveryRequired = false;
    this.ensuringFactsController = undefined;
    this.pendingFactsRange = undefined;
    this.resetBoundaryPull(false);
    const generation = ++this.generation;
    await this.controller?.close('chapter').catch((): void => {});
    const current = (): boolean => this.current(generation);
    if (!current()) return;
    const controller = new MangaSessionController(this.runtime);
    this.controller = controller;
    this.attachControllerOnChange(controller, current);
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
      if (current()) this.fail(mangaErrorCodeOf(error));
    } finally {
      if (current()) { this.opening = false; this.revision++; this.syncWindow(); }
    }
  }

  private resetZoom(): void {
    this.zoom = 1;
    this.panX = 0;
  }

  private effectiveFit(): boolean {
    return resolveEffectiveMangaFit(this.fitMode, this.controller?.displayHints()) === 'contain';
  }

  private syncEffectiveFit(): boolean {
    const fit = this.effectiveFit();
    if (this.fit === fit) return false;
    this.fit = fit;
    return true;
  }

  private clampPan(rawX: number): void {
    const geometry = this.geometry(this.revision);
    const scaled = resolveMangaScaledContentSize(
      geometry?.width ?? this.viewportWidth,
      geometry?.height ?? this.viewportHeight,
      this.viewportWidth,
      this.viewportHeight,
      this.effectiveFit(),
      this.zoom,
    );
    this.panX = clampMangaPanAxis(rawX, this.zoom, this.viewportWidth, scaled.width);
  }

  private resetViewport(page: number, x: number = 0, y: number = 0): void {
    this.syncEffectiveFit();
    this.syncMangaSettingsFromGateway();
    this.zoom = 1;
    this.panX = 0;
    this.sliderPreviewPage = -1;
    this.error = '';
    this.actionError = '';
    this.actionErrorScope = 'tile';
    this.replacementTargetSheet = false;
    this.boundaryPullRatio = 0;
    this.boundaryPullDir = 0;
    this.boundaryPullOffsetVp = 0;
    this.anchor = { page, x, y };
    this.restore = this.anchor;
    this.pendingAnchorRestore = this.anchor;
    this.anchorLayoutKey = this.currentLayoutKey();
    this.anchorRestoreGeneration++;
    this.painted = undefined;
    this.paintedRegions.clear();
    this.activeTiles.clear();
    this.failedTileKeys = [];
    this.failedTileIdentities.clear();
    this.firstVisibleRowIndex = 0;
    this.lastVisibleRowIndex = 0;
    this.firstVisiblePage = page;
    this.lastVisiblePage = page;
    this.explicitContinuousPage = !this.horizontal ? page : undefined;
    this.explicitContinuousScrollY = undefined;
    this.pendingContinuousSavePage = undefined;
    this.recoveryRequired = this.controller?.recoveryRequired === true;
    this.viewportEpoch++;
    this.syncContinuousRows();
    this.revision++;
  }

  private usesContinuousFlow(): boolean {
    return !this.horizontal && this.adjacent === undefined;
  }

  private currentLayoutKey(): string {
    return `${Math.round(this.viewportWidth * 10)}x${Math.round(this.viewportHeight * 10)}:${this.effectiveFit() ? 1 : 0}:${Math.round(this.zoom * 1000)}`;
  }

  private tileKeyOf(page: number, region: number): string {
    return `${page}:${region}`;
  }

  private parseTileKey(key: string): MangaTileKey | undefined {
    const sep = key.indexOf(':');
    if (sep <= 0) return undefined;
    const page = Number.parseInt(key.slice(0, sep), 10);
    const region = Number.parseInt(key.slice(sep + 1), 10);
    if (!Number.isFinite(page) || !Number.isFinite(region)) return undefined;
    return { page, region };
  }

  private unknownRowHeight(): number {
    return resolveMangaUnknownRowHeight(this.viewportWidth, this.viewportHeight);
  }

  private attachControllerOnChange(controller: MangaSessionController, isCurrent: () => boolean): void {
    controller.onChange = (): void => {
      if (!isCurrent() || this.controller !== controller) return;
      this.recoveryRequired = controller.recoveryRequired;
      const prevKnown = this.knownGeometryCount;
      const prevRows = this.continuousRows;
      const prevFirst = this.firstVisibleRowIndex;
      const prevLast = this.lastVisibleRowIndex;
      this.syncContinuousRows();
      this.revision++;
      if (this.usesContinuousFlow() && this.knownGeometryCount > prevKnown && this.restore === undefined) {
        const pending = this.pendingAnchorRestore;
        const range = resolveMangaContinuousRelayoutRange({
          previousRows: prevRows,
          nextRows: this.continuousRows,
          firstVisibleRowIndex: prevFirst,
          lastVisibleRowIndex: prevLast,
          fallbackPage: this.firstVisiblePage,
          pendingRestorePage: pending?.page,
          pendingRestoreRowIndex: pending !== undefined ? this.rowIndexForAnchor(pending.page, pending.y) : undefined,
        });
        this.firstVisibleRowIndex = range.firstRow;
        this.lastVisibleRowIndex = range.lastRow;
        this.refreshTileResolution();
      }
    };
  }

  private hasViewportGeometry(revision: number): boolean {
    if (this.usesContinuousFlow() && this.knownGeometryCount > 0 && this.continuousRows.length > 0) {
      return true;
    }
    return this.geometry(revision) !== undefined;
  }

  private rowDisplayHeight(row: MangaContinuousRow): number {
    if (!row.geometryKnown) return this.unknownRowHeight();
    const scaled = resolveMangaScaledContentSize(
      row.geometryWidth,
      row.geometryHeight,
      this.viewportWidth,
      this.viewportHeight,
      this.effectiveFit(),
      this.zoom,
    );
    return mangaTileDisplayHeight(row.geometryHeight, row.geometryTileHeight, row.region, scaled.height);
  }

  private pageStartOffsetVp(targetPage: number): number {
    let offset = 0;
    for (let i = 0; i < this.continuousRows.length; i += 1) {
      const row = this.continuousRows[i];
      if (row.page >= targetPage) break;
      offset += this.rowDisplayHeight(row);
    }
    return offset;
  }

  private rowIndexForAnchor(page: number, yRatio: number): number {
    if (this.continuousRows.length === 0) return 0;
    const geometry = this.controller?.pageGeometry(page);
    const region = geometry === undefined ? 0 : Math.min(
      Math.max(0, Math.ceil(geometry.height / geometry.tileHeight) - 1),
      Math.max(0, Math.floor(yRatio * geometry.height / geometry.tileHeight)),
    );
    const exact = this.continuousRows.findIndex((row: MangaContinuousRow): boolean =>
      row.page === page && row.region === region);
    if (exact >= 0) return exact;
    const pageRow = this.continuousRows.findIndex((row: MangaContinuousRow): boolean => row.page >= page);
    return pageRow >= 0 ? pageRow : 0;
  }

  private syncContinuousRows(): void {
    const controller = this.controller;
    if (controller === undefined || controller.totalPages <= 0 || !this.usesContinuousFlow()) {
      this.continuousRows = [];
      this.knownGeometryCount = 0;
      this.continuousDataSource.syncRows([], (row: MangaContinuousRow): string => row.key, (): boolean => false);
      return;
    }
    const rows: MangaContinuousRow[] = [];
    let knownCount = 0;
    for (let page = 0; page < controller.totalPages; page += 1) {
      const geometry = controller.pageGeometry(page);
      if (geometry !== undefined) {
        knownCount += 1;
        const stripCount = Math.max(1, Math.ceil(geometry.height / geometry.tileHeight));
        for (let region = 0; region < stripCount; region += 1) {
          rows.push({
            key: `${this.viewportEpoch}:p:${page}:r:${region}`,
            epoch: this.viewportEpoch,
            page,
            region,
            geometryWidth: geometry.width,
            geometryHeight: geometry.height,
            geometryTileHeight: geometry.tileHeight,
            geometryKnown: true,
          });
        }
      } else {
        rows.push({
          key: `${this.viewportEpoch}:p:${page}:r:0`,
          epoch: this.viewportEpoch,
          page,
          region: 0,
          geometryWidth: 1,
          geometryHeight: 1,
          geometryTileHeight: 1,
          geometryKnown: false,
        });
      }
    }
    this.knownGeometryCount = knownCount;
    this.continuousRows = rows;
    this.continuousDataSource.syncRows(
      rows,
      (row: MangaContinuousRow): string => row.key,
      (oldRow: MangaContinuousRow, nextRow: MangaContinuousRow): boolean =>
        oldRow.geometryKnown !== nextRow.geometryKnown ||
        oldRow.geometryWidth !== nextRow.geometryWidth ||
        oldRow.geometryHeight !== nextRow.geometryHeight ||
        oldRow.geometryTileHeight !== nextRow.geometryTileHeight,
    );
  }

  private scheduleAnchorRestore(anchor: MangaViewportOffset, attempt: number = 0): void {
    const restoreTarget: MangaViewportOffset = { page: anchor.page, x: anchor.x, y: anchor.y };
    this.pendingAnchorRestore = restoreTarget;
    const restoreGen = ++this.anchorRestoreGeneration;
    const epoch = this.viewportEpoch;
    const targetLayoutKey = this.currentLayoutKey();
    const apply = (): void => {
      if (!this.current() || epoch !== this.viewportEpoch || restoreGen !== this.anchorRestoreGeneration) return;
      const controller = this.controller;
      if (controller === undefined) {
        this.anchorLayoutKey = targetLayoutKey;
        this.pendingAnchorRestore = undefined;
        return;
      }
      const geometry = controller.pageGeometry(restoreTarget.page);
      const displayHeight = geometry !== undefined ? this.displayHeight(geometry) : this.unknownRowHeight();
      const startY = this.usesContinuousFlow() ? this.pageStartOffsetVp(restoreTarget.page) : 0;
      const targetOffset = resolveMangaAnchorScrollOffset(startY, displayHeight, restoreTarget.y);
      let scrollApplied = false;
      try {
        this.scroller.scrollTo({ xOffset: 0, yOffset: targetOffset, animation: false });
        scrollApplied = true;
      } catch (_detached) {
        // Keep pendingAnchorRestore intact so the next layout/frame retry can apply it.
      }
      const finish = (): void => {
        if (!this.current() || epoch !== this.viewportEpoch || restoreGen !== this.anchorRestoreGeneration) return;
        if (!scrollApplied && attempt < 3) {
          this.scheduleAnchorRestore(restoreTarget, attempt + 1);
          return;
        }
        this.anchorLayoutKey = targetLayoutKey;
        this.pendingAnchorRestore = undefined;
        if (this.usesContinuousFlow() && this.explicitContinuousPage === restoreTarget.page) {
          this.explicitContinuousScrollY = this.readScrollYOffset();
        }
        this.syncAnchorToPreferredTile();
        this.flushPendingContinuousSave();
      };
      try {
        this.getUIContext().postFrameCallback(new MangaFrameCallback(finish));
      } catch (_error) {
        finish();
      }
    };
    try {
      this.getUIContext().postFrameCallback(new MangaFrameCallback(apply));
    } catch (_error) {
      apply();
    }
  }

  private ordinal(revision: number): number { return this.controller?.displayedOrdinal ?? 0; }
  private count(revision: number): number { return this.controller?.totalPages ?? 0; }
  private geometry(revision: number): MangaPageGeometry | undefined {
    return this.controller?.pageGeometry(this.ordinal(revision));
  }
  private displayHeight(geometry: MangaPageGeometry): number {
    return resolveMangaScaledContentSize(geometry.width, geometry.height, this.viewportWidth, this.viewportHeight,
      this.effectiveFit(), this.zoom).height;
  }
  private regions(revision: number): number[] {
    const geometry = this.geometry(revision);
    const regions: number[] = [];
    if (geometry === undefined) return regions;
    const count = Math.ceil(geometry.height / geometry.tileHeight);
    for (let index = 0; index < count; index += 1) regions.push(index);
    return regions;
  }

  private readScrollYOffset(): number {
    try {
      const value = Number(this.scroller.currentOffset().yOffset);
      return Number.isFinite(value) ? value : 0;
    } catch (_detached) {
      return 0;
    }
  }

  private readIsAtEnd(): boolean {
    try {
      return this.scroller.isAtEnd();
    } catch (_detached) {
      return false;
    }
  }

  private shortContinuousMaxScrollVp(): number | undefined {
    if (this.viewportHeight <= 0 || this.continuousRows.length === 0) return undefined;
    let total = 0;
    const limit = this.viewportHeight + 4.01;
    for (let i = 0; i < this.continuousRows.length; i += 1) {
      total += this.rowDisplayHeight(this.continuousRows[i]);
      if (total > limit) return undefined;
    }
    return Math.max(0, total - this.viewportHeight);
  }

  private syncContinuousScrollTarget(yOffset: number): void {
    if (shouldClearMangaExplicitContinuousPage({
      firstVisiblePage: this.firstVisiblePage,
      lastVisiblePage: this.lastVisiblePage,
      explicitPage: this.explicitContinuousPage,
      explicitScrollY: this.explicitContinuousScrollY,
      yOffset,
      isAtEnd: this.readIsAtEnd(),
      pendingAnchorRestore: this.pendingAnchorRestore !== undefined,
      maxScrollExtent: this.shortContinuousMaxScrollVp(),
    })) {
      this.explicitContinuousPage = undefined;
      this.explicitContinuousScrollY = undefined;
      this.pendingContinuousSavePage = undefined;
    }
  }

  private syncContinuousActivePage(updateOrdinal: boolean): number {
    const yOffset = this.readScrollYOffset();
    this.syncContinuousScrollTarget(yOffset);
    const activePage = resolveMangaContinuousActivePage({
      firstVisiblePage: this.firstVisiblePage,
      lastVisiblePage: this.lastVisiblePage,
      isAtEnd: this.readIsAtEnd(),
      yOffset,
      explicitPage: this.explicitContinuousPage,
      pendingRestorePage: this.pendingAnchorRestore?.page,
    });
    const controller = this.controller;
    if (updateOrdinal && controller !== undefined && this.pendingAnchorRestore === undefined) {
      const prevOrdinal = controller.displayedOrdinal;
      controller.setContinuousOrdinal(activePage);
      if (controller.displayedOrdinal !== prevOrdinal) this.revision++;
    }
    return activePage;
  }

  private expandContinuousRowRange(startRow: number, includeBackward: boolean): MangaContinuousRelayoutRange {
    const maxIndex = Math.max(0, this.continuousRows.length - 1);
    let first = Math.max(0, Math.min(maxIndex, startRow));
    let last = first;
    let covered = this.rowDisplayHeight(this.continuousRows[first]);
    while (last + 1 < this.continuousRows.length && covered < this.viewportHeight) {
      last += 1;
      covered += this.rowDisplayHeight(this.continuousRows[last]);
    }
    if (includeBackward) {
      while (first > 0 && covered < this.viewportHeight) {
        first -= 1;
        covered += this.rowDisplayHeight(this.continuousRows[first]);
      }
    }
    return { firstRow: first, lastRow: last };
  }

  private flushPendingContinuousSave(): void {
    const target = this.pendingContinuousSavePage;
    if (target === undefined || !this.usesContinuousFlow() || !this.canAct() ||
      this.busy || this.adjacent !== undefined || this.pendingAnchorRestore !== undefined) {
      return;
    }
    if (this.explicitContinuousPage !== target) {
      this.pendingContinuousSavePage = undefined;
      return;
    }
    if (this.painted?.page !== target || this.controller?.displayedOrdinal !== target) return;
    this.pendingContinuousSavePage = undefined;
    void this.saveVisible(false);
  }

  private preferredActiveTile(): MangaTileKey | undefined {
    const targetPage = this.controller?.displayedOrdinal;
    if (targetPage !== undefined) {
      let bestRegion = Number.POSITIVE_INFINITY;
      this.activeTiles.forEach((key: string): void => {
        const parsed = this.parseTileKey(key);
        if (parsed !== undefined && parsed.page === targetPage && parsed.region < bestRegion) {
          bestRegion = parsed.region;
        }
      });
      if (Number.isFinite(bestRegion)) {
        const preferred: MangaTileKey = { page: targetPage, region: bestRegion };
        return preferred;
      }
    }
    return this.firstActiveTile();
  }

  private syncAnchorToPreferredTile(): void {
    const tile = this.preferredActiveTile();
    if (tile !== undefined) this.updateAnchor(tile.page, tile.region);
  }

  private firstActiveTile(): MangaTileKey | undefined {
    let bestPage = Number.POSITIVE_INFINITY;
    let bestRegion = Number.POSITIVE_INFINITY;
    this.activeTiles.forEach((key: string): void => {
      const parsed = this.parseTileKey(key);
      if (parsed === undefined) return;
      if (parsed.page < bestPage || (parsed.page === bestPage && parsed.region < bestRegion)) {
        bestPage = parsed.page;
        bestRegion = parsed.region;
      }
    });
    if (!Number.isFinite(bestPage)) return undefined;
    const best: MangaTileKey = { page: bestPage, region: bestRegion };
    return best;
  }

  private refreshTileResolution(): void {
    if (this.usesContinuousFlow()) {
      if (this.continuousRows.length > 0) {
        const first = Math.max(0, Math.min(this.continuousRows.length - 1, this.firstVisibleRowIndex));
        const last = Math.max(first, Math.min(this.continuousRows.length - 1, this.lastVisibleRowIndex));
        this.observeContinuousRange(first, last);
      }
      return;
    }
    const page = this.ordinal(this.revision);
    let first = Number.POSITIVE_INFINITY, last = -1;
    this.activeTiles.forEach((key: string): void => {
      const parsed = this.parseTileKey(key);
      if (parsed === undefined || parsed.page !== page) return;
      first = Math.min(first, parsed.region); last = Math.max(last, parsed.region);
    });
    if (last >= first) this.observeRegion(first, last);
  }

  private activeTileKeyList(): string[] {
    const activeTileKeys: string[] = [];
    this.activeTiles.forEach((key: string): void => { activeTileKeys.push(key); });
    return activeTileKeys;
  }

  private isTileFailureCurrentAt(page: number, region: number, revision: number): boolean {
    const key = this.tileKeyOf(page, region);
    if (!this.failedTileKeys.includes(key)) return false;
    const currentUri = this.tileUri(page, region, revision);
    return isMangaTileFailureCurrent(this.failedTileIdentities, key, this.generation, currentUri);
  }

  private activeFailedTileKeys(): string[] {
    const active: string[] = [];
    for (const key of this.failedTileKeys) {
      const separator = key.indexOf(':');
      if (separator <= 0) continue;
      const page = Number(key.substring(0, separator));
      const region = Number(key.substring(separator + 1));
      if (!Number.isInteger(page) || !Number.isInteger(region)) continue;
      const currentUri = this.tileUri(page, region, this.revision);
      if (isMangaTileFailureCurrent(this.failedTileIdentities, key, this.generation, currentUri)) {
        active.push(key);
      }
    }
    return active;
  }

  private retryTargetTile(): MangaTileKey {
    const activeTileKeys = this.activeTileKeyList();
    const visibleRowKeys: MangaTileKey[] = [];
    if (this.usesContinuousFlow() && this.continuousRows.length > 0) {
      const first = Math.max(0, Math.min(this.continuousRows.length - 1, this.firstVisibleRowIndex));
      const last = Math.max(first, Math.min(this.continuousRows.length - 1, this.lastVisibleRowIndex));
      for (let i = first; i <= last; i += 1) {
        visibleRowKeys.push({ page: this.continuousRows[i].page, region: this.continuousRows[i].region });
      }
    }
    return resolveMangaRetryTargetTile({
      continuous: this.usesContinuousFlow(),
      displayedOrdinal: this.ordinal(this.revision),
      firstVisiblePage: this.firstVisiblePage,
      lastVisiblePage: this.lastVisiblePage,
      failedTileKeys: this.activeFailedTileKeys(),
      activeTileKeys,
      preferredTile: this.preferredActiveTile(),
      visibleRowKeys,
      tileErrorOf: (page: number, region: number): string => this.tileError(page, region, this.revision),
    });
  }

  private ensureUpcomingContinuousFacts(controller: MangaSessionController, startPage: number, count: number): void {
    const generation = this.generation;
    const epoch = this.viewportEpoch;
    if (this.ensuringFactsController === controller) {
      this.pendingFactsRange = { controller, startPage, count, generation, epoch };
      return;
    }
    let missing = false;
    const end = Math.min(controller.totalPages, startPage + count);
    for (let page = startPage; page < end; page += 1) {
      if (!controller.hasPageFact(page)) {
        missing = true;
        break;
      }
    }
    if (!missing) return;
    this.ensuringFactsController = controller;
    void controller.ensurePageFacts(startPage, count)
      .then((added: boolean): void => {
        if (added && this.current(generation) && epoch === this.viewportEpoch && this.restore === undefined &&
          this.controller === controller && this.usesContinuousFlow()) {
          this.refreshTileResolution();
        }
      })
      .catch((_error: Error): void => {
        // Individual page load failures stay localized to their row without blocking scrolling.
      })
      .finally((): void => {
        if (this.ensuringFactsController === controller) {
          this.ensuringFactsController = undefined;
          const pending = this.pendingFactsRange;
          this.pendingFactsRange = undefined;
          if (pending !== undefined &&
            pending.controller === controller &&
            pending.generation === this.generation &&
            pending.epoch === this.viewportEpoch &&
            this.current(pending.generation) &&
            this.controller === controller &&
            this.usesContinuousFlow()) {
            this.ensureUpcomingContinuousFacts(controller, pending.startPage, pending.count);
          }
        }
      });
  }

  private observeContinuousRange(firstRow: number, lastRow: number): void {
    const controller = this.controller;
    if (controller === undefined || this.continuousRows.length === 0 || firstRow < 0) return;
    let first = Math.max(0, Math.min(this.continuousRows.length - 1, firstRow));
    let last = Math.max(first, Math.min(this.continuousRows.length - 1, lastRow));
    if (this.restore !== undefined) {
      const restore = this.restore;
      this.restore = undefined;
      const expanded = this.expandContinuousRowRange(this.rowIndexForAnchor(restore.page, restore.y), false);
      first = expanded.firstRow;
      last = expanded.lastRow;
      this.scheduleAnchorRestore(restore);
    }
    this.firstVisibleRowIndex = first;
    this.lastVisibleRowIndex = last;
    const visibleRows = this.continuousRows.slice(first, last + 1);
    if (visibleRows.length === 0) return;
    this.firstVisiblePage = visibleRows[0].page;
    this.lastVisiblePage = visibleRows[visibleRows.length - 1].page;
    const activePage = this.syncContinuousActivePage(true);
    this.ensureUpcomingContinuousFacts(
      controller,
      this.firstVisiblePage,
      Math.max(12, this.lastVisiblePage - this.firstVisiblePage + 4),
    );
    const tileInputs: MangaContinuousTileRowInput[] = [];
    for (const row of visibleRows) {
      if (!controller.hasPageFact(row.page)) continue;
      if (row.geometryKnown) {
        tileInputs.push({
          ordinal: row.page,
          tileIndex: row.region,
          geometryWidth: row.geometryWidth,
          geometryHeight: row.geometryHeight,
          tileHeight: row.geometryTileHeight,
        });
      } else {
        tileInputs.push({ ordinal: row.page, tileIndex: row.region });
      }
    }
    const planned = resolveMangaContinuousTileWindow({
      rows: tileInputs,
      viewportWidth: this.viewportWidth,
      viewportHeight: this.viewportHeight,
      pixelsPerVp: this.getUIContext().vp2px(1),
      budgetBytes: controller.viewportTileBudget(),
      fit: this.effectiveFit(),
      zoom: this.zoom,
    });
    this.activeTiles.clear();
    const wanted: MangaTileRequest[] = [];
    for (const req of planned) {
      wanted.push({
        ordinal: req.ordinal,
        tileIndex: req.tileIndex,
        decodeWidth: req.decodeWidth,
        decodeHeightLimit: req.decodeHeightLimit,
      });
      this.activeTiles.add(this.tileKeyOf(req.ordinal, req.tileIndex));
    }
    controller.setNativeViewportTiles(wanted);
    void controller.setTileWindow(wanted).catch((error: Error): void => {
      if (this.current() && this.controller === controller) {
        this.fail(mangaErrorCodeOf(error));
      }
    });
    const anchorRow = visibleRows.find((row: MangaContinuousRow): boolean => row.page === activePage) ?? visibleRows[0];
    this.updateAnchor(anchorRow.page, anchorRow.region);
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
      const displayHeight = this.displayHeight(geometry);
      const stripHeight = mangaTileDisplayHeight(geometry.height, geometry.tileHeight, 0, displayHeight);
      this.scheduleAnchorRestore(restore);
      first = region;
      last = Math.min(regions - 1, region + Math.ceil(this.viewportHeight / stripHeight));
    }
    const window = resolveMangaVisibleTileWindow({
      geometryWidth: geometry.width,
      geometryHeight: geometry.height,
      tileHeight: geometry.tileHeight,
      viewportWidth: this.viewportWidth,
      viewportHeight: this.viewportHeight,
      pixelsPerVp: this.getUIContext().vp2px(1),
      budgetBytes: controller.viewportTileBudget(),
      fit: this.effectiveFit(),
      zoom: this.zoom,
      firstVisibleRegion: first,
      lastVisibleRegion: last,
    });
    const landing = this.adjacent?.candidate === controller ? this.landingRegion(controller) : -1;
    for (const region of window.tileIndexes) {
      const request: MangaTileRequest = { ordinal: page, tileIndex: region,
        decodeWidth: window.decodeWidth, decodeHeightLimit: window.decodeHeightLimit };
      if (region === landing) wanted.unshift(request);
      else wanted.push(request);
      this.activeTiles.add(this.tileKeyOf(page, region));
    }
    controller.setNativeViewportTiles(wanted);
    void controller.setTileWindow(wanted).catch((error: Error): void => {
      if (this.current() && this.controller === controller && page === controller.displayedOrdinal) {
        const pending = this.adjacent;
        if (pending !== undefined && pending.candidate === controller) {
          void this.retireAdjacent(pending, true, mangaErrorCodeOf(error) || 'MANGA_TILE_FAILED');
          return;
        }
        this.fail(mangaErrorCodeOf(error));
      }
    });
    this.updateAnchor(page, first);
  }

  private updateAnchor(page: number, region: number): void {
    // Never reverse-overwrite anchor.y using stale scroll offsets before rotation/zoom layout settles.
    if (this.pendingAnchorRestore !== undefined || this.anchorLayoutKey !== this.currentLayoutKey()) return;
    const controller = this.controller;
    const geometry = controller?.pageGeometry(page);
    const manifest = controller?.chapter?.manifest.manifestVersion;
    const tileKey = this.tileKeyOf(page, region);
    const uri = this.paintedRegions.get(tileKey);
    if (manifest === undefined || geometry === undefined || uri === undefined || !this.activeTiles.has(tileKey) ||
      controller?.tile(page, region)?.image?.fileUri !== uri) return;
    const displayHeight = this.displayHeight(geometry);
    const scroll = Number(this.scroller.currentOffset().yOffset);
    const rowStartY = this.usesContinuousFlow() ? this.pageStartOffsetVp(page) : 0;
    const y = Number.isFinite(scroll) && displayHeight > 0
      ? resolveMangaContinuousAnchorY(scroll, rowStartY, displayHeight)
      : Math.min(1, Math.max(0, region * geometry.tileHeight / geometry.height));
    this.painted = { manifest, page, region, uri };
    this.anchor = { page, x: this.anchor.x, y };
  }

  private onPaint(page: number, region: number, uri: string, epoch: number): void {
    const controller = this.controller;
    const chapter = controller?.chapter;
    if (!this.current() || epoch !== this.viewportEpoch || chapter === undefined ||
      controller?.tile(page, region)?.image?.fileUri !== uri) return;
    if (!this.usesContinuousFlow() && controller.displayedOrdinal !== page) return;
    const tileKey = this.tileKeyOf(page, region);
    this.paintedRegions.set(tileKey, uri);
    const preferred = this.preferredActiveTile();
    if (this.painted === undefined || (preferred !== undefined && preferred.page === page && preferred.region === region)) {
      this.updateAnchor(page, region);
      this.flushPendingContinuousSave();
    }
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
    if (this.usesContinuousFlow() && this.continuousRows.length > 0) {
      const targetRow = this.continuousRows[this.rowIndexForAnchor(this.anchor.page, this.anchor.y)];
      if (targetRow !== undefined) {
        const targetKey = this.tileKeyOf(targetRow.page, targetRow.region);
        const paintedTargetUri = this.paintedRegions.get(targetKey);
        const currentTargetUri = controller.tile(targetRow.page, targetRow.region)?.image?.fileUri;
        if (paintedTargetUri === undefined || currentTargetUri !== paintedTargetUri) {
          return !required;
        }
      }
    } else {
      const geometry = controller.pageGeometry(this.anchor.page);
      if (geometry !== undefined && geometry.tileHeight > 0 && geometry.height > geometry.tileHeight) {
        const targetRegion = Math.floor(Math.min(geometry.height - 1, Math.floor(this.anchor.y * geometry.height)) / geometry.tileHeight);
        const targetKey = this.tileKeyOf(this.anchor.page, targetRegion);
        const paintedTargetUri = this.paintedRegions.get(targetKey);
        const currentTargetUri = controller.tile(this.anchor.page, targetRegion)?.image?.fileUri;
        if (paintedTargetUri === undefined || currentTargetUri !== paintedTargetUri) {
          return !required;
        }
      }
    }
    try { await controller.savePosition(paint.page, this.anchor.x, this.anchor.y); return this.current(); }
    catch (error) { if (this.current()) this.onSaveFailure(mangaUserError(mangaErrorCodeOf(error))); return false; }
  }

  private async act(action: () => void | Promise<void>, save: boolean = true): Promise<void> {
    if (!this.canAct() || this.busy || this.adjacent !== undefined) return;
    this.rearmScreenAwake();
    this.busy = true;
    try { if ((!save || await this.saveVisible(false)) && this.canAct()) await action(); }
    catch (error) {
      if (this.current() && !isLoginCancelledError(error) &&
        !(error instanceof Error && error.message === 'MANGA_SESSION_CANCELLED')) {
        this.fail(mangaErrorCodeOf(error));
      }
    }
    finally {
      if (this.current()) {
        this.busy = false;
        this.flushPendingContinuousSave();
      }
    }
  }

  private async turn(direction: number): Promise<void> {
    await this.act(async (): Promise<void> => {
      const controller = this.controller;
      if (controller === undefined) return;
      const next = controller.displayedOrdinal + direction;
      if (next < 0 || next >= controller.totalPages) { await this.openAdjacent(controller, direction); return; }
      await this.navigateToPage(next);
    });
  }

  private async navigateToPage(target: number): Promise<void> {
    const controller = this.controller;
    if (controller === undefined) return;
    if (!this.usesContinuousFlow()) {
      await controller.selectPage(target);
      if (this.current() && this.controller === controller) {
        this.error = '';
        this.recoveryRequired = controller.recoveryRequired;
        this.resetViewport(target);
      }
      return;
    }
    await controller.focusContinuousPage(target);
    if (!this.current() || this.controller !== controller) return;
    this.error = '';
    this.recoveryRequired = controller.recoveryRequired;
    const anchor: MangaViewportOffset = { page: target, x: 0, y: 0 };
    this.explicitContinuousPage = target;
    this.explicitContinuousScrollY = undefined;
    this.pendingContinuousSavePage = target;
    this.anchor = anchor;
    this.restore = undefined;
    this.pendingAnchorRestore = anchor;
    this.anchorLayoutKey = this.currentLayoutKey();
    this.syncContinuousRows();
    if (this.continuousRows.length > 0) {
      const expanded = this.expandContinuousRowRange(this.rowIndexForAnchor(target, 0), true);
      this.observeContinuousRange(expanded.firstRow, expanded.lastRow);
    }
    this.revision++;
    this.scheduleAnchorRestore(anchor);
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
    if (index < 0) {
      const fallback = this.adjacentChapterInfo(direction > 0 ? 1 : -1);
      if (fallback.hasTarget) this.onChapter(direction);
      return;
    }
    const matches = session.entries.filter((item, position) => (direction > 0 ? position > index : position < index) &&
      item.navigable !== false && item.url.trim().length > 0);
    const selected = direction > 0 ? matches[0] : matches[matches.length - 1];
    if (selected === undefined) {
      const fallback = this.adjacentChapterInfo(direction > 0 ? 1 : -1);
      if (fallback.hasTarget) this.onChapter(direction);
      return;
    }
    const generation = this.generation;
    const current = (): boolean => this.current(generation) && this.canAct() && previous.chapter === origin;
    const gateway = new MangaSessionGateway(this.runtime);
    let token: MangaMaterializationToken | undefined = undefined;
    let candidate: MangaSessionController | undefined = undefined;
    try {
      let entry = await gateway.entry(this.sourceId, this.bookId, selected.index, current);
      if (entry === null) {
        const chapter = await gateway.chapter(this.sourceId, this.bookId, selected.index, this.offline ? 'cacheOnly' : 'cacheFirst', current,
          undefined, undefined, undefined, undefined, 'foreground', this.confirmChapterPay);
        entry = await gateway.entry(chapter.manifest.chapter.sourceId, chapter.manifest.chapter.bookId, chapter.chapterIndex, current);
      }
      if (!current() || entry === null || entry.chapter.manifest.chapter.chapterId !== selected.url ||
        entry.chapter.manifest.sourceRuleVersion !== origin.manifest.sourceRuleVersion || entry.chapter.manifest.decodeRevision !== origin.manifest.decodeRevision)
        throw new Error('MANGA_SESSION_IDENTITY_MISMATCH');
      token = await gateway.prepareMaterialization(entry.chapter, 'cache', current, 'foreground');
      candidate = new MangaSessionController(this.runtime);
      await candidate.openCandidate(entry, direction > 0 ? 'first' : 'last', this.offline, current);
      if (!current()) throw new Error('MANGA_SESSION_CANCELLED');
      const activeCandidate = candidate;
      const pending: MangaAdjacentPaint = { previous, position: this.anchor, candidate: activeCandidate, gateway, token, timer: -1, closing: false };
      pending.timer = setTimeout((): void => {
        if (this.adjacent === pending && !pending.closing) void this.retireAdjacent(pending, true, 'MANGA_TILE_FAILED');
      }, 8000);
      this.adjacent = pending;
      this.controller = activeCandidate;
      this.attachControllerOnChange(activeCandidate, (): boolean => this.current(generation));
      const location = activeCandidate.savedLocation;
      this.resetViewport(activeCandidate.displayedOrdinal, location?.x ?? 0, location?.y ?? 0);
    } catch (error) {
      if (candidate !== undefined) {
        await candidate.close('candidate').catch((): void => { /* Candidate close is best-effort. */ });
      }
      if (token !== undefined) {
        await gateway.abortMaterialization(token).catch((): void => { /* Preparation lease abort is best-effort. */ });
      }
      if (this.current(generation)) {
        this.notifyAdjacentSwitchFailure(mangaErrorCodeOf(error));
      }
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
    if (chapter === undefined) { await this.retireAdjacent(pending, true, 'MANGA_TILE_FAILED'); return; }
    let committed = false;
    try {
      await pending.candidate.confirmCandidate();
      if (this.adjacent !== pending || !this.current()) return;
      this.adjacent = undefined;
      committed = true;
      this.committedChapter = chapter.manifest.chapter.chapterId;
      this.chapterTitle = chapter.chapterTitle;
      await pending.previous.close('chapter');
      pending.candidate.completeViewportHandoff();
      const landingPage = pending.candidate.displayedOrdinal;
      const landingLocation = pending.candidate.savedLocation;
      const landingAnchor: MangaViewportOffset = {
        page: landingPage,
        x: landingLocation?.x ?? 0,
        y: landingLocation?.y ?? 0,
      };
      this.anchor = landingAnchor;
      this.restore = landingAnchor;
      this.pendingAnchorRestore = landingAnchor;
      this.anchorLayoutKey = this.currentLayoutKey();
      this.explicitContinuousPage = this.usesContinuousFlow() ? landingAnchor.page : undefined;
      this.explicitContinuousScrollY = undefined;
      this.pendingContinuousSavePage = undefined;
      this.ensuringFactsController = undefined;
      this.viewportEpoch++;
      this.syncContinuousRows();
      const landingRow = this.rowIndexForAnchor(landingAnchor.page, landingAnchor.y);
      this.firstVisibleRowIndex = landingRow;
      this.lastVisibleRowIndex = landingRow;
      this.firstVisiblePage = landingAnchor.page;
      this.lastVisiblePage = landingAnchor.page;
      this.revision++;
      this.onAdjacentChapterCommitted(chapter.chapterIndex, chapter.chapterTitle);
    } catch (_) {
      await this.retireAdjacent(pending, true, 'MANGA_TILE_FAILED');
    } finally {
      if (!committed) {
        if (this.adjacent === pending) this.adjacent = undefined;
        await this.closeAdjacentCandidate(pending);
      }
      await this.settleAdjacentToken(pending);
    }
  }

  private notifyAdjacentSwitchFailure(code: string = 'MANGA_TILE_FAILED'): void {
    if (!this.current()) return;
    const message = code === 'MANGA_TILE_FAILED' || code === 'MANGA_SESSION_CANCELLED'
      ? '切换章节失败，已保留当前章节'
      : `切换章节失败：${mangaUserError(code)}`;
    this.transientFeedback.show(
      (): Object => this.getUIContext(),
      { message, tone: 'error', key: `manga-adjacent-fail:${code}` },
      (): boolean => this.current() && this.foreground,
    );
  }

  private async retireAdjacent(pending: MangaAdjacentPaint, restore: boolean, failureCode?: string): Promise<void> {
    if (this.adjacent !== pending) return;
    clearTimeout(pending.timer); this.adjacent = undefined;
    if (restore && this.current()) {
      this.controller = pending.previous;
      this.resetViewport(pending.position.page, pending.position.x, pending.position.y);
      if (failureCode !== undefined) {
        this.notifyAdjacentSwitchFailure(failureCode);
      }
    }
    await this.closeAdjacentCandidate(pending);
    await this.settleAdjacentToken(pending);
  }

  private async exit(intent?: 'navigation' | 'explicit'): Promise<void> {
    if (!this.current() || (intent !== 'navigation' && !this.canAct()) || this.exiting) return;
    if (intent === undefined) {
      const keyboardConsumed = consumeReaderControlKeyboardBack(ReaderWindowCoordinator.metrics(), {
        hideTextInput: (): Promise<void> => inputMethod.getController().hideTextInput(),
        onFailure: (error: Error): void => {
          hilog.warn(0x5244, 'Reader', 'Manga keyboard hide failed: %{private}s', error.message);
        },
      });
      const action = resolveMangaBackAction({
        keyboardOpen: keyboardConsumed,
        more: this.more,
        modeSheet: this.modeSheet || this.replacementTargetSheet,
        settingsSheet: this.settingsSheet,
        directory: this.directory,
        downloads: this.downloads,
        controls: this.controls,
        zoom: this.zoom,
        errorActive: this.error.length > 0 && !this.hasViewportGeometry(this.revision),
      });
      if (action === 'keyboard') return;
      if (action === 'more') { this.more = false; this.syncWindow(); return; }
      if (action === 'modeSheet') {
        if (this.replacementTargetSheet) this.replacementTargetSheet = false;
        else this.modeSheet = false;
        this.syncWindow();
        return;
      }
      if (action === 'settingsSheet') { this.settingsSheet = false; this.syncWindow(); return; }
      if (action === 'downloads') { this.downloads = false; this.downloadGeneration++; this.syncWindow(); return; }
      if (action === 'directory') { this.closeDirectory(); return; }
      if (action === 'controls') { this.controls = false; this.more = false; this.sliderPreviewPage = -1; this.resetBoundaryPull(false); this.syncWindow(); return; }
      if (action === 'resetZoom') {
        this.resetZoom();
        this.refreshTileResolution();
        return;
      }
    }
    this.exiting = true;
    const wasBusy = this.busy;
    if (intent === 'explicit') this.more = false;
    this.sliderPreviewPage = -1;
    this.dismissDirectorySearch();
    if (this.adjacent !== undefined) {
      if (wasBusy) {
        const pending = this.adjacent;
        clearTimeout(pending.timer);
        if (this.controller === pending.candidate) {
          this.controller = pending.previous;
        }
        this.adjacent = undefined;
        void this.closeAdjacentCandidate(pending);
        void this.settleAdjacentToken(pending);
      } else {
        await this.retireAdjacent(this.adjacent, true);
        if (!this.current()) return;
      }
    }
    this.busy = true;
    try {
      // Non-write busy actions already saved before starting; idle exits save last visible position first.
      const saved = wasBusy || await this.saveVisible(false);
      if (!saved) {
        if (this.current()) this.onExitCancelled();
        return;
      }
      await this.controller?.close();
      if (!this.current()) return;
      this.onBack();
    } catch (error) {
      hilog.warn(
        0x5244,
        'Reader',
        'Manga exit close failed: %{private}s',
        error instanceof Error ? error.message : String(error),
      );
      if (this.current()) this.onExitCancelled();
    } finally {
      this.exiting = false;
      if (this.current()) this.busy = false;
    }
  }

  private fail(code: string, scope: MangaActionErrorScope = 'tile'): void {
    if (this.hasViewportGeometry(this.revision)) {
      this.error = '';
      this.actionError = code;
      this.actionErrorScope = scope;
      this.syncWindow();
      return;
    }
    this.error = code;
    this.actionError = '';
    this.actionErrorScope = scope;
    this.controls = true;
    this.syncWindow();
  }
  private closeDirectory(): void {
    this.more = false;
    this.directory = false;
    this.query = '';
    this.downloads = false;
    this.downloadGeneration++;
    this.sliderPreviewPage = -1;
    this.dismissDirectorySearch();
    this.syncWindow();
  }
  private syncSheetMounts(): void {
    if (this.directory && this.viewportWidth < 600 && !this.directorySheetMounted) this.directorySheetMounted = true;
    if (this.modeSheet && !this.modeSheetMounted) this.modeSheetMounted = true;
    if (this.settingsSheet && !this.settingsSheetMounted) this.settingsSheetMounted = true;
    if (this.replacementTargetSheet && !this.replacementTargetSheetMounted) this.replacementTargetSheetMounted = true;
  }

  private toggleDirectory(): void {
    if (this.directory) {
      this.closeDirectory();
      return;
    }
    this.more = false;
    this.directory = true;
    this.resetGesture('directory');
    this.query = '';
    this.sliderPreviewPage = -1;
    this.syncWindow();
  }
  private tileError(page: number, region: number, revision: number): string {
    const controllerError = this.controller?.tile(page, region)?.error ||
      this.controller?.visiblePages().find(row => row.ordinal === page)?.error || '';
    const key = this.tileKeyOf(page, region);
    const currentUri = this.tileUri(page, region, revision);
    const failureMatches = this.failedTileKeys.includes(key) &&
      isMangaTileFailureCurrent(this.failedTileIdentities, key, this.generation, currentUri);
    return controllerError || (failureMatches ? 'MANGA_TILE_FAILED' : '');
  }
  private requiresLogin(code: string): boolean {
    const upper = code.toUpperCase();
    return !this.offline && (upper.includes('READING_IMAGE_AUTH_REQUIRED') ||
      upper.includes('READING_IMAGE_ACCESS_DENIED') ||
      upper.includes('SOURCE_LOGIN_REQUIRED') || upper.includes('SOURCE_LOGIN_CHECK_FAILED'));
  }
  private tileActionDisabled(code: string): boolean {
    return !this.requiresLogin(code) && mangaTileNonRetryable(code);
  }
  private retryActionLabel(code: string): string {
    if (this.requiresLogin(code)) return '登录书源';
    return mangaTileNonRetryable(code) ? '' : '重试';
  }
  private retry(page: number, region: number, code: string, scope: MangaActionErrorScope = 'tile'): void {
    if (this.tileActionDisabled(code)) return;
    void this.act(async (): Promise<void> => {
      if (this.requiresLogin(code)) {
        try {
          await this.onLoginSource();
        } catch (error) {
          const outcome = resolveMangaLoginRetryRecovery(code, error);
          if (outcome.cancelled) {
            if (this.current()) {
              if (this.hasViewportGeometry(this.revision)) {
                if (this.actionError.length === 0) {
                  this.actionError = outcome.preservedErrorCode;
                  this.actionErrorScope = scope;
                }
              } else if (this.error.length === 0) {
                this.error = outcome.preservedErrorCode;
                this.actionErrorScope = scope;
              }
            }
            return;
          }
          throw new Error(outcome.preservedErrorCode);
        }
      }
      if (!this.current()) return;
      if (scope === 'chapterRefresh') {
        await this.performChapterRefresh(page);
        return;
      }
      if (this.error.length > 0 && !this.hasViewportGeometry(this.revision)) {
        this.error = '';
        await this.open();
        return;
      }
      const key = this.tileKeyOf(page, region);
      const isPageRetry = !this.hasViewportGeometry(this.revision);
      if (isPageRetry) await this.controller?.retry(page);
      else await this.controller?.retryTile(page, region, this.isTileFailureCurrentAt(page, region, this.revision));
      if (this.current()) {
        if (isPageRetry) {
          this.failedTileKeys = [];
          this.failedTileIdentities.clear();
        } else {
          this.failedTileKeys = this.failedTileKeys.filter((value: string): boolean => value !== key);
          this.failedTileIdentities.delete(key);
        }
        this.error = '';
        const hasVisibleFailedTile = resolveVisibleMangaFailedTiles({
          continuous: this.usesContinuousFlow(),
          displayedOrdinal: this.ordinal(this.revision),
          firstVisiblePage: this.firstVisiblePage,
          lastVisiblePage: this.lastVisiblePage,
          failedTileKeys: this.activeFailedTileKeys(),
          activeTileKeys: this.activeTileKeyList(),
        }).length > 0;
        if (isPageRetry || !hasVisibleFailedTile) {
          this.actionError = '';
          this.actionErrorScope = 'tile';
        }
        this.revision++;
      }
    }, false);
  }

  private async loadDownloads(chapter?: number): Promise<void> {
    if (!this.canAct()) return;
    const generation = ++this.downloadGeneration;
    this.downloadChapter = chapter; this.downloads = true; this.downloadLoading = true; this.downloadError = '';
    this.resetGesture('downloads');
    this.syncWindow();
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
      if (pending !== undefined && pending.candidate === this.controller) {
        void this.retireAdjacent(pending, true, 'MANGA_TILE_FAILED');
        return;
      }
      const key = this.tileKeyOf(page, region);
      this.paintedRegions.delete(key);
      if (this.painted?.page === page && this.painted?.region === region) this.painted = undefined;
      this.failedTileIdentities.set(key, formatMangaTileFailureIdentity(this.generation, uri));
      if (!this.failedTileKeys.includes(key)) {
        this.failedTileKeys = this.failedTileKeys.concat([key]);
      }
      this.revision++;
    }
  }

  private resetBoundaryPull(animate: boolean): void {
    const clear = (): void => {
      this.boundaryPullRatio = 0;
      this.boundaryPullDir = 0;
      this.boundaryPullOffsetVp = 0;
    };
    if (!animate || this.boundaryPullOffsetVp === 0) {
      clear();
      return;
    }
    try {
      this.getUIContext().animateTo(readerMotionAnimateParam('app.sheet.close', this.reduceMotion), clear);
    } catch (_error) {
      clear();
    }
  }

  private toggleControls(): void {
    if (!this.canAct() || Date.now() - this.lastGestureDragEndMs < 180) return;
    this.rearmScreenAwake();
    this.controls = !this.controls; this.more = false;
    if (!this.controls) {
      this.sliderPreviewPage = -1;
      this.resetBoundaryPull(false);
    }
    this.syncWindow();
  }

  private handlePagePanStart(noGeometry: boolean): void {
    this.rearmScreenAwake();
    this.panActive = true;
    this.sawPinch = this.pinching;
    this.boundaryDistance = 0;
    this.boundaryDistanceY = 0;
    this.resetBoundaryPull(false);
    if (this.sawPinch) {
      this.panMoved = true;
      this.boundaryDirection = 0;
      return;
    }
    this.panStartX = this.panX;
    this.panMoved = false;
    const yOffset = noGeometry ? 0 : this.readScrollYOffset();
    const isAtEnd = noGeometry ? true : this.readIsAtEnd();
    this.boundaryDirection = resolveMangaBoundaryPullDirection({
      horizontal: this.horizontal,
      isAtEnd,
      yOffset,
      pageIndex: resolveMangaBoundaryPageIndex({
        continuous: this.usesContinuousFlow(),
        ordinal: this.ordinal(this.revision),
        firstVisiblePage: this.firstVisiblePage,
        lastVisiblePage: this.lastVisiblePage,
        isPullDown: !isAtEnd,
      }),
      totalPages: this.count(this.revision),
      zoom: this.zoom,
      controlsVisible: this.controls,
    });
    this.boundaryPullDir = this.boundaryDirection;
  }

  private handlePagePanUpdate(event: GestureEvent): void {
    if (this.pinching || this.sawPinch) {
      this.resetBoundaryPull(false);
      return;
    }
    if (Math.abs(event.offsetX) > 3 || Math.abs(event.offsetY) > 3) {
      this.panMoved = true;
    }
    if (Math.abs(event.offsetY) > 1 && this.usesContinuousFlow() && this.zoom <= 1 &&
      this.pendingAnchorRestore === undefined && this.explicitContinuousPage !== undefined) {
      this.explicitContinuousPage = undefined;
      this.explicitContinuousScrollY = undefined;
      this.pendingContinuousSavePage = undefined;
    }
    if (this.zoom > 1) {
      if (this.canAct()) this.clampPan(this.panStartX + event.offsetX);
      this.resetBoundaryPull(false);
      return;
    }
    this.boundaryDistance = this.horizontal ? event.offsetX : event.offsetY;
    this.boundaryDistanceY = event.offsetY;
    const effectivePage = resolveMangaBoundaryPageIndex({
      continuous: this.usesContinuousFlow(),
      ordinal: this.ordinal(this.revision),
      firstVisiblePage: this.firstVisiblePage,
      lastVisiblePage: this.lastVisiblePage,
      isPullDown: false,
    });
    const totalPages = this.count(this.revision);
    this.boundaryPullRatio = resolveMangaBoundaryPullRatio({
      horizontal: this.horizontal,
      boundaryDirection: this.boundaryDirection,
      distance: this.boundaryDistance,
      pageIndex: effectivePage,
      totalPages,
      zoom: this.zoom,
      viewportHeight: this.viewportHeight,
      controlsVisible: this.controls,
    });
    this.boundaryPullOffsetVp = resolveMangaBoundaryPullOffset(
      this.boundaryDistance,
      this.boundaryDirection,
      this.controls,
      this.zoom,
      !this.horizontal && totalPages > 0 && effectivePage >= totalPages - 1,
    );
  }

  private handlePagePanEnd(noGeometry: boolean): void {
    const distance = this.boundaryDistance;
    const distanceY = this.boundaryDistanceY;
    const bDir = this.boundaryDirection;
    const abortedByPinch = this.pinching || this.sawPinch;
    this.panActive = false;
    if (!this.pinching) this.sawPinch = false;
    if (this.panMoved || abortedByPinch) this.lastGestureDragEndMs = Date.now();
    this.panMoved = false;
    this.boundaryDistance = 0;
    this.boundaryDistanceY = 0;
    if (this.zoom <= 1) this.resetZoom();
    else this.clampPan(this.panX);
    if (abortedByPinch || this.zoom > 1 || !this.canAct()) {
      this.resetBoundaryPull(true);
      return;
    }
    const pageIndex = resolveMangaBoundaryPageIndex({
      continuous: this.usesContinuousFlow(),
      ordinal: this.ordinal(this.revision),
      firstVisiblePage: this.firstVisiblePage,
      lastVisiblePage: this.lastVisiblePage,
      isPullDown: !this.horizontal && (bDir < 0 || distance > 0),
    });
    const totalPages = this.count(this.revision);
    let turnDir = this.horizontal && !isMangaHorizontalDominantSwipe(distance, distanceY)
      ? 0
      : resolveMangaBoundaryTurnDirection({
        horizontal: this.horizontal,
        boundaryDirection: bDir,
        distance,
        pageIndex,
        totalPages,
        zoom: this.zoom,
        viewportHeight: this.viewportHeight,
      });
    // A failed/no-geometry page has no scrollable extent: allow swiping forward
    // past the bad page or backward on page > 0 without allowing pull-down previous chapter.
    const verticalThreshold = resolveMangaBoundaryPullThreshold(this.viewportHeight);
    if (noGeometry && !this.horizontal && turnDir === 0 && Number.isFinite(distance) &&
      Math.abs(distance) >= verticalThreshold) {
      if (distance < 0 && (!this.controls || pageIndex + 1 < totalPages)) turnDir = 1;
      else if (distance > 0 && pageIndex > 0) turnDir = -1;
    }
    // Never turn past the end of the book or emit an empty chapter turn.
    if (!this.horizontal && turnDir === 1 && pageIndex + 1 >= totalPages) {
      const nextInfo = this.adjacentChapterInfo(1);
      if (!nextInfo.hasTarget) turnDir = 0;
    }
    this.resetBoundaryPull(turnDir === 0);
    if (turnDir !== 0) {
      if (this.usesContinuousFlow() && turnDir === 1 && pageIndex + 1 >= totalPages) {
        void this.act(async (): Promise<void> => {
          const controller = this.controller;
          if (controller !== undefined) await this.openAdjacent(controller, 1);
        });
      } else {
        void this.turn(turnDir);
      }
    }
  }

  private handlePagePanCancel(): void {
    const abortedByPinch = this.pinching || this.sawPinch;
    this.panActive = false;
    if (!this.pinching) this.sawPinch = false;
    if (this.panMoved || abortedByPinch) this.lastGestureDragEndMs = Date.now();
    this.panMoved = false;
    this.boundaryDirection = 0;
    this.boundaryDistance = 0;
    this.boundaryDistanceY = 0;
    this.resetBoundaryPull(true);
    if (this.zoom <= 1) this.resetZoom();
    else this.clampPan(this.panX);
  }

  @Builder private viewport(epoch: number) {
    List({ scroller: this.scroller }) {
      if (this.usesContinuousFlow()) {
        LazyForEach(this.continuousDataSource, (row: MangaContinuousRow): void => {
          ListItem() {
            MangaTileItem({
              page: row.page,
              region: row.region,
              epoch: this.viewportEpoch,
              geometryWidth: row.geometryWidth,
              geometryHeight: row.geometryHeight,
              geometryTileHeight: row.geometryTileHeight,
              geometryKnown: row.geometryKnown,
              revision: $revision,
              zoom: $zoom,
              panX: $panX,
              fit: $fit,
              viewportWidth: $viewportWidth,
              viewportHeight: $viewportHeight,
              failedTileKeys: $failedTileKeys,
              readTileUri: (page: number, tileRegion: number, revision: number): string => this.tileUri(page, tileRegion, revision),
              readTileError: (page: number, tileRegion: number, revision: number): string => this.tileError(page, tileRegion, revision),
              isTileFailed: (page: number, tileRegion: number, revision: number): boolean => this.isTileFailureCurrentAt(page, tileRegion, revision),
              requiresLogin: (code: string): boolean => this.requiresLogin(code),
              onTilePaint: (page: number, tileRegion: number, uri: string, tileEpoch: number): void => this.onPaint(page, tileRegion, uri, tileEpoch),
              onTileImageError: (page: number, tileRegion: number, uri: string, tileEpoch: number): void => this.handleTileError(page, tileRegion, uri, tileEpoch),
              onRetryTile: (page: number, tileRegion: number, code: string): void => this.retry(page, tileRegion, code),
            });
          }
        }, (row: MangaContinuousRow): string => this.continuousDataSource.renderKey(row));
      } else {
        ForEach(this.regions(this.revision), (region: number): void => {
          ListItem() {
            MangaTileItem({
              page: this.ordinal(this.revision),
              region,
              epoch: this.viewportEpoch,
              geometryWidth: this.geometry(this.revision)?.width ?? 1,
              geometryHeight: this.geometry(this.revision)?.height ?? 1,
              geometryTileHeight: this.geometry(this.revision)?.tileHeight ?? 1,
              geometryKnown: true,
              revision: $revision,
              zoom: $zoom,
              panX: $panX,
              fit: $fit,
              viewportWidth: $viewportWidth,
              viewportHeight: $viewportHeight,
              failedTileKeys: $failedTileKeys,
              readTileUri: (page: number, tileRegion: number, revision: number): string => this.tileUri(page, tileRegion, revision),
              readTileError: (page: number, tileRegion: number, revision: number): string => this.tileError(page, tileRegion, revision),
              isTileFailed: (page: number, tileRegion: number, revision: number): boolean => this.isTileFailureCurrentAt(page, tileRegion, revision),
              requiresLogin: (code: string): boolean => this.requiresLogin(code),
              onTilePaint: (page: number, tileRegion: number, uri: string, tileEpoch: number): void => this.onPaint(page, tileRegion, uri, tileEpoch),
              onTileImageError: (page: number, tileRegion: number, uri: string, tileEpoch: number): void => this.handleTileError(page, tileRegion, uri, tileEpoch),
              onRetryTile: (page: number, tileRegion: number, code: string): void => this.retry(page, tileRegion, code),
            });
          }
        }, (region: number): string => `${this.viewportEpoch}:${this.ordinal(this.revision)}:${region}`);
      }
    }.width('100%').height('100%').cachedCount(this.usesContinuousFlow() ? 2 : 1).scrollBar(BarState.Off)
      .maintainVisibleContentPosition(this.usesContinuousFlow())
      .translate({ y: this.boundaryPullOffsetVp })
      .onScrollIndex((first: number, last: number): void => {
        if (epoch !== this.viewportEpoch) return;
        if (this.pinching || (this.pendingAnchorRestore !== undefined && this.restore === undefined)) return;
        if (this.usesContinuousFlow()) this.observeContinuousRange(first, last);
        else this.observeRegion(first, last);
      })
      .onScrollStop((): void => {
        if (epoch === this.viewportEpoch) {
          this.rearmScreenAwake();
          if (this.usesContinuousFlow() && this.controller !== undefined && this.pendingAnchorRestore === undefined) {
            this.syncContinuousActivePage(true);
          }
          this.syncAnchorToPreferredTile();
          if (this.canAct() && !this.busy && this.adjacent === undefined) void this.saveVisible(false);
        }
      })
      .onClick((): void => { this.toggleControls(); })
      .parallelGesture(GestureGroup(GestureMode.Parallel,
        PinchGesture({ fingers: 2 })
          .onActionStart((): void => {
            this.rearmScreenAwake();
            this.pinching = true;
            this.sawPinch = true;
            this.pinchStartZoom = this.zoom;
            this.panMoved = true;
            this.boundaryDirection = 0;
            this.resetBoundaryPull(false);
            this.pendingAnchorRestore = { page: this.anchor.page, x: this.anchor.x, y: this.anchor.y };
          })
          .onActionUpdate((event: GestureEvent): void => {
            if (!this.canAct() || !(event.scale > 0)) return;
            this.zoom = clampMangaZoom(this.pinchStartZoom * event.scale);
            if (this.zoom <= 1) this.resetZoom();
            else this.clampPan(this.panX);
          })
          .onActionEnd((): void => {
            this.pinching = false;
            if (!this.panActive) this.sawPinch = false;
            this.panMoved = false;
            this.lastGestureDragEndMs = Date.now();
            const restoreTarget: MangaViewportOffset = { page: this.anchor.page, x: this.anchor.x, y: this.anchor.y };
            if (this.zoom <= 1) this.resetZoom();
            else this.clampPan(this.panX);
            this.scheduleAnchorRestore(restoreTarget);
            this.refreshTileResolution();
          })
          .onActionCancel((): void => {
            this.pinching = false;
            if (!this.panActive) this.sawPinch = false;
            this.panMoved = false;
            this.lastGestureDragEndMs = Date.now();
            if (epoch !== this.viewportEpoch || this.restore !== undefined) return;
            const restoreTarget: MangaViewportOffset = { page: this.anchor.page, x: this.anchor.x, y: this.anchor.y };
            if (this.zoom <= 1) this.resetZoom();
            else this.clampPan(this.panX);
            this.scheduleAnchorRestore(restoreTarget);
            this.refreshTileResolution();
          }),
        PanGesture({ direction: this.zoom > 1 || this.horizontal ? PanDirection.Horizontal : PanDirection.Vertical })
          .onActionStart((): void => { this.handlePagePanStart(false); })
          .onActionUpdate((event: GestureEvent): void => { this.handlePagePanUpdate(event); })
          .onActionEnd((): void => { this.handlePagePanEnd(false); })
          .onActionCancel((): void => { this.handlePagePanCancel(); })
      ));
  }

  private currentChapterIndex(): number {
    const shellIndex = this.chapterIndex ?? this.directoryCurrentChapterIndex;
    if (this.committedChapter.length > 0 && this.controller?.chapter !== undefined) {
      return this.controller.chapter.chapterIndex;
    }
    return shellIndex;
  }

  private primaryCatalogItems(): MangaCatalogEntryItem[] {
    return this.directoryProjection.map((entry: LocalReadingTocEntry): MangaCatalogEntryItem => ({
      index: entry.index,
      navigable: entry.navigable,
      title: entry.title,
      displayTitle: entry.displayTitle,
    }));
  }

  private fallbackCatalogItems(): MangaCatalogEntryItem[] {
    const entries = this.remoteSession?.entries;
    if (entries === undefined || entries.length === 0) return [];
    const items: MangaCatalogEntryItem[] = [];
    for (let i = 0; i < entries.length; i += 1) {
      items.push({
        index: entries[i].index,
        navigable: entries[i].navigable,
        url: entries[i].url,
        title: entries[i].title,
      });
    }
    return items;
  }

  private adjacentChapterInfo(direction: -1 | 1): MangaAdjacentChapterInfo {
    return resolveMangaAdjacentChapterInfo(
      this.primaryCatalogItems(),
      this.fallbackCatalogItems(),
      this.currentChapterIndex(),
      direction,
    );
  }

  private chapterStepAvailability(_revision: number): MangaChapterStepAvailability {
    return resolveMangaChapterStepAvailability(
      this.primaryCatalogItems(),
      this.currentChapterIndex(),
      this.fallbackCatalogItems(),
    );
  }

  private stepChapter(direction: -1 | 1): void {
    if (!this.canAct()) return;
    const availability = this.chapterStepAvailability(this.revision);
    if (direction < 0 && !availability.hasPrevious) return;
    if (direction > 0 && !availability.hasNext) return;
    void this.act((): void => {
      this.onChapter(direction);
    });
  }

  private pageIndicator(revision: number): MangaPageIndicatorState {
    const ordinal = this.sliderPreviewPage >= 0 ? this.sliderPreviewPage : this.ordinal(revision);
    return resolveMangaPageIndicator(ordinal, this.count(revision));
  }

  private loadBrightness(): void {
    this.brightnessOwner = ReaderWindowCoordinator.brightness().claim();
    const owner = this.brightnessOwner;
    const generation = this.brightnessGeneration;
    void ReaderWindowCoordinator.brightness().read(owner).then((result): void => {
      if (!this.mounted || owner !== this.brightnessOwner || generation !== this.brightnessGeneration || !result.applied) return;
      this.automaticBrightness = result.value < 0;
      if (result.value >= 0) this.brightnessPercent = readerBrightnessControlPercent(result.value);
    }).catch((error: Error): void => {
      if (this.mounted) hilog.warn(0x5244, 'Reader', 'Manga brightness read failed: %{private}s', error.message);
    });
  }

  private setBrightness(percent: number, automatic: boolean = false): void {
    if (!this.mounted) return;
    const writer = ReaderWindowCoordinator.brightness();
    if (this.brightnessOwner === 0 || !writer.isCurrent(this.brightnessOwner)) {
      this.brightnessOwner = writer.claim();
    }
    const owner = this.brightnessOwner;
    const generation = ++this.brightnessGeneration;
    this.automaticBrightness = automatic;
    this.brightnessPercent = Math.max(1, Math.min(100, percent));
    void ReaderWindowCoordinator.brightness().request(owner, automatic ? -1 : readerBrightnessWindowValue(this.brightnessPercent))
      .catch((error: Error): void => {
        if (this.mounted && owner === this.brightnessOwner && generation === this.brightnessGeneration) {
          this.notifyPreferenceSaveFailure(error.message || '亮度调整失败', 'manga-brightness-fail');
        }
      });
  }

  private changeBrightnessSlider(value: number, mode: SliderChangeMode): void {
    if (!this.mounted || !Number.isFinite(value)) return;
    if (mode === SliderChangeMode.Begin || this.automaticBrightness && mode !== SliderChangeMode.Moving) return;
    if (this.automaticBrightness || value !== this.brightnessPercent) this.setBrightness(value);
  }

  private restoreBrightness(): void {
    const writer = ReaderWindowCoordinator.brightness();
    if (!this.mounted || (this.brightnessOwner !== 0 && writer.isCurrent(this.brightnessOwner))) return;
    if (this.automaticBrightness) {
      this.loadBrightness();
      return;
    }
    this.brightnessOwner = writer.claim();
    const owner = this.brightnessOwner;
    const generation = ++this.brightnessGeneration;
    void ReaderWindowCoordinator.brightness().request(owner, readerBrightnessWindowValue(this.brightnessPercent))
      .catch((error: Error): void => {
        if (this.mounted && owner === this.brightnessOwner && generation === this.brightnessGeneration) {
          this.notifyPreferenceSaveFailure(error.message || '亮度调整失败', 'manga-brightness-fail');
        }
      });
  }

  private releaseBrightness(): void {
    const owner = this.brightnessOwner;
    this.brightnessOwner = 0;
    this.brightnessGeneration++;
    if (owner > 0) {
      void ReaderWindowCoordinator.brightness().release(owner).catch((): void => {
        /* Window may be retired with the reader. */
      });
    }
  }

  private canSavePageImage(): boolean {
    const controller = this.controller;
    return this.canAct() && !this.busy && !this.savingPageImage && !this.refreshingChapter &&
      this.adjacent === undefined && controller !== undefined && controller.chapter !== undefined &&
      controller.displayedOrdinal >= 0 && controller.displayedOrdinal < controller.totalPages;
  }

  private saveImageMessage(result: ReaderDocumentSaveResult): string | undefined {
    switch (result) {
      case 'saved': return '已保存当前页图片';
      case 'destinationNotEmpty': return '所选文件已有内容，请选择新文件';
      case 'failed': return '当前页图片保存失败，请重试';
      default: return undefined;
    }
  }

  private async saveCurrentPageImage(): Promise<void> {
    const controller = this.controller;
    const runtime = this.runtime;
    const chapter = controller?.chapter;
    const ordinal = controller?.displayedOrdinal ?? -1;
    if (runtime === undefined || controller === undefined || chapter === undefined || ordinal < 0 ||
      this.savingPageImage || !this.canAct() || this.adjacent !== undefined) return;
    const generation = this.generation;
    const current = (): boolean => this.current(generation) && this.controller === controller &&
      controller.chapter === chapter && controller.displayedOrdinal === ordinal && this.adjacent === undefined;
    if (!current()) return;
    this.savingPageImage = true;
    let result: ReaderDocumentSaveResult = 'failed';
    try {
      let resolved = controller.resolvePageResourceIdentity(ordinal);
      if (resolved === undefined) {
        const window = await new MangaSessionGateway(runtime).window(chapter, ordinal,
          Math.min(12, controller.totalPages - ordinal), current);
        const page = window.manifest.pages.find((item: MangaManifestPage): boolean => item.ordinal === ordinal);
        if (page === undefined) return;
        const windowPageRef = page.resourceRef;
        const request = window.resources.find((item: MangaResourceRequest): boolean => item.resourceRef === windowPageRef);
        resolved = controller.resolvePageResourceIdentity(ordinal, page, request);
        if (resolved === undefined) return;
      }
      const context = this.getUIContext().getHostContext() as common.UIAbilityContext | undefined;
      if (context !== undefined) {
        const bytes = await readingImageResourcesOf(runtime).readMangaImageForSave(resolved.identity,
          resolved.sourceRuleVersion, !this.offline && resolved.hasNetworkRequest, current);
        if (bytes !== undefined && current()) {
          const title = `${this.chapterTitle || chapter.chapterTitle || this.bookTitle || '漫画'} 第${ordinal + 1}页`;
          result = await new ReaderDocumentSaveHost(context).saveImage(bytes, title, current);
        }
      }
    } catch (error) {
      hilog.warn(0x5244, 'Reader', 'Manga save image failed: %{private}s', errorMessageOf(error));
    } finally {
      if (this.mounted) this.savingPageImage = false;
    }
    const message = this.saveImageMessage(result);
    if (message !== undefined && this.current(generation)) {
      this.transientFeedback.show((): Object => this.getUIContext(), { message },
        (): boolean => this.current(generation) && this.foreground);
    }
  }

  private notifyPreferenceSaveFailure(message: string, key: string = 'manga-prefs-save-fail'): void {
    if (!this.current()) return;
    this.transientFeedback.show(
      (): Object => this.getUIContext(),
      { message, tone: 'error', key },
      (): boolean => this.current() && this.foreground,
    );
  }

  private readConfirmedSettingsSnapshot(): ReaderSettingsSnapshot | undefined {
    const gateway = this.settingsGateway;
    if (gateway === undefined) return undefined;
    return readConfirmedGatewaySettings(gateway.writeFacts(), gateway.current());
  }

  private applyMangaPreferencesView(view: MangaReadingPreferencesView): void {
    const directionChanged = this.horizontal !== view.horizontal;
    if (directionChanged) this.horizontal = view.horizontal;
    if (this.fitMode !== view.fitMode) this.fitMode = view.fitMode;
    const fitChanged = this.syncEffectiveFit();
    if (this.showPageNumbers !== view.showPageNumbers) this.showPageNumbers = view.showPageNumbers;
    if (directionChanged || fitChanged) {
      const restoreTarget: MangaViewportOffset = { page: this.anchor.page, x: this.anchor.x, y: this.anchor.y };
      this.pendingAnchorRestore = restoreTarget;
      this.anchorLayoutKey = this.currentLayoutKey();
      this.clampPan(this.panX);
      if (directionChanged) {
        this.explicitContinuousPage = !this.horizontal ? restoreTarget.page : undefined;
        this.explicitContinuousScrollY = undefined;
        this.pendingContinuousSavePage = undefined;
        this.viewportEpoch++;
        this.syncContinuousRows();
        this.restore = restoreTarget;
      } else {
        this.scheduleAnchorRestore(restoreTarget);
        this.refreshTileResolution();
      }
    }
  }

  private preferenceSurfaceOwner(gateway: ReaderSettingsGateway | undefined): () => boolean {
    const sourceId = this.sourceId;
    const bookId = this.bookId;
    return (): boolean => this.mounted && this.settingsGateway === gateway && this.sourceId === sourceId &&
      this.bookId === bookId && this.isReaderIdentityCurrent();
  }

  private preferenceWriteOwner(gateway: ReaderSettingsGateway | undefined): () => boolean {
    return (): boolean => gateway !== undefined && this.isReaderIdentityCurrent();
  }

  private syncMangaSettingsFromGateway(): void {
    const synced = this.prefsCoordinator.syncFromGateway(
      this.readConfirmedSettingsSnapshot(),
      this.controller?.displayHints()?.fit,
    );
    if (synced !== undefined) {
      this.applyMangaPreferencesView(synced);
    }
  }

  private async commitMangaPreferences(
    nextPartial: Partial<MangaReadingPreferencesView>,
    patch: ReaderMangaPreferences,
  ): Promise<void> {
    if (!this.canAct()) return;
    this.rearmScreenAwake();
    const gateway = this.settingsGateway;
    const current = this.prefsCoordinator.captureOwner(this.preferenceSurfaceOwner(gateway));
    const nextFitMode = nextPartial.fitMode ?? this.fitMode;
    const nextView: MangaReadingPreferencesView = {
      horizontal: nextPartial.horizontal ?? this.horizontal,
      fitMode: nextFitMode,
      fit: nextPartial.fit ?? resolveEffectiveMangaFit(nextFitMode, this.controller?.displayHints()) === 'contain',
      showPageNumbers: nextPartial.showPageNumbers ?? this.showPageNumbers,
    };
    const ticket = this.prefsCoordinator.beginWrite(nextView);
    this.applyMangaPreferencesView(nextView);
    if (gateway === undefined) {
      this.prefsCoordinator.succeedWrite(ticket, undefined);
      return;
    }
    try {
      await gateway.updateMangaPreferences(patch, this.preferenceWriteOwner(gateway));
      if (current()) {
        const settled = this.prefsCoordinator.succeedWrite(
          ticket,
          this.readConfirmedSettingsSnapshot(),
          this.controller?.displayHints()?.fit,
        );
        if (settled !== undefined) this.applyMangaPreferencesView(settled);
      }
    } catch (error) {
      const message = errorMessageOf(error);
      if (!current()) {
        return;
      }
      const rollback = this.prefsCoordinator.failWrite(
        ticket,
        this.readConfirmedSettingsSnapshot(),
        this.controller?.displayHints()?.fit,
      );
      if (rollback !== undefined) {
        this.applyMangaPreferencesView(rollback);
      }
      hilog.warn(0x5244, 'Reader', 'Manga preference persist failed: %{private}s', message);
      this.notifyPreferenceSaveFailure('漫画设置保存失败，已恢复原设置');
    }
  }

  private async selectMangaBackground(targetScheme: 'day' | 'night', background: 'paper' | 'ink'): Promise<void> {
    if (!this.canAct()) return;
    this.rearmScreenAwake();
    const generation = this.generation;
    const gateway = this.settingsGateway;
    await coordinateMangaBackgroundSelection<ReaderMangaThemeRollback>({
      targetScheme,
      background,
      isCurrent: (): boolean => this.current(generation),
      selectTheme: (scheme: 'day' | 'night'): Promise<ReaderMangaThemeRollback> =>
        ReaderThemeHost.selectMangaWithRollback(scheme, (): boolean => this.current(generation)),
      confirmTheme: (rollback: ReaderMangaThemeRollback): void => ReaderThemeHost.confirmMangaThemeSelection(rollback),
      revertTheme: (rollback: ReaderMangaThemeRollback): Promise<boolean> =>
        ReaderThemeHost.revertMangaThemeSelection(rollback),
      persistBackground: (bg: 'paper' | 'ink'): Promise<void> =>
        gateway === undefined
          ? Promise.resolve()
          : gateway.updateMangaPreferences({ mangaBackground: bg }, this.preferenceWriteOwner(gateway)),
      onRevertFailure: (reason: string): void => {
        hilog.warn(0x5244, 'Reader', 'Manga theme revert failed: %{private}s', reason);
      },
      onFailure: (feedbackMessage: string, reason: string): void => {
        hilog.warn(0x5244, 'Reader', 'Manga background persist failed: %{private}s', reason);
        if (this.current(generation)) {
          this.notifyPreferenceSaveFailure(feedbackMessage, 'manga-bg-save-fail');
        }
      },
    });
  }

  private setFitMode(mode: 'source' | 'width' | 'contain'): void {
    void this.commitMangaPreferences(
      { fitMode: mode },
      { mangaFit: mode },
    );
  }

  private async performChapterRefresh(anchorOrdinal: number): Promise<void> {
    this.refreshingChapter = true;
    try {
      await this.controller?.refreshChapter(anchorOrdinal, this.confirmChapterPay);
      if (this.current()) {
        this.actionError = '';
        this.actionErrorScope = 'tile';
        if (this.controller?.replacementRecoveryRequired !== true) {
          const saved = this.controller?.savedLocation;
          this.resetViewport(this.ordinal(this.revision), saved?.x ?? 0, saved?.y ?? 0);
        } else {
          this.recoveryRequired = true;
          this.revision++;
        }
      }
    } catch (error) {
      if (this.current() && !isLoginCancelledError(error) &&
        !(error instanceof Error && error.message === 'MANGA_SESSION_CANCELLED')) {
        this.fail(mangaErrorCodeOf(error), 'chapterRefresh');
      }
    } finally {
      if (this.current()) this.refreshingChapter = false;
    }
  }

  private refreshCurrentChapter(): void {
    void this.act(async (): Promise<void> => {
      await this.performChapterRefresh(this.ordinal(this.revision));
    });
  }

  private controlPanelMaterial(): ReaderCustomSurfacePaint {
    return readerCustomSurfacePaint('controlPanel', this.navigationAppearance);
  }
  private modalSheetMaterial(): ReaderCustomSurfacePaint {
    return readerCustomSurfacePaint('modalSheet', this.navigationAppearance);
  }
  private panelFillColor(solidRole: 'TOK_CARD_BG' | 'TOK_READ_SURFACE'): ResourceColor {
    if (this.controlPanelMaterial().frosted) return Color.Transparent;
    if (solidRole === 'TOK_CARD_BG') return readerAppColor('TOK_CARD_BG', this.scheme);
    return readerSurfaceLayerSpec('controlPanel', this.scheme, 'solid').fill;
  }
  private panelBorderColor(solidFallbackRole: 'TOK_LINE' | 'TOK_READ_STRIP_LINE'): string {
    return this.controlPanelMaterial().frosted
      ? readerSurfaceLayerSpec('controlPanel', this.scheme, 'frosted').outline
      : readerAppColor(solidFallbackRole, this.scheme);
  }
  private floatingPanelShadow(): ShadowOptions {
    return this.controlPanelMaterial().frosted
      ? readerFrostedSurfaceElevation('floating', this.scheme)
      : readerSurfaceElevation('floating', this.scheme);
  }
  private moreMenuMaxHeight(): number {
    return resolveMangaMoreMenuMaxHeight(
      this.viewportHeight,
      this.insets(this.metrics).top,
      this.insets(this.metrics).bottom,
      this.scaledTopBarHeight(),
    );
  }
  private bottomDockMaxHeight(): number {
    return resolveMangaBottomDockMaxHeight(
      this.viewportHeight,
      this.insets(this.metrics).top,
      this.insets(this.metrics).bottom,
      this.scaledTopBarHeight(),
    );
  }
  private chapterStepHeight(): number {
    return readerScaledControlHeight(32, 16, this.fontScale());
  }
  private chapterStepRadius(): number {
    return Math.ceil(this.chapterStepHeight() / 2);
  }
  private pageBadgeHeight(): number {
    return readerScaledBarHeight(26, 15, this.fontScale(), 5);
  }
  private pageBadgeRadius(): number {
    return Math.ceil(this.pageBadgeHeight() / 2);
  }
  private boundaryBarHeight(): number {
    return readerScaledControlHeight(44, 17, this.fontScale());
  }
  private boundaryBarRadius(): number {
    return Math.ceil(this.boundaryBarHeight() / 2);
  }
  private boundaryBarMaxWidth(): number {
    return Math.max(200, this.viewportWidth - 24 - this.insets(this.metrics).left - this.insets(this.metrics).right);
  }
  private isFatalOpenError(): boolean {
    return !this.hasViewportGeometry(this.revision) && this.error.length > 0;
  }
  private feedbackBottomMargin(): number {
    const dockVisible = this.controls && !this.directory && !this.isFatalOpenError();
    const badgeVisible = this.showPageNumbers && !this.controls && !this.directory && this.count(this.revision) > 0;
    return resolveMangaFeedbackBottomMargin(
      this.insets(this.metrics).bottom,
      dockVisible,
      this.bottomDockHeight,
      badgeVisible,
      this.pageBadgeHeight(),
    );
  }
  private resetDefaultsHeight(): number {
    return readerScaledControlHeight(42, 18, this.fontScale());
  }
  private sourceActionHeight(): number {
    return readerScaledControlHeight(32, TYPE_READER_CONTROL_SOURCE_ACTION.lineHeightFp, this.fontScale());
  }
  private catalogSortHeight(): number {
    return readerScaledControlHeight(36, 16, this.fontScale());
  }
  private catalogLocateHeight(): number {
    return readerScaledControlHeight(38, 16, this.fontScale());
  }
  private recoveryButtonHeight(): number {
    return readerScaledControlHeight(34, 17, this.fontScale());
  }
  private catalogSortTouchRegion(): Rectangle {
    const h = this.catalogSortHeight();
    return { x: 0, y: h < 44 ? -(44 - h) / 2 : 0, width: '100%', height: Math.max(44, h) };
  }
  private catalogLocateTouchRegion(): Rectangle {
    const h = this.catalogLocateHeight();
    return { x: 0, y: h < 44 ? -(44 - h) / 2 : 0, width: '100%', height: Math.max(44, h) };
  }
  private catalogDrawerBottomPadding(): number {
    const keyboardBottom = Math.max(0, ReaderWindowCoordinator.metrics().keyboardInsets.bottom);
    return Math.max(this.insets(this.metrics).bottom, keyboardBottom);
  }
  private pageStateTopPadding(): number {
    return resolveMangaRecoveryBannerTop(
      this.insets(this.metrics).top,
      this.controls || this.isFatalOpenError(),
      this.scaledTopBarHeight(),
    );
  }

  @Builder private tools() {
    Stack({ alignContent: Alignment.Top }) {
      if (this.more) {
        Stack()
          .width('100%')
          .height('100%')
          .backgroundColor(Color.Transparent)
          .hitTestBehavior(HitTestMode.Default)
          .accessibilityText('关闭更多菜单')
          .zIndex(1)
          .onClick((): void => {
            if (this.canAct()) { this.more = false; this.syncWindow(); }
          });
      }
      Column({ space: 6 }) {
        ReaderReadingTopBar({ variant: 'manga', bookTitle: this.bookTitle || this.remoteSession?.book.title || '漫画阅读',
          subtitle: this.chapterTitle, subtitleSource: this.sourceName, scheme: this.scheme, inputEnabled: this.canAct(),
          leading: (): void => { this.topBarBack(); }, trailing: (): void => { this.topBarActions(); } });
        if (this.more) {
          this.moreMenuPopover();
        }
      }
        .padding(resolveMangaToolsPadding(
          this.insets(this.metrics).top,
          this.insets(this.metrics).left,
          this.insets(this.metrics).right,
        ))
        .width('100%')
        .alignItems(HorizontalAlign.End)
        .transition(this.controlTransition(-8))
        .hitTestBehavior(HitTestMode.Transparent)
        .zIndex(2);
    }
      .width('100%')
      .height('100%')
      .hitTestBehavior(HitTestMode.Transparent)
      .zIndex(5);
  }

  private moreMenuKey($$: MangaMoreMenuRowInput): string {
    return $$.key ?? $$.symbol;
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
      .mangaPress(this.buttonMotion(`menu-${this.moreMenuKey($$)}`, $$.enabled))
      .attributeModifier(this.buttonFeedback(`menu-${this.moreMenuKey($$)}`, Color.Transparent, 8, $$.enabled))
      .width('100%').constraintSize({ minHeight: readerScaledControlHeight(44, 18, this.fontScale()) })
      .padding({ top: 6, bottom: 6 })
      .enabled($$.enabled)
      .accessibilityText($$.label)
      .onClick((): void => { if (!this.canAct()) return; this.more = false; $$.action(); });
  }

  @Builder private moreMenuPopover() {
    Column() {
      Scroll() {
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
          Divider().color(readerAppColor('TOK_LINE', this.scheme)).strokeWidth(TOK_BORDER_W);
          this.moreMenuRow({ symbol: 'download', key: 'saveImage', label: '保存当前页图片',
            enabled: this.canSavePageImage(),
            action: (): void => { void this.saveCurrentPageImage(); } });
          if (this.downloadEnabled && !this.directory) {
            Divider().color(readerAppColor('TOK_LINE', this.scheme)).strokeWidth(TOK_BORDER_W);
            this.moreMenuRow({ symbol: 'download', label: '下载管理', enabled: true,
              action: (): void => { void this.loadDownloads(); } });
          }
          if (this.onOpenDownloads !== undefined) {
            Divider().color(readerAppColor('TOK_LINE', this.scheme)).strokeWidth(TOK_BORDER_W);
            this.moreMenuRow({ symbol: 'download', key: 'openDownloads', label: '全局下载管理', enabled: true,
              action: (): void => { this.onOpenDownloads?.(); } });
          }
        }.width('100%').padding({ top: 4, bottom: 4 });
      }
        .width('100%')
        .constraintSize({ maxHeight: this.moreMenuMaxHeight() })
        .scrollBar(BarState.Auto)
        .border({
          width: TOK_BORDER_W,
          color: this.panelBorderColor('TOK_LINE'),
        })
        .borderRadius(16)
        .backgroundColor(this.panelFillColor('TOK_CARD_BG'))
        .backgroundEffect(this.controlPanelMaterial().frosted ? readerFrostedPanelMaterial(this.scheme) : undefined, READER_EFFECT_SYS_OPTIONS)
        .clip(true);
    }
      .transition(this.controlTransition(-6, 'dropdown.menu.expand', 'dropdown.menu.collapse'))
      .width(184).borderRadius(16).margin({ right: 4 }).clip(false)
      .shadow(readerFloatingHudShadow(this.scheme, 'top', this.controlPanelMaterial().frosted))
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
      .layoutWeight(1).constraintSize({ minHeight: readerScaledControlHeight(52, 16, this.fontScale()) })
      .padding({ top: 4, bottom: 4 })
      .accessibilityText($$.label)
      .onClick((): void => { if (this.canAct()) $$.action(); });
  }

  @Builder private bottomDock() {
    Column() {
      Scroll() {
        Column({ space: 8 }) {
          Row({ space: 8 }) {
            Button({ type: ButtonType.Normal, stateEffect: false }) {
              Row({ space: 3 }) {
                ReaderSymbolIcon({
                  symbol: readerUiSymbol('chevronLeft'), iconSize: 13,
                  iconColor: readerAppColor('TOK_READ_INK', this.scheme),
                });
                Text('上一话')
                  .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM).fontWeight(FontWeight.Medium)
                  .fontSize(12).lineHeight('16fp')
                  .fontColor(readerAppColor('TOK_READ_INK', this.scheme))
                  .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
              }.alignItems(VerticalAlign.Center);
            }
              .id('reader-manga-prev-chapter')
              .constraintSize({ minHeight: this.chapterStepHeight() })
              .padding({ left: 8, right: 10, top: 4, bottom: 4 }).borderRadius(this.chapterStepRadius())
              .responseRegion(readerUnionTouchRegion('100%', this.chapterStepHeight()))
              .mangaPress(this.buttonMotion('prevChapter',
                this.chapterStepAvailability(this.revision).hasPrevious,
                this.chapterStepAvailability(this.revision).hasPrevious ? 1 : 0.4))
              .attributeModifier(this.buttonFeedback('prevChapter', Color.Transparent, this.chapterStepRadius(),
                this.chapterStepAvailability(this.revision).hasPrevious))
              .enabled(this.chapterStepAvailability(this.revision).hasPrevious)
              .accessibilityText('上一话')
              .accessibilityDescription('上一话')
              .onClick((): void => { this.stepChapter(-1); });

            Text(this.chapterTitle || '当前话')
              .layoutWeight(1)
              .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM).fontWeight(FontWeight.Medium)
              .fontSize(12).lineHeight('16fp')
              .fontColor(readerAppColor('TOK_READ_MUTED', this.scheme))
              .textAlign(TextAlign.Center)
              .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });

            Button({ type: ButtonType.Normal, stateEffect: false }) {
              Row({ space: 3 }) {
                Text('下一话')
                  .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM).fontWeight(FontWeight.Medium)
                  .fontSize(12).lineHeight('16fp')
                  .fontColor(readerAppColor('TOK_READ_INK', this.scheme))
                  .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
                ReaderSymbolIcon({
                  symbol: readerUiSymbol('chevronRight'), iconSize: 13,
                  iconColor: readerAppColor('TOK_READ_INK', this.scheme),
                });
              }.alignItems(VerticalAlign.Center);
            }
              .id('reader-manga-next-chapter')
              .constraintSize({ minHeight: this.chapterStepHeight() })
              .padding({ left: 10, right: 8, top: 4, bottom: 4 }).borderRadius(this.chapterStepRadius())
              .responseRegion(readerUnionTouchRegion('100%', this.chapterStepHeight()))
              .mangaPress(this.buttonMotion('nextChapter',
                this.chapterStepAvailability(this.revision).hasNext,
                this.chapterStepAvailability(this.revision).hasNext ? 1 : 0.4))
              .attributeModifier(this.buttonFeedback('nextChapter', Color.Transparent, this.chapterStepRadius(),
                this.chapterStepAvailability(this.revision).hasNext))
              .enabled(this.chapterStepAvailability(this.revision).hasNext)
              .accessibilityText('下一话')
              .accessibilityDescription('下一话')
              .onClick((): void => { this.stepChapter(1); });
          }.width('100%').padding({ left: 4, right: 4 }).margin({ bottom: 4 }).alignItems(VerticalAlign.Center);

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
                this.pageIndicator(this.revision).canPreviousPage,
                this.pageIndicator(this.revision).canPreviousPage ? 1 : 0.4))
              .attributeModifier(this.buttonFeedback('previous', Color.Transparent, 16,
                this.pageIndicator(this.revision).canPreviousPage))
              .enabled(this.pageIndicator(this.revision).canPreviousPage)
              .accessibilityText('上一页')
              .accessibilityDescription('上一页')
              .onClick((): void => { void this.turn(-1); });

            Slider({
              value: this.pageIndicator(this.revision).sliderValue,
              min: this.pageIndicator(this.revision).sliderMin,
              max: this.pageIndicator(this.revision).sliderMax,
              step: 1,
            })
              .accessibilityText('漫画页码').id('reader-manga-page-slider').enabled(this.pageIndicator(this.revision).sliderEnabled)
              .selectedColor(readerAppColor('TOK_READ_PRIMARY', this.scheme))
              .blockColor(readerAppColor('TOK_READ_PRIMARY', this.scheme))
              .trackColor(readerAppColor('TOK_READ_SLIDER_TRACK', this.scheme))
              .layoutWeight(1)
              .onChange((value: number, mode: SliderChangeMode): void => {
                const total = this.count(this.revision);
                if (total <= 1) return;
                if (mode === SliderChangeMode.Begin || mode === SliderChangeMode.Moving) {
                  this.sliderPreviewPage = resolveMangaSliderPageIndex(value, total);
                  return;
                }
                if (mode === SliderChangeMode.End || mode === SliderChangeMode.Click) {
                  const next = resolveMangaSliderPageIndex(value, total);
                  if (next === this.ordinal(this.revision) || !this.canAct() || this.busy || this.adjacent !== undefined) {
                    this.sliderPreviewPage = -1;
                    return;
                  }
                  this.sliderPreviewPage = next;
                  void this.act(async (): Promise<void> => {
                    const liveTotal = this.count(this.revision);
                    if (liveTotal <= 1) return;
                    const target = resolveMangaSliderPageIndex(value, liveTotal);
                    if (target === this.ordinal(this.revision)) return;
                    await this.navigateToPage(target);
                  }).finally((): void => {
                    if (this.current()) this.sliderPreviewPage = -1;
                  });
                }
              });

            Row({ space: 2 }) {
              Text(this.pageIndicator(this.revision).text)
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
                this.pageIndicator(this.revision).canNextPage,
                this.pageIndicator(this.revision).canNextPage ? 1 : 0.4))
              .attributeModifier(this.buttonFeedback('next', Color.Transparent, 16,
                this.pageIndicator(this.revision).canNextPage))
              .enabled(this.pageIndicator(this.revision).canNextPage)
              .accessibilityText('下一页')
              .accessibilityDescription('下一页')
              .onClick((): void => { void this.turn(1); });
          }.width('100%').padding({ left: 6, right: 6 }).alignItems(VerticalAlign.Center);

          Divider().color(readerAppColor('TOK_LINE', this.scheme)).strokeWidth(TOK_BORDER_W);

          Row({ space: 8 }) {
            this.dockFooterButton({ symbol: 'directory', label: '目录',
              action: (): void => { void this.act((): void => this.toggleDirectory()); } });
            this.dockFooterButton({ symbol: 'switchHorizontal', label: '阅读方式',
              action: (): void => { this.more = false; this.modeSheet = true; this.resetGesture('modeSheet'); this.syncWindow(); } });
            this.dockFooterButton({ symbol: 'settings', label: '设置',
              action: (): void => { this.more = false; this.settingsSheet = true; this.resetGesture('settingsSheet'); this.syncWindow(); } });
          }.width('100%').alignItems(VerticalAlign.Center);
        }.width('100%').padding({ left: 12, right: 12, top: 10, bottom: 10 });
      }
        .width('100%')
        .constraintSize({ maxHeight: this.bottomDockMaxHeight() })
        .scrollBar(BarState.Auto)
        .border({
          width: TOK_BORDER_W,
          color: this.panelBorderColor('TOK_READ_STRIP_LINE'),
        })
        .borderRadius(24)
        .backgroundColor(this.panelFillColor('TOK_READ_SURFACE'))
        .backgroundEffect(this.controlPanelMaterial().frosted ? readerFrostedPanelMaterial(this.scheme) : undefined, READER_EFFECT_SYS_OPTIONS)
        .clip(true);
    }
      .width(resolveMangaDockWidth(this.viewportWidth, this.insets(this.metrics).left, this.insets(this.metrics).right))
      .borderRadius(24)
      .shadow(readerFloatingHudShadow(this.scheme, 'bottom', this.controlPanelMaterial().frosted))
      .clip(false)
      .transition(this.controlTransition(18))
      .margin({
        left: this.insets(this.metrics).left,
        right: this.insets(this.metrics).right,
        bottom: Math.max(16, this.insets(this.metrics).bottom + 10),
      })
      .onAreaChange((_old: Area, area: Area): void => {
        const h = readerPageAreaLength(area.height);
        if (Number.isFinite(h) && h > 0 && Math.abs(h - this.bottomDockHeight) > 0.5) {
          this.bottomDockHeight = h;
        }
      })
      .onTouch((event: TouchEvent): void => event.stopPropagation());
  }

  @Builder private pageBadge() {
    Row({ space: 6 }) {
      Text(`${this.chapterTitle ? `${this.chapterTitle} · ` : ''}${this.pageIndicator(this.revision).text}`)
        .fontSize(11).lineHeight('15fp').fontFeature('"tnum" 1').fontWeight(FontWeight.Medium)
        .fontColor(readerAppColor('TOK_READ_INK', this.scheme))
        .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
    }
      .transition(this.controlTransition(6))
      .constraintSize({ maxWidth: 230, minHeight: this.pageBadgeHeight() })
      .padding({ left: 10, right: 10, top: 5, bottom: 5 })
      .border({ width: TOK_BORDER_W, color: this.panelBorderColor('TOK_LINE') })
      .borderRadius(this.pageBadgeRadius())
      .backgroundColor(this.panelFillColor('TOK_READ_SURFACE'))
      .backgroundEffect(this.controlPanelMaterial().frosted ? readerFrostedPanelMaterial(this.scheme) : undefined, READER_EFFECT_SYS_OPTIONS)
      .clip(true)
      .margin({ left: Math.max(12, this.insets(this.metrics).left + 12), bottom: Math.max(16, this.insets(this.metrics).bottom + 10) })
      .hitTestBehavior(HitTestMode.None);
  }

  private boundaryFeedbackText(): string {
    const nextInfo = this.adjacentChapterInfo(1);
    if (nextInfo.hasTarget) {
      const title = nextInfo.title ?? '';
      return this.boundaryPullRatio >= 1 ? `释放进入下一话：${title}` : `上拉进入下一话：${title}`;
    }
    if (nextInfo.known) return '已读至最新一话 · 返回继续';
    return '已读至本章末尾 · 打开目录切换';
  }

  private statusBarBackingVisible(): boolean {
    return this.isChromeVisible();
  }

  @Builder private statusBarBacking() {
    Row()
      .width('100%')
      .height(Math.max(0, this.insets(this.metrics).top))
      .backgroundColor(this.paper())
      .hitTestBehavior(HitTestMode.None)
      .accessibilityLevel('no')
      .zIndex(4);
  }

  @Builder private boundaryFeedbackBar() {
    Column() {
      Row({ space: 8 }) {
        ReaderSymbolIcon({
          symbol: readerUiSymbol('chevronDown'), iconSize: 14,
          iconColor: readerAppColor('TOK_READ_PRIMARY', this.scheme),
          iconRotation: this.adjacentChapterInfo(1).hasTarget && this.boundaryPullRatio >= 1 ? 180 : 0,
        });
        Text(this.boundaryFeedbackText())
          .constraintSize({ maxWidth: Math.max(120, this.boundaryBarMaxWidth() - 54) })
          .layoutWeight(1)
          .fontSize(12.5).lineHeight('17fp').fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor('TOK_READ_PRIMARY', this.scheme))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
      }
        .constraintSize({ minHeight: this.boundaryBarHeight(), maxWidth: this.boundaryBarMaxWidth() })
        .padding({ left: 16, right: 16, top: 8, bottom: 8 })
        .border({ width: TOK_BORDER_W, color: this.panelBorderColor('TOK_READ_STRIP_LINE') })
        .borderRadius(this.boundaryBarRadius())
        .backgroundColor(this.panelFillColor('TOK_READ_SURFACE'))
        .backgroundEffect(this.controlPanelMaterial().frosted ? readerFrostedPanelMaterial(this.scheme) : undefined, READER_EFFECT_SYS_OPTIONS)
        .clip(true);
    }
      .borderRadius(this.boundaryBarRadius())
      .shadow(this.floatingPanelShadow())
      .clip(false)
      .opacity(Math.max(0.35, this.boundaryPullRatio))
      .translate({ y: Math.max(-24, this.boundaryPullOffsetVp * 0.28) })
      .margin({ bottom: this.feedbackBottomMargin() })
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
            .layoutWeight(1).constraintSize({ minHeight: readerScaledControlHeight(46, 18, this.fontScale()) })
            .padding({ top: 6, bottom: 6 }).borderRadius(12)
            .fontSize(13.5).fontWeight(FontWeight.Medium)
            .fontColor(readerAppColor(!this.horizontal ? 'TOK_ON_PRIMARY' : 'TOK_INK', this.scheme))
            .mangaPress(this.buttonMotion('vertical'))
            .attributeModifier(this.buttonFeedback('vertical',
              readerAppColor(!this.horizontal ? 'TOK_READ_PRIMARY' : 'TOK_SURFACE_FIELD', this.scheme), 12))
            .accessibilitySelected(!this.horizontal)
            .onClick((): void => {
              void this.commitMangaPreferences({ horizontal: false }, { mangaDirection: 'vertical' });
            });
          Button('横向分页', { type: ButtonType.Normal, stateEffect: false })
            .layoutWeight(1).constraintSize({ minHeight: readerScaledControlHeight(46, 18, this.fontScale()) })
            .padding({ top: 6, bottom: 6 }).borderRadius(12)
            .fontSize(13.5).fontWeight(FontWeight.Medium)
            .fontColor(readerAppColor(this.horizontal ? 'TOK_ON_PRIMARY' : 'TOK_INK', this.scheme))
            .mangaPress(this.buttonMotion('horizontal'))
            .attributeModifier(this.buttonFeedback('horizontal',
              readerAppColor(this.horizontal ? 'TOK_READ_PRIMARY' : 'TOK_SURFACE_FIELD', this.scheme), 12))
            .accessibilitySelected(this.horizontal)
            .onClick((): void => {
              void this.commitMangaPreferences({ horizontal: true }, { mangaDirection: 'horizontal' });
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
                .width('100%').constraintSize({ minHeight: readerScaledControlHeight(44, 18, this.fontScale()) })
                .padding({ top: 6, bottom: 6 })
                .border({ width: TOK_BORDER_W, color: readerAppColor(this.fitMode === mode ? 'TOK_PRIMARY_BORDER' : 'TOK_LINE', this.scheme) })
                .borderRadius(12)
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
            .layoutWeight(1).constraintSize({ minHeight: readerScaledControlHeight(48, 19, this.fontScale()) })
            .padding({ top: 6, bottom: 6 }).borderRadius(14).fontSize(14).fontWeight(FontWeight.Medium)
            .fontColor(readerAppColor(this.scheme === 'day' ? 'TOK_ON_PRIMARY' : 'TOK_INK', this.scheme))
            .mangaPress(this.buttonMotion('paper'))
            .attributeModifier(this.buttonFeedback('paper',
              readerAppColor(this.scheme === 'day' ? 'TOK_READ_PRIMARY' : 'TOK_SURFACE_FIELD', this.scheme), 14))
            .accessibilitySelected(this.scheme === 'day')
            .onClick((): void => {
              void this.selectMangaBackground('day', 'paper');
            });
          Button('深墨', { type: ButtonType.Normal, stateEffect: false })
            .layoutWeight(1).constraintSize({ minHeight: readerScaledControlHeight(48, 19, this.fontScale()) })
            .padding({ top: 6, bottom: 6 }).borderRadius(14).fontSize(14).fontWeight(FontWeight.Medium)
            .fontColor(readerAppColor(this.scheme === 'night' ? 'TOK_ON_PRIMARY' : 'TOK_INK', this.scheme))
            .mangaPress(this.buttonMotion('ink'))
            .attributeModifier(this.buttonFeedback('ink',
              readerAppColor(this.scheme === 'night' ? 'TOK_READ_PRIMARY' : 'TOK_SURFACE_FIELD', this.scheme), 14))
            .accessibilitySelected(this.scheme === 'night')
            .onClick((): void => {
              void this.selectMangaBackground('night', 'ink');
            });
        }.width('100%');
      }.width('100%');

      Column({ space: 8 }) {
        Row({ space: 8 }) {
          Text('亮度')
            .fontFamily(READER_FONT_NOTO_SANS_SC_UI_BOLD).fontSize(13).lineHeight('18fp').fontWeight(FontWeight.Bold)
            .fontColor(readerAppColor('TOK_INK', this.scheme)).layoutWeight(1);
          Text(this.automaticBrightness ? '跟随系统' : `${Math.round(this.brightnessPercent)}%`)
            .fontSize(11).lineHeight('16fp')
            .fontColor(readerAppColor('TOK_MUTED', this.scheme));
          ReaderToggle({
            value: this.automaticBrightness,
            accessibilityLabel: '亮度跟随系统',
            inputIdentity: 'reader-manga-brightness-auto',
            actionEnabled: true,
            onToggle: (enabled: boolean): void => {
              if (this.canAct() && enabled !== this.automaticBrightness) this.setBrightness(this.brightnessPercent, enabled);
            },
          });
        }.width('100%').alignItems(VerticalAlign.Center);
        Slider({ value: this.brightnessPercent, min: 1, max: 100, step: 1 })
          .width('100%').height(44)
          .selectedColor(readerAppColor('TOK_READ_PRIMARY', this.scheme))
          .blockColor(readerAppColor('TOK_READ_PRIMARY', this.scheme))
          .trackColor(readerAppColor('TOK_LINE', this.scheme))
          .onChange((value: number, mode: SliderChangeMode): void => this.changeBrightnessSlider(value, mode))
          .accessibilityText('阅读亮度');
      }
        .width('100%')
        .padding({ left: 14, right: 12, top: 8, bottom: 4 })
        .borderRadius(14)
        .backgroundColor(readerAppColor('TOK_SURFACE_FIELD', this.scheme));

      Row({ space: 10 }) {
        Text('常驻左下角页码').fontSize(14).lineHeight('19fp').fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor('TOK_INK', this.scheme)).layoutWeight(1);
        ReaderToggle({
          value: this.showPageNumbers,
          accessibilityLabel: '常驻左下角页码',
          inputIdentity: 'reader-manga-page-numbers',
          onToggle: (enabled: boolean): void => {
            void this.commitMangaPreferences({ showPageNumbers: enabled }, { mangaPageNumbers: enabled });
          },
        });
      }
        .width('100%').constraintSize({ minHeight: readerScaledControlHeight(48, 19, this.fontScale()) })
        .padding({ left: 14, right: 12, top: 6, bottom: 6 }).borderRadius(14)
        .backgroundColor(readerAppColor('TOK_SURFACE_FIELD', this.scheme));

      Button('恢复默认设置', { type: ButtonType.Normal, stateEffect: false })
        .width('100%').constraintSize({ minHeight: this.resetDefaultsHeight() })
        .padding({ left: 14, right: 14, top: 6, bottom: 6 })
        .fontSize(13.5).fontWeight(FontWeight.Medium)
        .fontColor(readerAppColor('TOK_INK', this.scheme))
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
        .borderRadius(Math.ceil(this.resetDefaultsHeight() / 2))
        .responseRegion(readerUnionTouchRegion('100%', Math.max(44, this.resetDefaultsHeight())))
        .mangaPress(this.buttonMotion('defaults'))
        .attributeModifier(this.buttonFeedback('defaults', readerAppColor('TOK_SURFACE_FIELD', this.scheme),
          Math.ceil(this.resetDefaultsHeight() / 2)))
        .onClick((): void => {
          this.setBrightness(this.brightnessPercent, true);
          void this.commitMangaPreferences(
            { horizontal: false, fitMode: 'source', showPageNumbers: true },
            { mangaDirection: 'vertical', mangaFit: 'source', mangaPageNumbers: true },
          );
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
      .accessibilityText('退出阅读，返回上一页').onClick((): void => { void this.exit('explicit'); });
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
      }.constraintSize({ minWidth: 48, minHeight: this.sourceActionHeight() })
        .padding({ left: 8, right: 10, top: 4, bottom: 4 })
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
        .borderRadius(Math.ceil(this.sourceActionHeight() / 2))
        .responseRegion(readerUnionTouchRegion('100%', this.sourceActionHeight()))
        .mangaPress(this.buttonMotion('source'))
        .attributeModifier(this.buttonFeedback('source', readerAppColor('TOK_SURFACE_FIELD', this.scheme),
          Math.ceil(this.sourceActionHeight() / 2)))
        .id(sourceSwitchTriggerFocusId(this.sourceId, this.bookId, 'manga-source')).accessibilityText('换源')
        .onClick((): void => { void this.act((): void => { this.more = false; this.onSwitchSource(sourceSwitchTriggerFocusId(this.sourceId, this.bookId, 'manga-source')); }); });
      Stack({ alignContent: Alignment.Center }) {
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
          .onClick((): void => { if (this.canAct()) { this.more = !this.more; this.syncWindow(); } });
        if (this.downloadEnabled) {
          this.downloadPopup();
        }
      }.width(32).height(32).clip(false);
    }.alignItems(VerticalAlign.Center);
  }

  @Builder private downloadPopup() {
    this.downloadPopupHost({ visible: this.downloads && !this.directory });
  }

  @Builder private downloadPopupHost($$: MangaDownloadPopupInput) {
    ReaderMangaDownloadPopup({ visible: $$.visible, anchorOnly: true, reduceMotion: this.reduceMotion, generation: this.downloadGeneration,
      availableWidth: this.viewportWidth, actions: this.downloadActions, loading: this.downloadLoading,
      directoryRecovery: this.directoryRecovery, recoveryActive: this.canAct(), failureMessage: this.downloadError,
      onOpen: (): void => { void this.loadDownloads(); },
      onClosed: (generation: number): void => { if (generation === this.downloadGeneration) { this.downloads = false; this.syncWindow(); } },
      onRetry: (generation: number): void => { if (generation === this.downloadGeneration) void this.loadDownloads(this.downloadChapter); },
      onAction: (action: MangaDownloadActionId, generation: number): void => {
        if (!this.canAct() || generation !== this.downloadGeneration) return;
        const chapter = this.downloadChapter;
        this.downloads = false; this.downloadGeneration++; this.syncWindow();
        void this.act((): Promise<void> => this.onDownloadAction(action, chapter));
      },
      onReconcileOffline: (generation: number, presentation: string, popup: number): void => {
        if (this.canAct() && popup === this.downloadGeneration) this.onReconcileOffline(generation, presentation);
      },
      onContinueOffline: (generation: number, presentation: string, popup: number): void => {
        if (this.canAct() && popup === this.downloadGeneration) this.onContinueOffline(generation, presentation);
      },
    });
  }

  @Builder private catalogFallback() {
    Column({ space: 8 }) {
      Text(this.query.trim().length > 0 ? '未找到匹配话目' : '暂无目录')
        .fontSize(13)
        .fontColor(readerAppColor('TOK_MUTED', this.scheme));
    }.width('100%').padding({ top: 24, bottom: 24 }).alignItems(HorizontalAlign.Center);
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
          directoryDismissRevision: this.directoryDismissRevision,
          onTextChange: (value: string): void => { this.query = value; },
          onSubmit: (): void => { this.dismissDirectorySearch(); },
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
          .constraintSize({ minHeight: this.catalogSortHeight() })
          .padding({ left: 12, right: 12, top: 4, bottom: 4 })
          .responseRegion(this.catalogSortTouchRegion())
          .border({ width: TOK_BORDER_W, color: readerAppColor(this.ascending ? 'TOK_LINE' : 'TOK_PRIMARY_BORDER', this.scheme) })
          .borderRadius(Math.ceil(this.catalogSortHeight() / 2))
          .mangaPress(this.buttonMotion('sort'))
          .attributeModifier(this.buttonFeedback('sort',
            readerAppColor(this.ascending ? 'TOK_SURFACE_FIELD' : 'TOK_PRIMARY_SOFT', this.scheme),
            Math.ceil(this.catalogSortHeight() / 2)))
          .accessibilityText(this.ascending ? '正序排列' : '倒序排列')
          .accessibilitySelected(!this.ascending)
          .onClick((): void => { if (this.canAct()) this.ascending = !this.ascending; });
        if (this.downloadEnabled) {
          Stack({ alignContent: Alignment.Center }) {
            Button({ type: ButtonType.Circle, stateEffect: false }) {
              ReaderSymbolIcon({
                symbol: readerUiSymbol('download'), iconSize: 16,
                iconColor: readerAppColor('TOK_INK', this.scheme),
              });
            }
              .width(36).height(36).padding(0)
              .responseRegion({ x: -4, y: -4, width: 44, height: 44 })
              .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
              .borderRadius(18)
              .mangaPress(this.buttonMotion('download'))
              .attributeModifier(this.buttonFeedback('download', readerAppColor('TOK_SURFACE_FIELD', this.scheme), 18))
              .accessibilityText('下载管理')
              .onClick((): void => { void this.loadDownloads(); });
            this.downloadPopupHost({ visible: this.downloads && this.directory });
          }.width(36).height(36).clip(false);
        }
      }.width('100%').padding({ bottom: 6 }).border({ width: { bottom: TOK_BORDER_W }, color: readerAppColor('TOK_LINE', this.scheme) });

      ReaderDirectoryNavigationSurface({
        sourceId: this.sourceId,
        bookId: this.bookId,
        mangaDisplay: true,
        compactSheet: true,
        mangaQuickDisplay: true,
        scroller: this.directoryScroller,
        directoryEntriesRevision: this.revision,
        inputCurrent: (): boolean => this.canAct() && this.directory,
        chapterInputCurrent: (_chapter: LocalReadingTocEntry): boolean => this.canAct() && this.directory,
        chapterEntries: this.directoryProjection,
        query: this.query,
        ascending: this.ascending,
        currentChapterIndex: this.revision >= 0 ? (this.controller?.chapter?.chapterIndex ?? this.directoryCurrentChapterIndex) : this.directoryCurrentChapterIndex,
        currentChapterOffsetScalar: this.revision >= 0 ? Math.max(0, Math.floor(this.anchor.y * 1000)) : 0,
        locateCurrentRevision: this.locate,
        openRevision: this.revision >= 0 ? this.committedChapter : this.committedChapter,
        chapterDownloadEnabled: this.downloadEnabled,
        chapterDownloadActionsEnabled: this.downloadEnabled,
        onClearSearch: (): void => { if (this.canAct()) this.query = ''; },
        fallbackBuilder: (): void => { this.catalogFallback(); },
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
          .layoutWeight(1).constraintSize({ minHeight: this.catalogLocateHeight() })
          .padding({ top: 4, bottom: 4 }).borderRadius(Math.ceil(this.catalogLocateHeight() / 2))
          .responseRegion(this.catalogLocateTouchRegion())
          .mangaPress(this.buttonMotion('locate'))
          .attributeModifier(this.buttonFeedback('locate', readerAppColor('TOK_PRIMARY_SOFT', this.scheme),
            Math.ceil(this.catalogLocateHeight() / 2)))
          .onClick((): void => { if (this.canAct()) { this.query = ''; this.locate++; } });
      }
        .width('100%').padding(5)
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
        .borderRadius(24)
        .backgroundColor(readerAppColor('TOK_SURFACE_ELEVATED', this.scheme))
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
        Stack().width('100%').height('100%').attributeModifier(new ReaderModalScrimModifier(this.navigationAppearance,
          this.scheme, readerAppColor(resolveSheetSpec('bookshelf-book-action').hostMaskRole, this.scheme), false))
          .expandSafeArea([SafeAreaType.SYSTEM, SafeAreaType.CUTOUT],
            [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM, SafeAreaEdge.START, SafeAreaEdge.END])
          .transition(TransitionEffect.OPACITY.animation(readerMotionAnimateParam('app.sheet.scrim', this.reduceMotion)))
          .onClick((): void => this.toggleDirectory());
        Column() {
          this.catalogHeader();
          Column() { this.catalogBody(); }.layoutWeight(1).width('100%');
        }
          .transition(this.drawerTransition())
          .width(336 + this.insets(this.metrics).right).height('100%')
          .border({
            width: { left: TOK_BORDER_W },
            color: readerSurfaceLayerSpec('modalSheet', this.scheme, this.modalSheetMaterial().frosted ? 'frosted' : 'solid').outline,
          })
          .borderRadius({ topLeft: 22, bottomLeft: 22 })
          .backgroundColor(this.modalSheetMaterial().frosted ? Color.Transparent :
            readerSurfaceLayerSpec('modalSheet', this.scheme, 'solid').fill)
          .backgroundEffect(this.modalSheetMaterial().frosted ? readerFrostedSheetMaterial(this.scheme) : undefined, READER_EFFECT_SYS_OPTIONS)
          .clip(true)
          .padding({
            top: this.insets(this.metrics).top,
            right: this.insets(this.metrics).right,
            bottom: this.catalogDrawerBottomPadding(),
          })
          .onTouch((event: TouchEvent): void => event.stopPropagation());
      }.width('100%').height('100%').zIndex(6);
    }
  }

  private cancelPendingReplacement(): void {
    this.replacementTargetSheet = false;
    this.controller?.cancelReplacement();
    this.recoveryRequired = this.controller?.recoveryRequired === true;
    this.syncWindow();
  }

  @Builder private replacementTargetSheetHeader() {
    ReaderBoundedSurfaceHeader({
      specId: 'bookshelf-book-action',
      scheme: this.scheme === 'night' ? 'night' : 'day',
      title: '选择新版页码',
      showCloseButton: true,
      onClose: (): void => { this.replacementTargetSheet = false; this.syncWindow(); },
    });
  }

  @Builder private replacementTargetSheetBody() {
    Column({ space: 10 }) {
      Text('章节内容已更新且无法自动对应原位置。请选择新版目标页码后切换，或取消保留当前画面与位置。')
        .fontSize(13).lineHeight('18fp').fontColor(readerAppColor('TOK_MUTED', this.scheme)).width('100%');
      Row({ space: 8 }) {
        Button('打开目录', { type: ButtonType.Normal, stateEffect: false })
          .layoutWeight(1).constraintSize({ minHeight: this.recoveryButtonHeight() })
          .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
          .borderRadius(Math.ceil(this.recoveryButtonHeight() / 2))
          .fontSize(13).fontWeight(FontWeight.Medium).fontColor(readerAppColor('TOK_INK', this.scheme))
          .mangaPress(this.buttonMotion('replacement-directory'))
          .attributeModifier(this.buttonFeedback('replacement-directory', readerAppColor('TOK_SURFACE_FIELD', this.scheme),
            Math.ceil(this.recoveryButtonHeight() / 2)))
          .onClick((): void => {
            this.cancelPendingReplacement();
            this.directory = true;
            this.query = '';
            this.syncWindow();
          });
        Button('取消更新', { type: ButtonType.Normal, stateEffect: false })
          .layoutWeight(1).constraintSize({ minHeight: this.recoveryButtonHeight() })
          .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
          .borderRadius(Math.ceil(this.recoveryButtonHeight() / 2))
          .fontSize(13).fontWeight(FontWeight.Medium).fontColor(readerAppColor('TOK_INK', this.scheme))
          .mangaPress(this.buttonMotion('replacement-cancel'))
          .attributeModifier(this.buttonFeedback('replacement-cancel', readerAppColor('TOK_SURFACE_FIELD', this.scheme),
            Math.ceil(this.recoveryButtonHeight() / 2)))
          .onClick((): void => {
            this.cancelPendingReplacement();
          });
      }.width('100%');
      Column({ space: 6 }) {
        ForEach(this.controller?.pendingReplacementPages ?? [], (page: MangaManifestPage): void => {
          Button(`第 ${page.ordinal + 1} 页`, { type: ButtonType.Normal, stateEffect: false })
            .width('100%').constraintSize({ minHeight: readerScaledControlHeight(44, 18, this.fontScale()) })
            .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
            .borderRadius(12)
            .fontSize(13.5).fontWeight(FontWeight.Medium).fontColor(readerAppColor('TOK_INK', this.scheme))
            .mangaPress(this.buttonMotion(`replacement-page-${page.ordinal}`, !this.busy))
            .attributeModifier(this.buttonFeedback(`replacement-page-${page.ordinal}`, readerAppColor('TOK_SURFACE_FIELD', this.scheme),
              12, !this.busy))
            .enabled(!this.busy)
            .onClick((): void => {
              this.replacementTargetSheet = false;
              this.syncWindow();
              void this.act(async (): Promise<void> => {
                await this.controller?.confirmReplacement(page.ordinal);
                if (this.current()) {
                  this.recoveryRequired = this.controller?.recoveryRequired === true;
                  this.resetViewport(this.ordinal(this.revision));
                  this.syncWindow();
                }
              }, false);
            });
        }, (page: MangaManifestPage): string => page.pageId);
      }.width('100%');
    }.width('100%').padding({ left: 16, right: 16, bottom: 20 });
  }

  @Builder private recoveryRequiredBanner() {
    Column() {
      Row({ space: 10 }) {
        Text(this.controller?.replacementRecoveryRequired === true
          ? '章节内容已更新，无法自动定位原位置，请选择目标页或取消'
          : '章节内容已更新，请确认当前位置后继续').layoutWeight(1)
          .fontSize(13).lineHeight('18fp').fontColor(readerAppColor('TOK_INK', this.scheme))
          .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis });
        if (this.controller?.replacementRecoveryRequired === true) {
          Button('选择页码', { type: ButtonType.Normal, stateEffect: false })
            .constraintSize({ minHeight: this.recoveryButtonHeight() })
            .padding({ left: 12, right: 12, top: 4, bottom: 4 })
            .borderRadius(Math.ceil(this.recoveryButtonHeight() / 2))
            .fontSize(12.5).fontWeight(FontWeight.Medium)
            .fontColor(readerAppColor('TOK_ON_PRIMARY', this.scheme))
            .responseRegion(readerUnionTouchRegion('100%', Math.max(44, this.recoveryButtonHeight())))
            .mangaPress(this.buttonMotion('choose-target', !this.busy))
            .attributeModifier(this.buttonFeedback('choose-target', readerAppColor('TOK_READ_PRIMARY', this.scheme),
              Math.ceil(this.recoveryButtonHeight() / 2), !this.busy))
            .enabled(!this.busy)
            .onClick((): void => {
              if (!this.canAct()) return;
              this.replacementTargetSheet = true;
              this.resetGesture('replacementTargetSheet');
              this.syncWindow();
            });
          Button('取消', { type: ButtonType.Normal, stateEffect: false })
            .constraintSize({ minHeight: this.recoveryButtonHeight() })
            .padding({ left: 10, right: 10, top: 4, bottom: 4 })
            .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
            .borderRadius(Math.ceil(this.recoveryButtonHeight() / 2))
            .fontSize(12.5).fontWeight(FontWeight.Medium)
            .fontColor(readerAppColor('TOK_INK', this.scheme))
            .responseRegion(readerUnionTouchRegion('100%', Math.max(44, this.recoveryButtonHeight())))
            .mangaPress(this.buttonMotion('cancel-replacement'))
            .attributeModifier(this.buttonFeedback('cancel-replacement', readerAppColor('TOK_SURFACE_FIELD', this.scheme),
              Math.ceil(this.recoveryButtonHeight() / 2)))
            .onClick((): void => {
              if (!this.canAct()) return;
              this.cancelPendingReplacement();
            });
        } else {
          Button('确认位置', { type: ButtonType.Normal, stateEffect: false })
            .constraintSize({ minHeight: this.recoveryButtonHeight() })
            .padding({ left: 12, right: 12, top: 4, bottom: 4 })
            .borderRadius(Math.ceil(this.recoveryButtonHeight() / 2))
            .fontSize(12.5).fontWeight(FontWeight.Medium)
            .fontColor(readerAppColor('TOK_ON_PRIMARY', this.scheme))
            .responseRegion(readerUnionTouchRegion('100%', Math.max(44, this.recoveryButtonHeight())))
            .mangaPress(this.buttonMotion('confirm', !this.busy))
            .attributeModifier(this.buttonFeedback('confirm', readerAppColor('TOK_READ_PRIMARY', this.scheme),
              Math.ceil(this.recoveryButtonHeight() / 2), !this.busy))
            .enabled(!this.busy)
            .onClick((): void => { void this.act(async (): Promise<void> => {
              await this.controller?.selectPage(this.ordinal(this.revision));
              this.recoveryRequired = this.controller?.recoveryRequired === true;
            }, false); });
        }
      }
        .width('100%').padding(12)
        .border({ width: TOK_BORDER_W, color: this.panelBorderColor('TOK_LINE') })
        .borderRadius(14)
        .backgroundColor(this.panelFillColor('TOK_CARD_BG'))
        .backgroundEffect(this.controlPanelMaterial().frosted ? readerFrostedPanelMaterial(this.scheme) : undefined, READER_EFFECT_SYS_OPTIONS)
        .clip(true);
    }
      .width('100%')
      .borderRadius(14)
      .shadow(this.floatingPanelShadow())
      .clip(false)
      .transition(this.controlTransition(-6, 'message.feedback.enter', 'message.feedback.exit'));
  }

  @Builder private actionErrorBanner() {
    Column() {
      Row({ space: 8 }) {
        Text(mangaUserError(this.actionError)).layoutWeight(1)
          .fontSize(13).lineHeight('18fp').fontColor(readerAppColor('TOK_INK', this.scheme))
          .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis });
        if (this.retryActionLabel(this.actionError).length > 0) {
          Button(this.retryActionLabel(this.actionError), { type: ButtonType.Normal, stateEffect: false })
            .constraintSize({ minHeight: this.recoveryButtonHeight() })
            .padding({ left: 12, right: 12, top: 4, bottom: 4 })
            .borderRadius(Math.ceil(this.recoveryButtonHeight() / 2))
            .fontSize(12.5).fontWeight(FontWeight.Medium)
            .fontColor(readerAppColor('TOK_ON_PRIMARY', this.scheme))
            .responseRegion(readerUnionTouchRegion('100%', Math.max(44, this.recoveryButtonHeight())))
            .mangaPress(this.buttonMotion('action-retry', !this.busy))
            .attributeModifier(this.buttonFeedback('action-retry', readerAppColor('TOK_READ_PRIMARY', this.scheme),
              Math.ceil(this.recoveryButtonHeight() / 2), !this.busy))
            .enabled(!this.busy && !this.tileActionDisabled(this.actionError))
            .onClick((): void => {
              const code = this.actionError;
              const scope = this.actionErrorScope;
              if (this.tileActionDisabled(code)) return;
              const target = this.retryTargetTile();
              this.retry(target.page, target.region, code, scope);
            });
        }
        Button('关闭', { type: ButtonType.Normal, stateEffect: false })
          .constraintSize({ minHeight: this.recoveryButtonHeight() })
          .padding({ left: 10, right: 10, top: 4, bottom: 4 })
          .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
          .borderRadius(Math.ceil(this.recoveryButtonHeight() / 2))
          .fontSize(12.5).fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor('TOK_INK', this.scheme))
          .responseRegion(readerUnionTouchRegion('100%', Math.max(44, this.recoveryButtonHeight())))
          .mangaPress(this.buttonMotion('action-dismiss'))
          .attributeModifier(this.buttonFeedback('action-dismiss', readerAppColor('TOK_SURFACE_FIELD', this.scheme),
            Math.ceil(this.recoveryButtonHeight() / 2)))
          .onClick((): void => {
            if (this.canAct()) {
              this.actionError = '';
              this.actionErrorScope = 'tile';
            }
          });
      }
        .width('100%').padding(12)
        .border({ width: TOK_BORDER_W, color: this.panelBorderColor('TOK_LINE') })
        .borderRadius(14)
        .backgroundColor(this.panelFillColor('TOK_CARD_BG'))
        .backgroundEffect(this.controlPanelMaterial().frosted ? readerFrostedPanelMaterial(this.scheme) : undefined, READER_EFFECT_SYS_OPTIONS)
        .clip(true);
    }
      .width('100%')
      .borderRadius(14)
      .shadow(this.floatingPanelShadow())
      .clip(false)
      .transition(this.controlTransition(-6, 'message.feedback.enter', 'message.feedback.exit'));
  }

  build() {
    Stack({ alignContent: Alignment.Top }) {
      if (this.hasViewportGeometry(this.revision)) {
        ForEach([this.viewportEpoch], (epoch: number): void => {
          this.viewport(epoch);
        }, (epoch: number): string => String(epoch));
      } else {
        Column() {
          ReaderPageState({ loading: this.opening || this.error.length === 0 && this.tileError(this.ordinal(this.revision), 0, this.revision).length === 0,
            message: this.opening ? '正在打开漫画' :
              mangaUserError(this.error || this.tileError(this.ordinal(this.revision), 0, this.revision)),
            actionLabel: this.retryActionLabel(this.error || this.tileError(this.ordinal(this.revision), 0, this.revision)),
            actionEnabled: !this.opening && !this.tileActionDisabled(this.error || this.tileError(this.ordinal(this.revision), 0, this.revision)),
            onAction: (): void => {
              const currentError = this.error || this.tileError(this.ordinal(this.revision), 0, this.revision);
              if (this.tileActionDisabled(currentError)) return;
              if (this.error.length > 0) {
                const scope = this.actionErrorScope;
                if (this.requiresLogin(this.error) || scope === 'chapterRefresh') {
                  this.retry(this.ordinal(this.revision), 0, this.error, scope);
                } else {
                  this.error = '';
                  void this.open();
                }
              } else {
                this.retry(this.ordinal(this.revision), 0, this.tileError(this.ordinal(this.revision), 0, this.revision));
              }
            },
          });
        }
          .width('100%').height('100%').justifyContent(FlexAlign.Center)
          .padding({
            top: this.pageStateTopPadding(),
            bottom: Math.max(16, this.insets(this.metrics).bottom + 16),
          })
          .onClick((): void => { this.toggleControls(); })
          .parallelGesture(GestureGroup(GestureMode.Parallel,
            PanGesture({ direction: this.horizontal ? PanDirection.Horizontal : PanDirection.Vertical })
              .onActionStart((): void => { this.handlePagePanStart(true); })
              .onActionUpdate((event: GestureEvent): void => { this.handlePagePanUpdate(event); })
              .onActionEnd((): void => { this.handlePagePanEnd(true); })
              .onActionCancel((): void => { this.handlePagePanCancel(); })
          ));
      }

      if (this.controls && !this.directory && !this.isFatalOpenError()) {
        Stack({ alignContent: Alignment.Bottom }) {
          this.bottomDock();
        }.width('100%').height('100%').hitTestBehavior(HitTestMode.Transparent).zIndex(4);
      } else if (this.showPageNumbers && !this.controls && !this.directory && this.count(this.revision) > 0) {
        Stack({ alignContent: Alignment.BottomStart }) {
          this.pageBadge();
        }.width('100%').height('100%').hitTestBehavior(HitTestMode.Transparent).zIndex(1);
      }

      if (this.statusBarBackingVisible()) this.statusBarBacking();

      if (this.controls || this.isFatalOpenError()) this.tools();

      if (this.boundaryPullRatio > 0 && this.boundaryPullDir > 0 && !this.directory && !this.controls) {
        Stack({ alignContent: Alignment.Bottom }) {
          this.boundaryFeedbackBar();
        }.width('100%').height('100%').hitTestBehavior(HitTestMode.None).zIndex(2);
      }

      if (this.refreshingChapter) {
        Stack({ alignContent: Alignment.Bottom }) {
          Column() {
            Row({ space: 6 }) {
              Text('正在更新本章').fontSize(12).lineHeight('16fp').fontWeight(FontWeight.Medium)
                .fontColor(readerAppColor('TOK_READ_INK', this.scheme));
            }
              .padding({ left: 14, right: 14, top: 8, bottom: 8 })
              .border({ width: TOK_BORDER_W, color: this.panelBorderColor('TOK_LINE') })
              .borderRadius(18)
              .backgroundColor(this.panelFillColor('TOK_READ_SURFACE'))
              .backgroundEffect(this.controlPanelMaterial().frosted ? readerFrostedPanelMaterial(this.scheme) : undefined, READER_EFFECT_SYS_OPTIONS)
              .clip(true);
          }
            .borderRadius(18)
            .shadow(this.floatingPanelShadow())
            .clip(false)
            .transition(this.controlTransition(6, 'message.feedback.enter', 'message.feedback.exit'))
            .margin({ bottom: this.feedbackBottomMargin() });
        }.width('100%').height('100%').hitTestBehavior(HitTestMode.None).zIndex(2);
      }

      if (this.recoveryRequired || this.actionError.length > 0) {
        Stack({ alignContent: Alignment.Top }) {
          Column({ space: 8 }) {
            if (this.recoveryRequired) {
              this.recoveryRequiredBanner();
            }
            if (this.actionError.length > 0) {
              this.actionErrorBanner();
            }
          }
            .width('100%')
            .margin({
              top: resolveMangaRecoveryBannerTop(
                this.insets(this.metrics).top,
                this.controls || this.isFatalOpenError(),
                this.scaledTopBarHeight(),
              ),
              left: Math.max(12, this.insets(this.metrics).left + 12),
              right: Math.max(12, this.insets(this.metrics).right + 12),
            });
        }.width('100%').height('100%').hitTestBehavior(HitTestMode.Transparent).zIndex(5);
      }

      if (this.directory) this.catalog();

      if ((this.directory && this.viewportWidth < 600) || this.directorySheetMounted) {
        ReaderBottomSheet({
          visible: this.directory && this.viewportWidth < 600,
          drainPendingClose: true,
          specId: 'bookshelf-book-action',
          scheme: this.scheme,
          reduceMotion: this.reduceMotion,
          nativeId: 'reader-manga-directory-sheet',
          maxSurfaceHeight: Math.max(360, Math.round(this.viewportHeight * 0.78)),
          fillSurfaceHeight: true,
          hasHeader: true,
          scrollable: false,
          hostTransientToast: true,
          header: (): void => { this.catalogHeader(); },
          content: (): void => { this.catalogBody(); },
          onRequestClose: (): void => { this.closeDirectory(); },
          onClosed: (): void => {
            if (!(this.directory && this.viewportWidth < 600)) this.directorySheetMounted = false;
          },
        });
      }

      if (this.modeSheet || this.modeSheetMounted) {
        ReaderBottomSheet({
          visible: this.modeSheet,
          drainPendingClose: true,
          specId: 'bookshelf-book-action',
          scheme: this.scheme,
          reduceMotion: this.reduceMotion,
          nativeId: 'reader-manga-mode-sheet',
          hasHeader: true,
          scrollable: true,
          hostTransientToast: true,
          header: (): void => { this.modeSheetHeader(); },
          content: (): void => { this.modeSheetBody(); },
          onRequestClose: (): void => { this.modeSheet = false; this.syncWindow(); },
          onClosed: (): void => {
            if (!this.modeSheet) this.modeSheetMounted = false;
          },
        });
      }

      if (this.settingsSheet || this.settingsSheetMounted) {
        ReaderBottomSheet({
          visible: this.settingsSheet,
          drainPendingClose: true,
          specId: 'bookshelf-book-action',
          scheme: this.scheme,
          reduceMotion: this.reduceMotion,
          nativeId: 'reader-manga-settings-sheet',
          hasHeader: true,
          scrollable: true,
          hostTransientToast: true,
          header: (): void => { this.settingsSheetHeader(); },
          content: (): void => { this.settingsSheetBody(); },
          onRequestClose: (): void => { this.settingsSheet = false; this.syncWindow(); },
          onClosed: (): void => {
            if (!this.settingsSheet) this.settingsSheetMounted = false;
          },
        });
      }

      if (this.replacementTargetSheet || this.replacementTargetSheetMounted) {
        ReaderBottomSheet({
          visible: this.replacementTargetSheet,
          drainPendingClose: true,
          specId: 'bookshelf-book-action',
          scheme: this.scheme,
          reduceMotion: this.reduceMotion,
          nativeId: 'reader-manga-replacement-target-sheet',
          hasHeader: true,
          scrollable: true,
          hostTransientToast: true,
          header: (): void => { this.replacementTargetSheetHeader(); },
          content: (): void => { this.replacementTargetSheetBody(); },
          onRequestClose: (): void => { this.replacementTargetSheet = false; this.syncWindow(); },
          onClosed: (): void => {
            if (!this.replacementTargetSheet) this.replacementTargetSheetMounted = false;
          },
        });
      }
    }.width('100%').height('100%').backgroundColor(this.paper())
      .onAreaChange((_old: Area, area: Area): void => {
        const prevWidth = this.viewportWidth, prevHeight = this.viewportHeight;
        const nextWidth = Math.max(1, readerPageAreaLength(area.width));
        const nextHeight = Math.max(1, readerPageAreaLength(area.height));
        const resized = prevWidth !== nextWidth || prevHeight !== nextHeight;
        const restoreTarget: MangaViewportOffset = { page: this.anchor.page, x: this.anchor.x, y: this.anchor.y };
        if (resized) {
          this.pendingAnchorRestore = restoreTarget;
          this.resetGesture('resize');
        }
        this.viewportWidth = nextWidth;
        this.viewportHeight = nextHeight;
        this.syncSheetMounts();
        this.clampPan(this.panX);
        if (resized && this.restore === undefined) {
          this.scheduleAnchorRestore(restoreTarget);
          this.refreshTileResolution();
        }
        if (this.directory && (prevWidth >= 600) !== (this.viewportWidth >= 600)) {
          this.syncCatalogChrome();
        }
      });
  }
}
