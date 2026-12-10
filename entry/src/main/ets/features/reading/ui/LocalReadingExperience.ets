import { settings } from '@kit.BasicServicesKit';
import { inputMethod } from '@kit.IMEKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import type { UIContext } from '@ohos.arkui.UIContext';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { RulesMutationOwner } from '../../settings/application/RulesManagementGateway';
import { errorMessageOf } from '../../../common/ErrorMessage';
import type { ReaderCustomSurfacePaint, ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import type { SourceSwitchCompletionPresentation } from '../../../common/SourceSwitchCompletionPresentation';
import type { LocalReadingBookmark, LocalReadingContentMetrics, LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import type { RemoteReadingBookSeed, RemoteReadingSession } from '../../../common/reading/ReadingFlowTypes';
import type {
  RemoteReadingPositionContext,
  RemoteReadingPositionScope,
} from '../../../common/reading/RemoteReadingPositionMigration';
import { ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import { readerMotionNowMs } from '../../../ui/foundation/ReaderMotionClock';
import { readerThemeDefinition } from '../../../ui/foundation/ReaderThemeRegistry';
import { defaultNavigationPreferences, readerCustomSurfacePaint } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { ReaderControlReplaceGateway } from '../application/ReaderControlReplaceGateway';
import type { ReaderAppearanceFontSlot } from '../application/ReaderAppearanceState';
import { ReaderControlReplaceGatewayError } from '../application/ReaderReplaceContracts';
import { ReaderTextSelectionActivity } from '../application/ReaderKeyboardShortcuts';
import {
  ReaderProgressProducerHost,
  ReadingExitProgressCoordinator,
} from '../application/ReadingProgressCoordinator';
import { ReaderReadingRecordHost } from '../application/ReaderReadingRecordHost';
import type {
  ReaderControlSelectionStoredProgress,
  ReaderControlSelectionTicket,
} from '../application/ReaderControlSelectionTransaction';
import type { ReaderQuoteCardAction, ReaderQuoteCardCopy, ReaderShareResult } from '../application/ReaderShareActions';
import {
  DEFAULT_READER_SMART_GESTURES, READER_SMART_GESTURE_VIEWPORT_FRACTION,
  type ReaderSmartGestureSettings,
} from '../application/ReaderSmartGesturePolicy';
import { ReadingAuxiliaryFlowBridge } from '../application/ReadingAuxiliaryFlowBridge';
import { ReaderDirectoryJumpProof } from '../application/ReaderDirectoryJumpProof';
import { ReadingChapterWindow, type ReadingSessionChapter } from '../application/ReadingChapterWindow';
import type { ReadingGatewayRuntime } from '../application/ReadingGatewayRuntime';
import type { ReaderTtsConfigurationDraft } from '../application/ReaderTtsConfigurationHost';
import type { ReaderTtsState, ReaderTtsTimerMode } from '../application/ReaderTtsState';
import type {
  ReaderChapterSelectionScope,
  ReaderDeferredChapterSelection,
} from '../presentation/ReaderChapterSelectionOwner';
import { ReadingCommit } from '../application/ReadingCommit';
import { ReadingInteractiveChapterPreparation } from '../application/ReadingInteractiveChapterPreparation';
import type { ReadingPrefetchActivity } from '../application/ReadingPrefetchHost';
import type { ReadingRecordGateway } from '../application/ReadingRecordGateway';
import type { ReadingSurfaceLayoutMap } from '../application/ReadingSurfaceLayoutMap';
import { ReaderPageChromeSnapshot } from '../presentation/ReaderPageChromeModel';
import type { RemoteReadingFailureKind } from '../../../common/reading/RemoteContentAdmission';
import type {
  ReaderBookIdentity,
  ReaderBookmarkAnchorRequest,
  ReaderDirectoryChapterStartBookmarkRequest,
  ReaderPageBookmarkSnapshot,
  ReaderPageBookmarkToggleRequest,
} from '../presentation/ReaderBookmarkProjection';
import { ReaderContentSearchPublication } from '../presentation/ReaderContentSearchPublication';
import {
  ReaderControlReplacePanel,
  type ReaderControlReplaceSession,
} from '../presentation/ReaderControlReplacePanel';
import type {
  PreparedReaderPageTurn,
  ReaderControlSelectionDisplay,
  ReaderMaterializedChapterContext,
} from '../presentation/ReaderPagePresentationModels';
import type { PhysicalReadingPage } from '../presentation/ReadingPhysicalPageModels';
import type { ReaderControlReplaceState } from '../presentation/ReaderControlReplaceState';
import {
  EMPTY_READING_DIRECTORY_RECOVERY,
  type ReadingDirectoryRecovery,
} from '../presentation/ReadingDirectoryRecovery';
import type { ReaderExitRequest } from '../presentation/ReadingEntryPresentation';
import { ReaderAutoPageCoordinator } from './ReaderAutoPageCoordinator';
import type { ReaderAutoPageFullConfiguration, ReaderAutoPageState } from './ReaderAutoPageState';
import { ReaderAuxiliarySessionHost, type ReaderPlaybackLaunchMotion } from './ReaderAuxiliarySessionHost';
import { ReaderBrightnessSession } from './ReaderBrightnessSession';
import { ReaderChapterSessionController } from './ReaderChapterSessionController';
import {
  ReaderControlDirectorySession,
  readerNativeControlIntent,
  type ReaderControlDirectoryLifecycle,
  type ReaderControlDirectoryPreferencesPort,
  type ReaderControlDirectoryPreparationPort,
  type ReaderNativeControlActions,
  type ReaderNativeControlActors,
  type ReaderNativeControlAutoPlaybackPort,
  type ReaderNativeControlAuxiliaryPort,
  type ReaderNativeControlBookmarkPort,
  type ReaderNativeControlBrightnessPort,
  type ReaderNativeControlChromePort,
  type ReaderNativeControlDirectoryPort,
  type ReaderNativeControlFrameInput,
  type ReaderNativeControlFrameRoute,
  type ReaderNativeControlInteractionPort,
  type ReaderNativeControlMountPort,
  type ReaderNativeControlMutationPort,
  type ReaderNativeControlOverlayPort,
  type ReaderNativeControlPageChromePort,
  type ReaderNativeControlPlaybackPort,
  type ReaderNativeControlProgressPort,
  type ReaderNativeControlProjectionPort,
  type ReaderNativeControlRecoveryPort,
  type ReaderNativeControlSessionPort,
  type ReaderNativeControlSpeechPort,
  type ReaderNativeControlTurnInputPort,
} from './ReaderControlDirectoryHost';
import {
  ReaderControlDirectoryOperationsHost,
  type ReaderControlDirectoryActionsPort,
  type ReaderControlDirectoryBookmarkPort,
  type ReaderControlDirectoryDataPort,
  type ReaderControlDirectoryDisplayPort,
  type ReaderControlDirectoryScopePort,
} from './ReaderControlDirectoryOperationsHost';
import {
  ReaderControlGeometryHost,
  type ReaderControlGeometryEffects,
  type ReaderControlGeometryPublication,
  type ReaderControlGeometryScene,
} from './ReaderControlLayout';
import { readerTextSelectionEnabled } from './ReaderTextSelectionPolicy';
import {
  readerControlContentLocation,
  type ReaderControlFontOrderPresentation,
  type ReaderControlIntentHandler,
  type ReaderControlLaunchSource,
  type ReaderControlPage,
  type ReaderControlSessionState,
  type ReaderControlTemporaryInputKind,
} from './ReaderControlState';
import { ReaderPageChromeAndContinuousController } from './ReaderPageChromeAndContinuousController';
import { readerPageBottomJustifyGap } from './ReaderPageChromeLayout';
import { ReaderPageGeometryHost } from './ReaderPageGeometryHost';
import type { ReaderPageTurnDirection } from './ReaderPageGestureState';
import { ReaderPageTurnRenderPage } from './ReaderPageTurnStage';
import { planReaderTtsFollowPage, ReaderTtsPageFollow, type ReaderTtsFollowTarget } from './ReaderTtsPageFollow';
import { ReaderPageTurnController, type ReaderDeferredTurnWork } from './ReaderPageTurnController';
import { ReaderPaginationController } from './ReaderPaginationController';
import { ReaderPlaybackAndControlController } from './ReaderPlaybackAndControlController';
import {
  ReaderMountedReadingScene,
  type ReaderMountedReadingSceneActors,
  type ReaderMountedReadingSceneView,
} from './ReaderReadingSurfaceHost';
import { exportReaderQuoteCard, readerSystemShareActions } from './ReaderSharePresentation';
import type { ReaderSessionLaunchSample } from './ReaderSessionLaunchPresentation';
import type { ReaderSessionMorphSourceMeasurement } from './ReaderSessionMorphState';
import { ReaderViewportAndPrefsController } from './ReaderViewportAndPrefsController';
import {
  ReadingChromeState,
  ReadingOverlayState,
  ReadingPageTurnState,
  ReadingRenderState,
  ReadingSessionState,
} from './ReadingRenderState';
import type {
  ReadingSessionResources,
  ReadingSessionRoute,
  ReadingSessionSharedActors,
} from './ReadingSessionContext';

export { ReaderRetainedPresentation } from '../presentation/ReaderPagePresentationModels';
export { readerEntryPresentation } from '../presentation/ReaderRetainedPresentationHost';

const LOCAL_READING_SOURCE_ID = 'local';

type ReaderTurnPageChromeProjection = (chapterIndex: number, title: string, start: number, end: number,
  map: ReadingSurfaceLayoutMap | undefined) => ReaderPageChromeSnapshot;

function currentReaderTurnRenderPage(render: ReadingRenderState, route: ReadingSessionRoute,
  chrome: ReaderTurnPageChromeProjection, bookmark: () => ReaderPageBookmarkSnapshot): ReaderPageTurnRenderPage {
  const facts = render.published;
  const page = facts.currentPage;
  const chapter = facts.currentChapter;
  const revision = render.pageTurn.pageTurnRenderRevision;
  if (page === undefined || chapter === undefined) {
    return facts.retainedChapterFrame?.renderPage ?? new ReaderPageTurnRenderPage(
      'empty', 'empty', revision, render.chrome.chapterTitle, render.chrome.showChapterTitle, [], 0,
      new ReaderPageChromeSnapshot(), render.chrome.appearanceSnapshot,
    );
  }
  const identity = `${route.sourceId()}:${route.bookId()}:${chapter.chapterIndex}:${page.startScalar}:${page.endScalar}`;
  return buildReaderTurnPage(render, identity, revision, chapter, page, facts.chapterStartsAt(page.startScalar),
    chrome(chapter.chapterIndex, chapter.chapterTitle, page.startScalar, page.endScalar, facts.currentLayoutMap), bookmark());
}

function preparedReaderTurnRenderPage(render: ReadingRenderState, prepared: PreparedReaderPageTurn,
  chrome: ReaderTurnPageChromeProjection, bookmark: () => ReaderPageBookmarkSnapshot): ReaderPageTurnRenderPage {
  const page = prepared.page;
  const chapter = prepared.context.chapter;
  const key = prepared.key;
  const identity = `${key.sourceId}:${key.bookId}:${key.chapterIndex}:${page.startScalar}:${page.endScalar}`;
  return buildReaderTurnPage(render, identity, prepared.generation, chapter, page, page.startScalar === 0,
    chrome(key.chapterIndex, chapter.chapterTitle, page.startScalar, page.endScalar, prepared.context.layoutMap), bookmark(), key.chapterIndex);
}

function buildReaderTurnPage(render: ReadingRenderState, identity: string, revision: number, chapter: ReadingSessionChapter,
  page: PhysicalReadingPage, showTitle: boolean, chrome: ReaderPageChromeSnapshot, bookmark: ReaderPageBookmarkSnapshot,
  chapterIndex: number = chapter.chapterIndex): ReaderPageTurnRenderPage {
  const last = page.fragments.length > 0 ? page.fragments[page.fragments.length - 1] : undefined;
  const gap = readerPageBottomJustifyGap(render.chrome.readerSettingsSnapshot.alignPageBottom, page.fragments.length,
    page.contentHeight, page.bodyCapacity, last?.layoutHeight ?? 0, (last?.imageHeight ?? 0) > 0);
  return new ReaderPageTurnRenderPage(identity, `${identity}:${revision}`, revision, chapter.chapterTitle,
    showTitle, page.fragments, gap, chrome, page.measuredAppearance ?? render.chrome.appearanceSnapshot,
    bookmark, undefined, chapterIndex);
}

class LocalNativeControlFrameInput implements ReaderNativeControlFrameInput {
  readonly route: () => ReaderNativeControlFrameRoute;
  readonly chrome: () => ReaderNativeControlChromePort;
  readonly overlay: () => ReaderNativeControlOverlayPort;
  readonly projection: () => ReaderNativeControlProjectionPort;
  readonly session: () => ReaderNativeControlSessionPort;
  readonly mount: ReaderNativeControlMountPort;
  readonly geometry: ReaderControlGeometryHost;
  readonly pageChrome: ReaderNativeControlPageChromePort;
  readonly directory: ReaderNativeControlDirectoryPort;
  readonly bookmark: ReaderNativeControlBookmarkPort;
  readonly auxiliary: ReaderNativeControlAuxiliaryPort;
  readonly recovery: ReaderNativeControlRecoveryPort;
  readonly mutation: ReaderNativeControlMutationPort;
  readonly brightness: ReaderNativeControlBrightnessPort;
  readonly selectionPossible: () => boolean;
  readonly systemFontScale: () => number;
  readonly appScheme: () => string;
  readonly windowMetricsRevision: () => number;
  readonly readableTocCount: () => number;
  readonly currentReadablePosition: () => number;
  readonly currentChapter: () => number;
  readonly chapterSelectionPending: () => boolean;
  readonly controlInputEnabled: () => boolean;
  readonly controlObscured: () => boolean;
  readonly chapterStartBookmarkEnabled: () => boolean;
  readonly bookmarkMessage: () => string;
  readonly bookmarkRecovery: () => ReadingDirectoryRecovery;
  readonly automaticState: () => Readonly<ReaderAutoPageState>;
  readonly automaticConfiguration: () => Readonly<ReaderAutoPageFullConfiguration>;
  readonly reducedMotion: () => boolean;
  readonly offlineOperationActive: () => boolean;
  readonly refreshEnabled: () => boolean;
  readonly bookmarkIdentity: () => ReaderBookIdentity | undefined;
  readonly searchPublication: ReaderContentSearchPublication;

  constructor(
    route: () => ReaderNativeControlFrameRoute,
    chrome: () => ReaderNativeControlChromePort,
    overlay: () => ReaderNativeControlOverlayPort,
    projection: () => ReaderNativeControlProjectionPort,
    session: () => ReaderNativeControlSessionPort,
    mount: ReaderNativeControlMountPort,
    geometry: ReaderControlGeometryHost,
    pageChrome: ReaderNativeControlPageChromePort,
    directory: ReaderNativeControlDirectoryPort,
    bookmark: ReaderNativeControlBookmarkPort,
    auxiliary: ReaderNativeControlAuxiliaryPort,
    recovery: ReaderNativeControlRecoveryPort,
    mutation: ReaderNativeControlMutationPort,
    brightness: ReaderNativeControlBrightnessPort,
    selectionPossible: () => boolean,
    systemFontScale: () => number,
    appScheme: () => string,
    windowMetricsRevision: () => number,
    readableTocCount: () => number,
    currentReadablePosition: () => number,
    currentChapter: () => number,
    chapterSelectionPending: () => boolean,
    controlInputEnabled: () => boolean,
    controlObscured: () => boolean,
    chapterStartBookmarkEnabled: () => boolean,
    bookmarkMessage: () => string,
    bookmarkRecovery: () => ReadingDirectoryRecovery,
    automaticState: () => Readonly<ReaderAutoPageState>,
    automaticConfiguration: () => Readonly<ReaderAutoPageFullConfiguration>,
    reducedMotion: () => boolean,
    offlineOperationActive: () => boolean,
    refreshEnabled: () => boolean,
    bookmarkIdentity: () => ReaderBookIdentity | undefined,
    searchPublication: ReaderContentSearchPublication,
  ) {
    this.route = route;
    this.chrome = chrome;
    this.overlay = overlay;
    this.projection = projection;
    this.session = session;
    this.mount = mount;
    this.geometry = geometry;
    this.pageChrome = pageChrome;
    this.directory = directory;
    this.bookmark = bookmark;
    this.auxiliary = auxiliary;
    this.recovery = recovery;
    this.mutation = mutation;
    this.brightness = brightness;
    this.selectionPossible = selectionPossible;
    this.systemFontScale = systemFontScale;
    this.appScheme = appScheme;
    this.windowMetricsRevision = windowMetricsRevision;
    this.readableTocCount = readableTocCount;
    this.currentReadablePosition = currentReadablePosition;
    this.currentChapter = currentChapter;
    this.chapterSelectionPending = chapterSelectionPending;
    this.controlInputEnabled = controlInputEnabled;
    this.controlObscured = controlObscured;
    this.chapterStartBookmarkEnabled = chapterStartBookmarkEnabled;
    this.bookmarkMessage = bookmarkMessage;
    this.bookmarkRecovery = bookmarkRecovery;
    this.automaticState = automaticState;
    this.automaticConfiguration = automaticConfiguration;
    this.reducedMotion = reducedMotion;
    this.offlineOperationActive = offlineOperationActive;
    this.refreshEnabled = refreshEnabled;
    this.bookmarkIdentity = bookmarkIdentity;
    this.searchPublication = searchPublication;
  }
}

class LocalNativeControlActors implements ReaderNativeControlActors {
  readonly interaction: ReaderNativeControlInteractionPort;
  readonly playback: ReaderNativeControlPlaybackPort;
  readonly replace: ReaderControlReplacePanel;
  readonly session: ReaderControlDirectorySession;
  readonly geometry: ReaderControlGeometryHost;
  readonly recovery: ReaderNativeControlRecoveryPort;
  readonly directory: ReaderNativeControlDirectoryPort;
  readonly progress: ReaderNativeControlProgressPort;
  readonly turnInput: ReaderNativeControlTurnInputPort;
  readonly brightness: ReaderNativeControlBrightnessPort;
  readonly preferences: ReaderControlDirectoryPreferencesPort;
  readonly mutation: ReaderNativeControlMutationPort;
  readonly speech: ReaderNativeControlSpeechPort;
  readonly bookmarks: ReaderNativeControlBookmarkPort;
  readonly auxiliary: ReaderNativeControlAuxiliaryPort;

  constructor(
    interaction: ReaderNativeControlInteractionPort,
    playback: ReaderNativeControlPlaybackPort,
    replace: ReaderControlReplacePanel,
    session: ReaderControlDirectorySession,
    geometry: ReaderControlGeometryHost,
    recovery: ReaderNativeControlRecoveryPort,
    directory: ReaderNativeControlDirectoryPort,
    progress: ReaderNativeControlProgressPort,
    turnInput: ReaderNativeControlTurnInputPort,
    brightness: ReaderNativeControlBrightnessPort,
    preferences: ReaderControlDirectoryPreferencesPort,
    mutation: ReaderNativeControlMutationPort,
    speech: ReaderNativeControlSpeechPort,
    bookmarks: ReaderNativeControlBookmarkPort,
    auxiliary: ReaderNativeControlAuxiliaryPort,
  ) {
    this.interaction = interaction;
    this.playback = playback;
    this.replace = replace;
    this.session = session;
    this.geometry = geometry;
    this.recovery = recovery;
    this.directory = directory;
    this.progress = progress;
    this.turnInput = turnInput;
    this.brightness = brightness;
    this.preferences = preferences;
    this.mutation = mutation;
    this.speech = speech;
    this.bookmarks = bookmarks;
    this.auxiliary = auxiliary;
  }
}

class LocalNativeControlAuxiliaryPort implements ReaderNativeControlAuxiliaryPort {
  private readonly host: ReaderAuxiliarySessionHost;
  readonly sessionLaunchAllowsControlInput: () => boolean;
  readonly onSourceReady: (generation: number) => void;
  readonly onOriginalSourceRetired: (generation: number, actorId: string) => void;
  readonly admitControlSource: (source: ReaderControlLaunchSource) => void;
  readonly noteShellExitDistances: (topExit: number, dockExit: number) => void;
  readonly admitSessionMorphSourceMeasurement: (measurement: ReaderSessionMorphSourceMeasurement) => void;

  constructor(host: ReaderAuxiliarySessionHost) {
    this.host = host;
    this.sessionLaunchAllowsControlInput = (): boolean => this.host.sessionLaunchAllowsControlInput();
    this.onSourceReady = (generation: number): void => this.host.onSourceReady(generation);
    this.onOriginalSourceRetired = (generation: number, actorId: string): void =>
      this.host.onOriginalSourceRetired(generation, actorId);
    this.admitControlSource = (source: ReaderControlLaunchSource): void => this.host.admitControlSource(source);
    this.noteShellExitDistances = (topExit: number, dockExit: number): void =>
      this.host.noteShellExitDistances(topExit, dockExit);
    this.admitSessionMorphSourceMeasurement = (measurement: ReaderSessionMorphSourceMeasurement): void =>
      this.host.admitSessionMorphSourceMeasurement(measurement);
  }

  get sourceSample(): ReaderSessionLaunchSample | undefined {
    return this.host.sourceSample;
  }

  get sourceTtsState(): ReaderTtsState {
    return this.host.sourceTtsState;
  }
}

@Component
export struct ReadingExperience {
  @StorageProp('readerAppScheme') @Watch('reconcileSessionLaunchLayout') private readerAppScheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences') private launchNavigationPreferences: ReaderNavigationPreferences =
    defaultNavigationPreferences();
  @StorageProp('readerAppearanceRevision') @Watch('onSharedAppearanceChanged') private sharedAppearanceRevision: number = 0;
  @StorageProp('readerAppForeground') @Watch('onAppForegroundChanged') appForeground: boolean = true;
  @StorageLink('readerSmartGestureSettings') @Watch('syncSmartGestureMonitor')
  smartGestureSettings: ReaderSmartGestureSettings = DEFAULT_READER_SMART_GESTURES;
  @StorageProp('readerWindowMetricsRevision') @Watch('onWindowMetricsRevisionChanged')
  readerWindowMetricsRevision: number = 0;

  @Prop @Watch('onReaderIdentityChanged') sourceId: string = LOCAL_READING_SOURCE_ID;
  @Prop @Watch('onReaderIdentityChanged') bookId: string;
  @Prop bookKind: string | undefined = undefined;
  @Prop inBookshelf: boolean = true;
  @Prop @Watch('onRemoteCatalogChanged') remoteSession: RemoteReadingSession | undefined = undefined;
  @Prop remoteBookSeed: RemoteReadingBookSeed | undefined = undefined;
  isReaderIdentityCurrent: () => boolean = (): boolean => true;
  inputCurrent: (() => boolean) | undefined = undefined;
  @Prop sourceSwitchFailureMessage: string = '';
  onRemoteSessionReady: (session: RemoteReadingSession) => void = (_session: RemoteReadingSession): void => {};
  onRetryFailedSourceSwitch: (scopeId?: number) => void = (): void => {};
  onDismissSourceSwitchFailure: (scopeId?: number) => void = (): void => {};
  onRollbackReaderTarget: (transactionId: string, scopeId: number) => void =
    (_transactionId: string, _scopeId: number): void => {};
  @Prop sourceSwitchScopeId: number = 0;
  resolveSourceSwitchTransactionId: (sourceId: string, bookId: string) => Promise<string | undefined> =
    async (): Promise<string | undefined> => undefined;
  @Prop sourceSwitchTransactionId: string | undefined = undefined;
  @Prop sourceSwitchRollbackInFlight: boolean = false;
  @Prop @Watch('sourceSwitchCompletionChanged') sourceSwitchCompletion: SourceSwitchCompletionPresentation | undefined = undefined;
  @Prop @Watch('sourceSwitchCompletionChanged') readingReadyGeneration: number = 0;
  @Prop @Watch('sourceSwitchCompletionVisibleChanged') sourceSwitchCompletionVisible: boolean = false;
  @Prop sourceSwitchPresentationVisible: boolean = false;
  @Prop @Watch('onRequestedChapterChanged') requestedChapterIndex: number | undefined = undefined;
  @Prop @Watch('onRequestedBookmarkAnchorChanged') requestedBookmarkAnchor:
    ReaderBookmarkAnchorRequest | undefined = undefined;
  @Prop bookmarkIdentity: ReaderBookIdentity | undefined = undefined;
  @Prop @Watch('onExpandedLayoutChanged') expandedLayout: boolean;
  @Prop paneWidthHint: number = 0;
  @Prop paneHeightHint: number = 0;
  @Prop @Watch('onWindowChromeActiveChanged') windowChromeActive: boolean = false;
  @Prop @Watch('onWindowChromeActiveChanged') windowChromeOverlayActive: boolean = false;
  @Prop @Watch('onSessionLaunchReduceMotionChanged') reduceMotion: boolean = false;
  onExitRequestHandler: (requestExit: ReaderExitRequest) => (() => void) | undefined = () => undefined;
  onExit: () => void = (): void => {};
  onExitCancelled: () => void = (): void => {};
  onReadingReady: (chapterIndex: number) => void = (_chapterIndex: number): void => {};
  onReadingCommitted: (commit: ReadingCommit) => void = (_commit: ReadingCommit): void => {};
  onReadingFailure: (sourceId: string, bookId: string, message: string, kind: RemoteReadingFailureKind) => void =
    (): void => {};
  onChapterCommitted: (chapterIndex: number, chapterTitle: string) => void =
    (_chapterIndex: number, _chapterTitle: string): void => {};
  onOpenBookInfo: () => void = (): void => {};
  onOpenDownloads: () => void = (): void => {};
  onToggleShelf: () => void = (): void => {};
  onOpenGroup: (focusId?: string) => void = (): void => {};
  onSwitchSource: (focusId?: string) => void = (): void => {};
  onDeleteBookmarks: (bookmarkTimes: number[]) => void = (_bookmarkTimes: number[]): void => {};
  onDownloadChapter: (chapterIndex: number) => void = (_chapterIndex: number): void => {};
  onDownloadBook: () => void = (): void => {};
  @Prop @Watch('onPrefetchDownloadActivityChanged') offlineBookOperationActive: boolean = false;
  onDirectoryProjectionChanged: (entries: LocalReadingTocEntry[]) => void =
    (_entries: LocalReadingTocEntry[]): void => {};
  onLoadControlBookmarks: (sourceId: string, bookId: string, isCurrent: () => boolean) => Promise<void> =
    async (): Promise<void> => {};
  @Prop chapterStartBookmarkCreationEnabled: boolean = false;
  onCreateChapterStartBookmark: (request: ReaderDirectoryChapterStartBookmarkRequest) => void =
    (_request: ReaderDirectoryChapterStartBookmarkRequest): void => {};
  onTogglePageBookmark: (request: ReaderPageBookmarkToggleRequest) => void =
    (_request: ReaderPageBookmarkToggleRequest): void => {};
  @Prop bookTitle: string = '';
  @Prop bookAuthor: string = '';
  @Prop bookCoverUrl: string = '';
  @Prop sourceName: string = '';
  @Prop totalChapters: number = 0;
  @Prop @Watch('onControlDirectoryDataChanged') directoryEntries: LocalReadingTocEntry[] = [];
  @Prop @Watch('onControlBookmarkFailureChanged') bookmarkLoadMessage: string = '';
  @Prop bookmarkRecovery: ReadingDirectoryRecovery = EMPTY_READING_DIRECTORY_RECOVERY;
  onReconcileBookmarks: (generation: number, presentationId: string) => void = (): void => {};
  onContinueBookmarks: (generation: number, presentationId: string) => void = (): void => {};
  onReconcileOffline: (generation: number, presentationId: string) => void = (): void => {};
  onContinueOffline: (generation: number, presentationId: string) => void = (): void => {};
  @Prop @Watch('onControlObscuredChanged') controlObscured: boolean = false;
  @Prop @Watch('onControlInputBoundaryChanged') interactionBlocked: boolean = false;
  onReadingPrefetchActivity: ((activity: ReadingPrefetchActivity) => void) | undefined = undefined;
  entryPresentationProvider: () => import('../presentation/ReaderPagePresentationModels').ReaderRetainedPresentation | undefined =
    (): undefined => undefined;
  positionContextForScope: (
    scope: RemoteReadingPositionScope | undefined,
    chapterIndex: number,
    offset: number,
    proof?: ReaderDirectoryTargetProof,
  ) => RemoteReadingPositionContext | undefined = (): undefined => undefined;

  @State private chromeState: ReadingChromeState = new ReadingChromeState();
  @State private pageTurnState: ReadingPageTurnState = new ReadingPageTurnState();
  @State private overlayState: ReadingOverlayState = new ReadingOverlayState();
  @State private sessionState: ReadingSessionState = new ReadingSessionState();

  private readonly bookTurnSurfaceId: string = `reader-book-turn-surface-${Date.now()}`;
  private readonly replaceRuntime: ReaderRuntimeOwner = ReaderRuntimeOwner.current();
  private readonly pageGeometry: ReaderPageGeometryHost = new ReaderPageGeometryHost();
  private readonly transientFeedback: ReaderTransientFeedback = new ReaderTransientFeedback();
  private readonly auxiliaryFlows: ReadingAuxiliaryFlowBridge = new ReadingAuxiliaryFlowBridge();
  private readonly quickSearchPublication: ReaderContentSearchPublication = new ReaderContentSearchPublication();
  private readonly readingRecordGateway: ReadingRecordGateway = this.replaceRuntime.getReadingRecordGateway();
  private readingRecordTitle: string = '';
  private readonly progressProducers: ReaderProgressProducerHost = new ReaderProgressProducerHost();
  private readonly exitProgress: ReadingExitProgressCoordinator = new ReadingExitProgressCoordinator(this.progressProducers);
  private readonly chapterWindow: ReadingChapterWindow = new ReadingChapterWindow();
  private readonly interactiveChapterPreparation: ReadingInteractiveChapterPreparation =
    new ReadingInteractiveChapterPreparation();
  private readonly textSelectionActivity: ReaderTextSelectionActivity = new ReaderTextSelectionActivity();
  private readonly readingRecordHost: ReaderReadingRecordHost = new ReaderReadingRecordHost(
    this.readingRecordGateway,
    (): string => this.readingRecordTitle,
    (error: Error): void => {
      hilog.error(0x5244, 'Reader', '%{private}s', `Reading duration: ${errorMessageOf(error)}`);
    },
  );
  private chapterSelectionToken: number = 0;
  private readonly renderState: ReadingRenderState = new ReadingRenderState(
    this.chromeState,
    this.pageTurnState,
    this.overlayState,
    this.sessionState,
  );

  private readonly route: ReadingSessionRoute = {
    sourceId: (): string => this.sourceId,
    bookId: (): string => this.bookId,
    bookKind: (): string | undefined => this.bookKind,
    bookTitle: (): string => this.bookTitle,
    bookAuthor: (): string => this.bookAuthor,
    bookCoverUrl: (): string => this.bookCoverUrl,
    sourceName: (): string => this.sourceName,
    totalChapters: (): number => this.totalChapters,
    remoteSession: (): RemoteReadingSession | undefined => this.remoteSession,
    remoteBookSeed: (): RemoteReadingBookSeed | undefined => this.remoteBookSeed,
    expandedLayout: (): boolean => this.expandedLayout,
    paneWidthHint: (): number => this.paneWidthHint,
    paneHeightHint: (): number => this.paneHeightHint,
    appForeground: (): boolean => this.appForeground,
    windowChromeActive: (): boolean => this.windowChromeActive,
    windowChromeOverlayActive: (): boolean => this.windowChromeOverlayActive,
    interactionBlocked: (): boolean => this.interactionBlocked,
    controlObscured: (): boolean => this.controlObscured,
    reduceMotion: (): boolean => this.reduceMotion,
    readerAppScheme: (): string => this.readerAppScheme,
    launchNavigationPreferences: (): ReaderNavigationPreferences => this.launchNavigationPreferences,
    sessionLaunchMaterial: (): ReaderCustomSurfacePaint =>
      readerCustomSurfacePaint('sessionCapsule', this.launchNavigationPreferences),
    sharedAppearanceRevision: (): number => this.sharedAppearanceRevision,
    readerWindowMetricsRevision: (): number => this.readerWindowMetricsRevision,
    smartGestureSettings: (): ReaderSmartGestureSettings => this.smartGestureSettings,
    sourceSwitchTransactionId: (): string | undefined => this.sourceSwitchTransactionId,
    sourceSwitchFailureMessage: (): string => this.sourceSwitchFailureMessage,
    sourceSwitchScopeId: (): number => this.sourceSwitchScopeId,
    sourceSwitchRollbackInFlight: (): boolean => this.sourceSwitchRollbackInFlight,
    sourceSwitchCompletion: (): SourceSwitchCompletionPresentation | undefined => this.sourceSwitchCompletion,
    readingReadyGeneration: (): number => this.readingReadyGeneration,
    sourceSwitchCompletionVisible: (): boolean => this.sourceSwitchCompletionVisible,
    sourceSwitchPresentationVisible: (): boolean => this.sourceSwitchPresentationVisible,
    requestedChapterIndex: (): number | undefined => this.requestedChapterIndex,
    requestedBookmarkAnchor: (): ReaderBookmarkAnchorRequest | undefined => this.requestedBookmarkAnchor,
    bookmarkIdentity: (): ReaderBookIdentity | undefined => this.bookmarkIdentity,
    chapterStartBookmarkCreationEnabled: (): boolean => this.chapterStartBookmarkCreationEnabled,
    bookmarkLoadMessage: (): string => this.bookmarkLoadMessage,
    bookmarkRecovery: (): ReadingDirectoryRecovery => this.bookmarkRecovery,
    directoryEntries: (): LocalReadingTocEntry[] => this.directoryEntries,
    offlineBookOperationActive: (): boolean => this.offlineBookOperationActive,
    isReaderIdentityCurrent: (): boolean => this.isReaderIdentityCurrent(),
    matchesReaderIdentity: (sourceId: string, bookId: string): boolean =>
      this.sourceId === sourceId && this.bookId === bookId && this.isReaderIdentityCurrent(),
    externalInputCurrent: (): boolean => this.inputCurrent === undefined || this.inputCurrent(),
    uiContext: (): UIContext => this.getUIContext(),
    chapterSelectionToken: (): number => this.chapterSelectionToken,
    advanceChapterSelectionToken: (): number => ++this.chapterSelectionToken,
    entryPresentationProvider: () => this.entryPresentationProvider(),
    registerExit: (): (() => void) | undefined =>
      this.onExitRequestHandler((intent?: 'navigation'): void => {
        if (intent === 'navigation') this.chapterSession.requestExit();
        else this.playbackAndControl.requestBack();
      }),
    quoteCardAction: (): ReaderQuoteCardAction => this.quoteCardAction(),
    positionContextForScope: (scope, chapterIndex, offset, proof) =>
      this.positionContextForScope(scope, chapterIndex, offset, proof),
    resolveSourceSwitchTransactionId: (src, bk) => this.resolveSourceSwitchTransactionId(src, bk),
    onRemoteSessionReady: (session) => this.onRemoteSessionReady(session),
    onDirectoryProjectionChanged: (entries) => this.onDirectoryProjectionChanged(entries),
    onChapterCommitted: (chapter, title) => this.onChapterCommitted(chapter, title),
    onLoadControlBookmarks: (src, bk, cur) => this.onLoadControlBookmarks(src, bk, cur),
    onOpenBookInfo: () => this.onOpenBookInfo(),
    onDeleteBookmarks: (times) => this.onDeleteBookmarks(times),
    onCreateChapterStartBookmark: (req) => this.onCreateChapterStartBookmark(req),
    onTogglePageBookmark: (req) => this.onTogglePageBookmark(req),
    onDownloadBook: () => this.onDownloadBook(),
    onDownloadChapter: (ch) => this.onDownloadChapter(ch),
    onReadingReady: (ch) => this.onReadingReady(ch),
    onReadingCommitted: (commit) => this.onReadingCommitted(commit),
    onReadingFailure: (src, bk, msg, kind) => this.onReadingFailure(src, bk, msg, kind),
    hasPrefetchListener: (): boolean => this.onReadingPrefetchActivity !== undefined,
    publishPrefetchActivity: (activity) => this.onReadingPrefetchActivity?.(activity),
    onSwitchSource: (focusId) => this.onSwitchSource(focusId),
    onDismissSourceSwitchFailure: (scope) => this.onDismissSourceSwitchFailure(scope),
    onRetryFailedSourceSwitch: (scope) => this.onRetryFailedSourceSwitch(scope),
    onRollbackReaderTarget: (tx, scope) => this.onRollbackReaderTarget(tx, scope),
    onReconcileBookmarks: (gen, pres) => this.onReconcileBookmarks(gen, pres),
    onContinueBookmarks: (gen, pres) => this.onContinueBookmarks(gen, pres),
    onReconcileOffline: (gen, pres) => this.onReconcileOffline(gen, pres),
    onContinueOffline: (gen, pres) => this.onContinueOffline(gen, pres),
    onExit: () => this.onExit(),
  };

  private readonly brightnessSession: ReaderBrightnessSession = new ReaderBrightnessSession({
    writer: () => ReaderWindowCoordinator.brightness(),
    isMounted: (): boolean => this.sessionState.mounted,
    observeSystemBrightness: (): Promise<string> | undefined => {
      const hostContext = this.getUIContext().getHostContext();
      return hostContext === undefined
        ? undefined
        : settings.getValue(hostContext, settings.display.SCREEN_BRIGHTNESS_STATUS);
    },
    readAutomatic: (): boolean => this.chromeState.brightnessAutomatic,
    readPercent: (): number => this.chromeState.brightnessPercent,
    publishAutomatic: (automatic: boolean): void => {
      this.chromeState.brightnessAutomatic = automatic;
    },
    publishPercent: (percent: number): void => {
      this.chromeState.brightnessPercent = percent;
    },
    publishRevision: (): void => {
      this.chromeState.brightnessRevision += 1;
    },
    reportFailure: (operation: string, error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'Brightness %{public}s warning: %{public}s', operation, errorMessageOf(error));
    },
  });

  private readonly replacePanel: ReaderControlReplacePanel = new ReaderControlReplacePanel(
    RulesMutationOwner.forRuntime(this.replaceRuntime),
    new ReaderControlReplaceGateway(this.replaceRuntime),
    {
      readState: (): ReaderControlReplaceState => this.chromeState.controlReplaceState,
      publishState: (state: ReaderControlReplaceState): void => {
        this.chromeState.controlReplaceState = state;
      },
      recovery: (): ReaderRecoveryView => this.overlayState.replaceRecovery,
      publishRecovery: (recovery: ReaderRecoveryView): void => {
        this.overlayState.replaceRecovery = recovery;
      },
      panelOpen: (): boolean =>
        this.playbackAndControl.controlVisible() &&
        readerControlContentLocation(this.chromeState.controlSession).module === 'replace',
      committedPresentationIdentity: (): string => `${this.sourceId}:${this.bookId}`,
      controlInputEnabled: (): boolean => this.playbackAndControl.isControlInputEnabled(),
    },
    {
      session: (): ReaderControlReplaceSession => ({
        sourceId: this.sourceId,
        bookId: this.bookId,
        lifecycleToken: this.chapterSession.lifecycleGeneration(),
      }),
      runtimeCurrent: (): boolean => this.isReaderIdentityCurrent(),
      sessionActive: (lifecycleToken: number): boolean =>
        this.sessionState.mounted && lifecycleToken === this.chapterSession.lifecycleGeneration(),
      chapter: () => this.renderState.published.currentChapter,
      selectionToken: (): number => this.chapterSelectionToken,
      selectionActive: (lifecycleToken: number, selectionToken: number): boolean =>
        this.sessionState.mounted &&
        lifecycleToken === this.chapterSession.lifecycleGeneration() &&
        selectionToken === this.chapterSelectionToken,
      persistPosition: (): Promise<() => boolean> => this.viewportAndPrefs.persistBeforeContentMutation(),
      reloadContent: (lifecycleToken: number, bookId: string): void =>
        this.viewportAndPrefs.reloadCurrentPageAfterReplacePersist(lifecycleToken, bookId),
    },
    (error: Error): boolean => error instanceof ReaderControlReplaceGatewayError && error.writeUncertain,
  );

  private readonly controlDirectoryLifecycle: ReaderControlDirectoryLifecycle = {
    publish: (session: ReaderControlSessionState): void => {
      this.chromeState.controlSession = session;
    },
    preferences: (): ReaderControlDirectoryPreferencesPort => this.viewportAndPrefs,
    geometry: (): ReaderControlGeometryHost => this.controlGeometry,
    openRevision: (): number => this.chromeState.controlOpenRevision,
    cancelAutomaticStart: (): void => this.pageTurn.cancelAutomaticPageStart(),
    scheduleSpeechFollow: (): void => this.playbackAndControl.scheduleTtsFollow(),
    publishClosing: (closing: boolean): void => this.playbackAndControl.admitSessionControlClosing(closing),
    windowOwnedByControl: (): boolean => this.chromeState.windowControlsPresented,
    preparation: (): ReaderControlDirectoryPreparationPort => ({
      suspend: (): void => this.pageTurn.suspendPreparation(),
      drain: (): void => this.pageTurn.drainPreparation(),
    }),
    search: (): ReaderContentSearchPublication => this.quickSearchPublication,
    bumpSearchRevision: (): void => {
      this.chromeState.quickSearchRevision += 1;
    },
    replace: (): ReaderControlReplacePanel => this.replacePanel,
    preparePage: (page: ReaderControlPage): void => this.playbackAndControl.prepareControlPage(page),
    resetSearch: (): void => this.playbackAndControl.resetQuickSearch(),
    canResumeReading: (): boolean => this.sessionState.mounted && !this.sessionState.exitRequested,
    resumeAutomatic: (): void => this.playbackAndControl.resumeAutomatic(),
  };

  private readonly controlDirectory: ReaderControlDirectorySession =
    new ReaderControlDirectorySession(this.chromeState.controlSession, this.controlDirectoryLifecycle);

  private readonly controlGeometryScene: ReaderControlGeometryScene = {
    mountedToken: (lifecycle: number): boolean =>
      this.sessionState.mounted && lifecycle === this.chapterSession.lifecycleGeneration(),
    active: (lifecycle: number): boolean =>
      this.sessionState.mounted && lifecycle === this.chapterSession.lifecycleGeneration(),
    width: (): number => this.viewportAndPrefs.viewportWidth(),
    height: (): number => this.viewportAndPrefs.viewportHeight(),
    expanded: (): boolean => this.expandedLayout,
    controlInputEnabled: (): boolean => this.playbackAndControl.isControlInputEnabled(),
    motionSession: (): ReaderControlSessionState => this.playbackAndControl.controlMotionSession(),
    lifecycleToken: (): number => this.chapterSession.lifecycleGeneration(),
    directSheet: (): boolean => true,
    hideTextInput: (): Promise<void> => inputMethod.getController().hideTextInput(),
    logKeyboardFailure: (message: string): void => {
      hilog.warn(0x5244, 'Reader', '%{private}s', message);
    },
  };

  private readonly controlGeometryPublication: ReaderControlGeometryPublication = {
    publishTemporaryLayer: (kind: ReaderControlTemporaryInputKind): void => {
      this.chromeState.controlTemporaryLayerPresented = kind;
    },
    publishTemporaryDismiss: (revision: number): void => {
      this.chromeState.dismissControlTemporaryRevision = revision;
    },
    publishTemporaryRetire: (revision: number): void => {
      this.chromeState.retireControlTemporaryRevision = revision;
    },
  };

  private readonly controlGeometryEffects: ReaderControlGeometryEffects = {
    dismissFromBackdrop: (): void => this.playbackAndControl.hideControl(),
  };

  private readonly controlGeometry: ReaderControlGeometryHost = new ReaderControlGeometryHost(
    this.controlGeometryScene,
    this.controlGeometryPublication,
    this.controlGeometryEffects,
  );

  private readonly directoryDataPort: ReaderControlDirectoryDataPort = {
    parentEntries: (): LocalReadingTocEntry[] => this.directoryEntries,
    publishEntriesRevision: (revision: number): void => {
      this.chromeState.controlDirectoryEntriesRevision = revision;
    },
    tocEntries: (): LocalReadingTocEntry[] => this.chromeState.tocEntries,
    catalogPending: (): boolean => this.renderState.published.catalogPending,
    catalogNavigation: () => this.chapterSession.entryCatalogNavigation,
    readingToc: (): LocalReadingTocEntry[] => this.chromeState.tocEntries,
    hydrateCatalog: (): Promise<void> => this.chapterSession.hydrateCatalog(),
    contentMetrics: (): LocalReadingContentMetrics | undefined => this.sessionState.contentMetrics,
    chapterWindow: this.chapterWindow,
    chapter: (): ReadingSessionChapter | undefined => this.renderState.published.currentChapter,
    chapterMap: () => this.renderState.published.currentLayoutMap,
    currentChapterIndex: (): number => this.chapterSession.activeChapterIndex(),
    adjacentChapter: (chapterIndex: number, delta: number): number | undefined =>
      this.chapterWindow.adjacentChapterIndex(chapterIndex, delta),
    isKnownChapter: (chapterIndex: number): boolean =>
      this.chromeState.tocEntries.some((entry: LocalReadingTocEntry): boolean => entry.index === chapterIndex),
  };

  private readonly directoryScopePort: ReaderControlDirectoryScopePort = {
    scope: (): ReaderChapterSelectionScope => ({
      sourceId: this.sourceId,
      bookId: this.bookId,
      lifecycleToken: this.chapterSession.lifecycleGeneration(),
      selectionToken: this.chapterSelectionToken,
    }),
    mounted: (): boolean => this.sessionState.mounted,
    exiting: (): boolean => this.sessionState.exitRequested,
    active: (lifecycle: number): boolean =>
      this.sessionState.mounted && lifecycle === this.chapterSession.lifecycleGeneration(),
    selectionActive: (lifecycle: number, selection: number): boolean =>
      this.sessionState.mounted &&
      lifecycle === this.chapterSession.lifecycleGeneration() &&
      selection === this.chapterSelectionToken,
    nextSelection: (): number => ++this.chapterSelectionToken,
    session: (): ReaderControlSessionState => this.chromeState.controlSession,
    visualSession: (): ReaderControlSessionState => this.controlDirectory.visualSession(),
    controlVisible: (): boolean => this.playbackAndControl.controlVisible(),
    controlInputEnabled: (): boolean => this.playbackAndControl.isControlInputEnabled(),
    controlClosing: (): boolean => this.playbackAndControl.controlShellExitArmed(),
    openRevision: (): number => this.chromeState.controlOpenRevision,
    moduleVisit: (): number => this.controlDirectory.visitRevision(),
    foreground: (): boolean => this.appForeground,
    windowChromeActive: (): boolean => this.windowChromeActive,
    uiContext: (): UIContext => this.getUIContext(),
  };

  private readonly directoryBookmarkPort: ReaderControlDirectoryBookmarkPort = {
    message: (): string => this.bookmarkLoadMessage,
    read: (sourceId: string, bookId: string, isCurrent: () => boolean): Promise<void> =>
      this.onLoadControlBookmarks(sourceId, bookId, isCurrent),
    publishFailed: (failed: boolean): void => {
      this.chromeState.controlBookmarkLoadFailed = failed;
    },
    reconcileChangedMarkers: (): void => this.syncChapterBookmarkCache(),
  };

  private readonly directoryActionsPort: ReaderControlDirectoryActionsPort = {
    gateway: () => this.chapterSession.progressGateway(),
    yieldPrefetchForDownload: (): void => this.playbackAndControl.observePrefetchActivity(false, true),
    downloadBook: (): void => this.onDownloadBook(),
    downloadChapter: (chapterIndex: number): void => this.onDownloadChapter(chapterIndex),
    clearChapterEndTimer: (): void => this.playbackAndControl.clearTtsChapterEndTimer(),
    prepareSelection: (request: ReaderDeferredChapterSelection): boolean => {
      if (!this.sessionState.mounted || this.sessionState.exitRequested ||
        !Number.isSafeInteger(request.chapterIndex) || request.chapterIndex < 0) {
        return false;
      }
      const proof = request.positionContext?.directoryTargetProof;
      if (proof !== undefined && !this.chapterSession.matchesDirectoryTarget(request.chapterIndex, proof)) {
        return false;
      }
      const owner = request.ttsOwner;
      if (owner !== undefined && !this.renderState.isTtsFollowCurrent(owner)) return false;
      if (owner === undefined) this.playbackAndControl.invalidateSpeechFollow();
      this.playbackAndControl.observePrefetchActivity(owner === undefined, true);
      if (request.stopTts) this.playbackAndControl.retirePendingStarts();
      this.pageTurn.cancelAutomaticPageStart();
      this.pageTurn.retireBookmark();
      return true;
    },
    queueOnSettlement: (request: ReaderDeferredChapterSelection): boolean => {
      if (!this.pageTurnState.pageTurnSettlementActive) return false;
      this.pageTurn.deferChapterSelection(request);
      return true;
    },
    interruptPlayback: (stopTts: boolean): void => {
      if (stopTts) this.playbackAndControl.stopTts();
    },
    loadSelection: (request: ReaderDeferredChapterSelection, lifecycle: number, selection: number): void =>
      this.chapterSession.openDirectorySelection(request, lifecycle, selection),
    closeControl: (): void => this.playbackAndControl.hideControl(),
    reopenRefreshed: (
      _ticket: ReaderControlSelectionTicket,
      stored: ReaderControlSelectionStoredProgress,
      context: RemoteReadingPositionContext,
    ): Promise<void> => this.chapterSession.reopenRefreshedChapter(stored.chapterIndex, stored.chapterOffset, context),
  };

  private readonly directoryDisplayPort: ReaderControlDirectoryDisplayPort = {
    visiblePage: (): PhysicalReadingPage | undefined => this.renderState.published.currentPage,
    committed: (): ReadingCommit | undefined => this.exitProgress.committed,
    continuous: (): boolean => this.renderState.continuousActive(),
    visibleScalar: (): number => this.pageChromeAndContinuous.continuousVisibleScalar(),
    pageToken: (): number => this.renderState.published.publishedSelectionToken,
    materializedToken: (): number => this.renderState.published.materializedSelectionToken,
    materializedCurrent: (): boolean => (this.renderState.published.currentChapter !== undefined && this.renderState.published.currentLayoutMap !== undefined),
    captureMaterialized: (): ReaderMaterializedChapterContext => this.renderState.published.captureMaterializedChapterContext(),
    preparationOrigin: (): ReaderMaterializedChapterContext | undefined =>
      this.pageTurn.activePreparationValue()?.origin,
    preparedChapter: (): ReadingSessionChapter | undefined =>
      this.pageTurn.activePreparationValue()?.origin.chapter,
    layoutSignature: (): string => this.viewportAndPrefs.paginationLayoutSignature(),
    ready: (): boolean => this.chapterSession.ready(),
    stablePage: (
      page: PhysicalReadingPage,
      chapter: ReadingSessionChapter,
      selection: number,
      lifecycle: number,
    ): boolean =>
      this.sessionState.mounted &&
      lifecycle === this.chapterSession.lifecycleGeneration() &&
      this.renderState.published.ownsChapterPage(page, chapter) && selection === this.chapterSelectionToken,
    chapterCommitted: (chapterIndex: number, chapterTitle: string): void =>
      this.chapterSession.afterPageCommitted(chapterIndex, chapterTitle),
    presentationReady: (
      chapter: ReadingSessionChapter,
      page: PhysicalReadingPage,
      selection: number,
      lifecycle: number,
    ): boolean =>
      this.sessionState.mounted &&
      lifecycle === this.chapterSession.lifecycleGeneration() &&
      this.renderState.published.ownsChapterPage(page, chapter) && selection === this.chapterSelectionToken,
    finishTrace: (lifecycle: number): void => {
      if (lifecycle === this.chapterSession.lifecycleGeneration()) {
        this.chapterSession.finishStartupTrace(lifecycle);
      }
    },
    beginRetainedFailure: (_ticket: ReaderControlSelectionTicket): void =>
      this.pageChromeAndContinuous.markChapterPresented(),
    resetAfterSelectionFailure: (): void => {
      this.pagination.invalidateMeasurements();
      this.pageTurn.invalidate(false);
    },
    invalidateUnverifiedDisplay: (): void => {
      this.pageChromeAndContinuous.clearChapterPresentation();
      this.exitProgress.clearCommitted();
      this.pagination.invalidateMeasurements();
      this.pageTurn.invalidate(false);
      this.sessionState.phase = 'failed';
    },
    publishFailure: (code: string, hint: (admittedCode: string) => string): void =>
      this.chapterSession.publishDirectoryFailure(code, hint(code)),
    retireFailedTurn: (): void => this.pageTurn.invalidate(false),
    showRecovery: (message: string, _label: string, _retry: () => void): void =>
      this.chapterSession.showDirectoryRecovery(message),
    restoreVerified: (display: ReaderControlSelectionDisplay, _stored: ReaderControlSelectionStoredProgress): void =>
      this.pagination.restoreMaterializedChapterContext(display.context, display.page, this.chapterSelectionToken),
    releaseImages: (): void => this.pagination.releaseUnretainedReadingImages(),
  };

  private readonly directoryOps: ReaderControlDirectoryOperationsHost = new ReaderControlDirectoryOperationsHost(
    this.directoryDataPort,
    this.directoryScopePort,
    this.directoryBookmarkPort,
    this.directoryActionsPort,
    this.directoryDisplayPort,
    this.transientFeedback,
  );

  private readonly directoryJumpProof: ReaderDirectoryJumpProof = new ReaderDirectoryJumpProof();


  private readonly ttsFollow: ReaderTtsPageFollow = new ReaderTtsPageFollow();
  private readonly autoPage: ReaderAutoPageCoordinator = new ReaderAutoPageCoordinator({
    now: (): number => readerMotionNowMs(),
    schedule: (callback: () => void, delayMs: number): number => setTimeout(callback, delayMs),
    cancel: (handle: number): void => clearTimeout(handle),
    active: (): boolean => this.renderState.published.mounted && !this.renderState.published.exiting && this.appForeground,
    ready: (): boolean => this.renderState.published.ready,
    canResumeTurn: (): boolean => !this.pageTurnState.pageTurnSettlementActive &&
      !this.renderState.published.paginationWork.busy && this.pageTurn.canTurnPage() &&
      this.renderState.pageInteractionEnabled(this.route) && !this.chromeState.readerWindowPolicyPending,
    turn: () => this.pageTurn.perform('next', 'autoTimer', this.autoPage.snapshot().generation),
    changed: (): void => {
      const nextRevision = this.sessionState.autoPageRevision + 1;
      const state = this.autoPage.snapshot(nextRevision);
      if (state.status !== 'running') this.pageTurn.cancelAutomaticPageStart('autoTimer');
      if (state.status === 'stopped') this.auxiliarySession.clearStaticCapsuleOrigin('autoPage');
      this.sessionState.autoPageStatus = state.status;
      this.sessionState.autoPageRemainingSeconds = state.remainingSeconds ?? 0;
      this.sessionState.autoPageRevision = nextRevision;
      this.playbackAndControl.observePrefetchActivity();
    },
  });

  private readonly shared: ReadingSessionSharedActors = {
    autoPage: this.autoPage,
    ttsFollow: this.ttsFollow,
    transientFeedback: this.transientFeedback,
    auxiliaryFlows: this.auxiliaryFlows,
    directoryJumpProof: this.directoryJumpProof,
    quickSearchPublication: this.quickSearchPublication,
    replaceRuntime: this.replaceRuntime,
    readingRecordGateway: this.readingRecordGateway,
    progressProducers: this.progressProducers,
    exitProgress: this.exitProgress,
    chapterWindow: this.chapterWindow,
    interactiveChapterPreparation: this.interactiveChapterPreparation,
    textSelectionActivity: this.textSelectionActivity,
    readingRecordHost: this.readingRecordHost,
    brightnessSession: this.brightnessSession,
    replacePanel: this.replacePanel,
    controlDirectory: this.controlDirectory,
    controlGeometry: this.controlGeometry,
    directoryOps: this.directoryOps,
    pageGeometry: this.pageGeometry,
  };

  private readonly sessionResources: ReadingSessionResources = {
    localSourceId: LOCAL_READING_SOURCE_ID,
    bookTurnComponentId: this.bookTurnSurfaceId,
    renderState: this.renderState,
    route: this.route,
    shared: this.shared,
  };

  private readonly pageTurn: ReaderPageTurnController = new ReaderPageTurnController(this.sessionResources,
    (): void => this.auxiliarySession.flushCapsuleMeasurement(),
    (work: ReaderDeferredTurnWork): void => this.applySettledViewportChanges(work),
    (): void => this.chapterSession.reloadCurrentChapter('deferred-replace'), {
      session: () => this.chapterSession.progressGateway(),
      handoffPendingProgress: (): void => this.chapterSession.handoffPendingProgress(),
      onProgressConfirmed: (stored): void => this.chapterSession.recordCommittedProgress(stored),
      onChapterCommitted: (chapter, title): void => this.chapterSession.afterPageCommitted(chapter, title),
      requestCatalog: (): void => this.chapterSession.scheduleCatalog(),
      openNextChapter: (chapter): void => this.chapterSession.openChapterByIndex(chapter, 0, 'next'),
      requestExit: (): void => this.chapterSession.requestExit(),
      applyRequestedChapter: (): void => this.chapterSession.onRequestedChapterChanged(),
      applyDeferredChapterSelection: (selection): void => this.chapterSession.applyDeferredChapterSelection(selection),
      renderPage: (prepared): ReaderPageTurnRenderPage => this.turnRenderPage(prepared),
      scheduleSpeechFollow: (): void => this.playbackAndControl.scheduleTtsFollow(),
      invalidateSpeechFollow: (): void => this.playbackAndControl.invalidateSpeechFollow(),
      onPageTurnCommitted: (): void => this.playbackAndControl.onPageTurnCommitted(),
      openControl: (): void => this.playbackAndControl.openControl(),
      stepContinuous: (direction) => this.pageChromeAndContinuous.stepContinuousPage(direction),
      discardAdjacentMeasurement: (): void => this.pagination.interruptAdjacentMeasurement(),
      publishDestination: (prepared): void => this.pagination.publishPreparedDestination(prepared),
      prepareNeighbour: (target, direction, preparation, selection, lifecycle, ready, error): void =>
        this.pagination.prepareAdjacentTarget(target, direction, preparation, selection, lifecycle, ready, error),
      measurePreviousChapter: (chapter, origin, offset, prepareOnly, context): void =>
        this.pagination.discoverPreviousChapterLastPage(chapter, origin, offset, prepareOnly, context),
      measurePageAt: (chapter, scalar): void => this.pagination.measureNextSlice(chapter, scalar),
      observeChapterTransition: (source, chapter, origin): void =>
        this.pageChromeAndContinuous.observeChapterTransition(source, chapter, origin),
      flushDeferredImages: (): void => this.pagination.flushDeferredReadingImagePixels(),
      reprojectChapter: (chapter): void => this.pagination.reprojectChapter(chapter),
    });
  private readonly pagination: ReaderPaginationController = new ReaderPaginationController(this.sessionResources, {
    session: () => this.chapterSession.progressGateway(),
    loadAdjacent: (chapter, selection, lifecycle, ready, fail): void =>
      this.chapterSession.loadChapterForPreparation(chapter, selection, lifecycle, ready, fail),
    onMeasurementFailed: (error): void => this.chapterSession.onMeasurementFailed(error),
    onProgressConfirmed: (stored): void => this.chapterSession.recordCommittedProgress(stored),
    commitVisibleProgress: (chapter, scalar): void => this.chapterSession.commitCurrentProgress(chapter, scalar),
    onPagePublished: (chapter, page, layout): void => {
      this.pageChromeAndContinuous.updatePageChrome(chapter, page, layout);
      this.playbackAndControl.onPagePublished((): void => this.pageChromeAndContinuous.finishRetainedChapterPresentation(
        this.renderState.published.lifecycleGeneration, this.chapterSelectionToken));
    },
    onPreparedDestination: (): void => this.pageTurn.invalidateBookmarkPageTurn(),
    onReverseMeasurementFailed: (): void => {
      this.pageTurn.drain();
      this.pageTurn.resumePendingPlayback();
    },
    onReversePrepared: (page, context, key, origin, offset, generation, selection, lifecycle): void =>
      this.pageTurn.completeReversePreparedTurn(page, context, key, origin, offset, generation, selection, lifecycle),
    onReverseCommitted: (): void => {
      if (this.renderState.noAnimationPageTurn(this.reduceMotion)) {
        this.pageTurn.completeDirectTurn('previous');
      } else {
        this.autoPage.pageCommitted();
        this.pageTurn.drain();
        this.pageTurn.resumePendingPlayback();
      }
    },
    onFirstPagePublishing: (chapter, lifecycle, selection): void =>
      this.pageChromeAndContinuous.observeRetainedChapterCommit(chapter, lifecycle, selection),
    onFirstPagePublished: (chapter, scalar, lifecycle, selection): void => {
      this.pageChromeAndContinuous.finishRetainedChapterPresentation(lifecycle, selection);
      this.chapterSession.markReadingReady(chapter, scalar);
      this.pageTurn.schedulePreparation();
      this.pageTurn.drain();
      this.pageTurn.scheduleBookTurnTextures();
    },
    onImageResolved: (image): void => { this.pageChromeAndContinuous.refreshContinuousImageFragment(image); },
    onPagePixelsUpdated: (): void => this.pageTurn.scheduleBookTurnTextures(),
  });
  private readonly chapterSession: ReaderChapterSessionController = new ReaderChapterSessionController(this.sessionResources, {
    admitCached: (): boolean => this.viewportAndPrefs.admitCachedEntryPreferences(),
    fontReady: (): boolean => this.viewportAndPrefs.entryFontReady(),
    loadAppearance: (): Promise<void> => this.viewportAndPrefs.ensureAppearanceLoaded(),
    loadSettings: (): Promise<void> => this.viewportAndPrefs.ensureSettingsLoaded(),
    onChapterReady: (): void => this.viewportAndPrefs.syncVolumeKeyPolicy(),
    restartEntry: (): void => this.restartReadingEntry(),
  }, (): void => this.auxiliarySession.cancelLaunch(), {
    measureEntry: (chapter, scalar, progress, selection, lifecycle): void =>
      this.pagination.measureAndPublishFirstPage(chapter, scalar, progress, selection, lifecycle),
    admitExpandedWindow: (chapter, expanded, ranges, map): boolean =>
      this.pagination.admitExpandedEntryWindow(chapter, expanded, ranges, map),
    invalidateChapterTurn: (): void => {
      this.pageTurn.invalidate(false);
      this.pagination.invalidateMeasurements();
    },
    discardCatalogPreparations: (): void => this.pageTurn.invalidate(true, true, true),
    drainTurnPreparation: (): void => this.pageTurn.drainPreparation(),
    resumePaging: (): void => this.pageTurn.drainInputAndResume(),
    onCatalogUpdated: (): void => {
      this.pageTurn.drainPreparation();
      this.pageTurn.drain();
      this.pageTurn.resumePendingPlayback();
    },
    onChapterWindowExpanded: (): void => {
      this.pageTurn.drainPreparation();
      this.pageTurn.drain();
      this.autoPage.resumePendingTurn();
    },
    finishChapterTurn: (continuous): void => this.pageTurn.finishChapterTurn(continuous),
    onBookmarkDirectoryChanged: (): void => this.pageTurn.onBookmarkDirectoryChanged(),
    deferRequestedChapter: (): void => this.pageTurn.deferRequestedChapter(),
    deferChapterSelection: (selection): void => this.pageTurn.deferChapterSelection(selection),
    cancelTurnPreparationRetry: (): void => this.pageTurn.cancelPreparationRetry(),
    deferExit: (pending): void => this.pageTurn.deferExit(pending),
    releaseTurnRecoveryInput: (): void => this.pageTurn.releaseRecoveryInput(),
    cancelTracking: (): boolean => {
      this.pageTurn.invalidate(false);
      return this.renderState.pageTurnInputBusy();
    },
    retireBookmarkGesture: (): void => this.pageTurn.retireBookmark(),
    rollbackUncommittedTurn: (): boolean => this.pageTurn.rollbackUncommittedBookTurnSettlement(),
    retirePointer: (): void => this.pageTurn.retirePointer(),
    rebuildContinuous: (keep, scalar): void => this.pageChromeAndContinuous.rebuildContinuousFragments(keep, scalar),
    beginChapterPresentation: (chapter, lifecycle, selection, load): void =>
      this.pageChromeAndContinuous.beginRetainedChapterPresentation(chapter, lifecycle, selection, load),
    chapterBodyReady: (lifecycle, selection): void =>
      this.pageChromeAndContinuous.markRetainedChapterBodyReady(lifecycle, selection),
    finishChapterPresentation: (lifecycle, selection): void =>
      this.pageChromeAndContinuous.finishRetainedChapterPresentation(lifecycle, selection),
    observePrefetch: (): void => this.playbackAndControl.observePrefetchActivity(),
    captureExitSpeech: () => this.playbackAndControl.captureExitSpeech(),
  });
  private readonly pageChromeAndContinuous: ReaderPageChromeAndContinuousController =
    new ReaderPageChromeAndContinuousController(this.sessionResources, this.pagination.nativeMeasurement, this.pagination.imageResources, {
      progressGateway: () => this.chapterSession.progressGateway(),
      refreshPageChrome: (): void => this.pageTurn.advanceRenderRevision(),
      captureRetainedFrame: (chrome) => this.pagination.captureRetainedFrame(this.turnRenderPage(), chrome),
      retainContinuousFrame: (frame): void => {
        this.pagination.retainNativeParagraphResources(frame);
        this.pagination.releaseUnretainedReadingImages();
      },
      resolveVisibleImage: (scalar): void => this.pagination.resolveContinuousImage(scalar),
      recordProgress: (stored): void => this.chapterSession.recordCommittedProgress(stored),
      finishScrollTurn: (direction): void => {
        if (direction !== undefined) this.pageTurn.completeRapid(direction);
        this.pageTurn.drain();
      },
      changeChapter: (direction): void => {
        if (direction === 'next') this.chapterSession.nextChapter();
        else this.chapterSession.previousChapter();
      },
      expandChapter: (chapter): void => { void this.chapterSession.expandEntryWindow(chapter); },
      manualInteraction: (): void => this.playbackAndControl.manualInteraction(),
      retirePagedInput: (): void => this.pageTurn.retirePointer(),
      requestBack: (): boolean => this.playbackAndControl.requestBack(),
      dispatchShortcut: (action): void => {
        if (action === 'next' || action === 'previous') this.pageTurn.request(action);
        else this.playbackAndControl.openControl(action === 'directory' ? 'moduleDirectory' : 'quickSearch');
      },
    });
  private readonly auxiliarySession: ReaderAuxiliarySessionHost = new ReaderAuxiliarySessionHost(this.sessionResources,
    (page: ReaderControlPage): void => {
      this.playbackAndControl.prepareControlPage(page);
      this.viewportAndPrefs.syncControlWindowChrome(false);
    },
    (): void => this.playbackAndControl.dismissControlShell());
  private readonly launchMotion: ReaderPlaybackLaunchMotion = {
    clearStaticCapsuleOrigin: (type): void => this.auxiliarySession.clearStaticCapsuleOrigin(type),
    prepareControlOpen: (page) => this.auxiliarySession.prepareControlOpen(page),
    rememberCapsuleOriginOnHide: (location): void => this.auxiliarySession.rememberCapsuleOriginOnHide(location),
    cancel: (reason): void => this.auxiliarySession.cancel(reason),
    beginSessionCapsuleMorph: (type): boolean => this.auxiliarySession.beginSessionCapsuleMorph(type),
    acknowledgeAutoPageLaunch: (status): boolean => this.auxiliarySession.acknowledgeAutoPageLaunch(status),
    rememberStaticSessionCapsuleOrigin: (type, loc): void => this.auxiliarySession.rememberStaticSessionCapsuleOrigin(type, loc),
    onSessionStopped: (type): void => this.auxiliarySession.onSessionStopped(type),
    syncTtsLaunchState: (status): void => this.auxiliarySession.syncTtsLaunchState(status),
    waitForLaunchMotion: (): Promise<void> => this.auxiliarySession.waitForLaunchMotion(),
  };
  private readonly playbackAndControl: ReaderPlaybackAndControlController = new ReaderPlaybackAndControlController(
    this.sessionResources, this.launchMotion, {
      session: () => this.chapterSession.gatewayOrUndefined(),
      beginControlOpen: (): boolean => this.pageTurn.beginControlOpen(),
      advanceControlRender: (): void => this.pageTurn.advanceRenderRevision(),
      retireTurnInput: (): void => {
        this.pageTurn.retirePointer();
        this.pageTurn.cancelAutomaticPageStart();
      },
      cancelAutomaticPageStart: (origin): void => this.pageTurn.cancelAutomaticPageStart(origin),
      requestExit: (): void => this.chapterSession.requestExit(),
      refreshChapter: (): void => this.chapterSession.refreshCurrentChapter(),
      hydrateCatalog: (): Promise<void> | undefined => this.chapterSession.hydrateCatalogIfPending(),
      advanceSpeechChapter: (index, offset): void => this.chapterSession.openChapterByIndex(index, offset, 'tts'),
      commitSpeechProgress: (chapter, anchor, layout, current, selection): Promise<void> =>
        this.chapterSession.commitTtsProgress(chapter, anchor, layout, current, selection),
      completeEntryWindow: (chapter): Promise<void> => this.chapterSession.completeEntryWindow(chapter),
      retryEntry: (): void => this.chapterSession.retryLoad(),
      followContinuousScalar: (scalar): boolean => this.pageChromeAndContinuous.followContinuousScalar(scalar),
      followPagedSpeech: (chapter, target): void => this.followPagedSpeech(chapter, target),
    },
    (syncVolumeKey: boolean): void => this.viewportAndPrefs.syncControlWindowChrome(syncVolumeKey),
    (): void => this.viewportAndPrefs.rearmScreenAwake(),
    (): void => this.viewportAndPrefs.refreshTtsWindowPolicy());
  private readonly viewportAndPrefs: ReaderViewportAndPrefsController = new ReaderViewportAndPrefsController(this.sessionResources, {
    rememberWindowLayout: (layout): void => this.pagination.measurementCoordinator.rememberWindowLayout(layout),
    reflowWindow: (windowLayout, applyChrome, beginMeasurement): void => this.pagination.measurementCoordinator.reflowWindow({
      hasTurnInFlight: (): boolean => this.pageTurnState.pageTurnSettlementActive,
      deferForTurn: (): void => this.pageTurn.deferWindowReflow(),
      windowLayout,
      applyChrome,
      invalidateTurn: (): void => this.pageTurn.invalidate(true, false, false),
      invalidatePagination: (): void => this.pagination.invalidateMeasurements(),
      hasMaterializedChapter: (): boolean => this.renderState.published.currentChapter !== undefined,
      isCompleting: (): boolean => this.renderState.published.paginationWork.busy,
      deferMeasurement: (): void => this.pagination.measurementCoordinator.deferMeasurement(true),
      beginMeasurement,
    }),
    reprojectChapter: (scalar: number): void => this.reprojectVisibleChapter(scalar),
    deferViewport: (width: number, height: number): void => this.pageTurn.deferViewport(width, height),
    invalidateTurn: (preserveTtsFollow: boolean): void => this.pageTurn.invalidate(true, false, preserveTtsFollow),
    deferAppearance: (snapshot): void => this.pageTurn.deferAppearance(snapshot),
    settleContinuousProgress: (): Promise<void> => this.pageChromeAndContinuous.sampleAndCommitContinuous(),
    deferWindowSettings: (): void => this.pageTurn.deferWindowSettings(true),
    resumeAutomaticPlayback: (): void => this.playbackAndControl.resumeAutomatic(),
    stopTtsOnScreenOff: (): void => this.playbackAndControl.stopTtsForScreenOff(),
    pauseAutomaticForScreenLock: (): void => this.autoPage.pause('background'),
    observePrefetchActivity: (): void => this.playbackAndControl.observePrefetchActivity(),
    dispatchSmartGesture: (action): void => {
      if (action === 'back') this.playbackAndControl.requestBack();
      else if (action === 'toggleControls') this.playbackAndControl.openControl();
      else if (action === 'pageNext') this.pageTurn.request('next');
      else if (action === 'scrollNext') this.pageChromeAndContinuous.stepContinuousPage('next', READER_SMART_GESTURE_VIEWPORT_FRACTION);
    },
    requestPageTurn: (direction): void => { this.pageTurn.request(direction); },
    onConversionChanged: (): void => {
      this.playbackAndControl.stopTts();
      this.autoPage.pause('touch');
      this.chapterSession.reloadCurrentChapter('conversion');
    },
    awaitOrdinaryFirstPagePersistence: (): Promise<void> => this.pagination.awaitOrdinaryFirstPagePersistence(),
    deferReplaceReload: (): void => this.pageTurn.deferReplaceReload(),
    reloadCurrentChapter: (reason: string): void => this.chapterSession.reloadCurrentChapter(reason),
  });

  private readonly sceneActors: ReaderMountedReadingSceneActors = {
    turn: this.pageTurn,
    chapterSession: this.chapterSession,
    viewport: this.viewportAndPrefs,
    pageChrome: this.pageChromeAndContinuous,
    playback: this.playbackAndControl,
    capsule: this.auxiliarySession,
    controlDirectory: this.controlDirectory,
    controlGeometry: this.controlGeometry,
  };

  private renderStageAttached: boolean = false;
  private afterRenderStageDetached: (() => void) | undefined = undefined;
  private readonly sceneView: ReaderMountedReadingSceneView = {
    bookTurnSurfaceId: this.bookTurnSurfaceId,
    published: this.renderState.published,
    currentPage: (): ReaderPageTurnRenderPage => this.turnRenderPage(),
    preparedPage: (direction: ReaderPageTurnDirection): ReaderPageTurnRenderPage | undefined => {
      const prepared = this.pageTurn.prepared(direction);
      return prepared === undefined ? undefined : this.turnRenderPage(prepared);
    },
    expanded: (): boolean => this.expandedLayout,
    foreground: (): boolean => this.appForeground,
    windowChromeActive: (): boolean => this.windowChromeActive,
    reduceMotion: (): boolean => this.reduceMotion,
    windowMetricsRevision: (): number => this.readerWindowMetricsRevision,
    sourceId: (): string => this.sourceId,
    bookId: (): string => this.bookId,
    sourceName: (): string => this.sourceName,
    loadingTitle: (): string => this.chromeState.chapterTitle || this.bookTitle,
    scheme: (): string => readerThemeDefinition(this.chromeState.appearanceSnapshot.activeTheme).scheme,
    sessionLaunchMaterial: (): ReaderCustomSurfacePaint =>
      readerCustomSurfacePaint('sessionCapsule', this.launchNavigationPreferences),
    bookmarkRecovery: (): ReadingDirectoryRecovery => this.bookmarkRecovery,
    sourceSwitchTransaction: (): string | undefined => this.sourceSwitchTransactionId,
    sourceSwitchScopeId: (): number => this.sourceSwitchScopeId,
    sourceSwitchFailure: (): string => this.sourceSwitchFailureMessage,
    sourceSwitchRollingBack: (): boolean => this.sourceSwitchRollbackInFlight,
    sourceSwitchVisible: (): boolean => this.sourceSwitchCompletionVisible || this.sourceSwitchPresentationVisible,
    inputRevision: (): number => this.pageTurnState.pageTurnInputRevision,
    onRenderStageAttached: (): void => { this.renderStageAttached = true; },
    onRenderStageDetached: (): void => {
      this.renderStageAttached = false;
      this.finishRenderStageRetirement();
    },
    textSelectionAllowed: (): boolean => {
      const ttsStatus = this.sessionState.ttsState.status;
      const turnPhase = this.pageTurn.inputPhase();
      return readerTextSelectionEnabled({
        configured: this.viewportAndPrefs.settingsSnapshot().longPressSelectText,
        mounted: this.sessionState.mounted,
        exitRequested: this.sessionState.exitRequested,
        pageReady: this.sessionState.phase === 'ready' && this.renderState.published.currentPage !== undefined,
        controlVisible: this.playbackAndControl.controlVisible(),
        controlObscured: this.controlObscured,
        interactionBlocked: !this.playbackAndControl.isReaderPageInteractionEnabled() ||
          this.playbackAndControl.recoveryRequestCurrent(),
        pageTurnActive: this.pageTurnState.pageTurnSettlementActive || turnPhase === 'dragging' || turnPhase === 'settling',
        autoPageActive: this.playbackAndControl.automaticState().status !== 'stopped',
        ttsActive: ttsStatus === 'preparing' || ttsStatus === 'playing' || ttsStatus === 'paused' ||
          ttsStatus === 'resuming' || ttsStatus === 'interrupted' || ttsStatus === 'stopping',
      });
    },
    quoteCard: this.quoteCardAction(),
    selectionActivity: (owner: string, active: boolean): void =>
      this.pageChromeAndContinuous.admitTextSelectionActivity(this.textSelectionActivity, owner, active),
    controlFrame: (): ReaderNativeControlFrameInput => this.controlFrameInput(),
    controlIntent: (): ReaderControlIntentHandler => this.controlPanelIntent(),
    onSwitchSource: (focusId?: string): void => this.onSwitchSource(focusId),
    onDismissSourceSwitchFailure: (scope: number): void => this.onDismissSourceSwitchFailure(scope),
    onRetryFailedSourceSwitch: (scope: number): void => this.onRetryFailedSourceSwitch(scope),
    smartGesturesEnabled: (): boolean => this.smartGestureSettings.enabled,
    onToggleSessionCapsule: (): void => {
      if (this.auxiliarySession.sessionCapsuleType() === 'tts') this.playbackAndControl.toggleTts();
      else this.playbackAndControl.toggleAutoPage();
    },
    onViewportResize: (width: number, height: number): void => this.viewportAndPrefs.updateViewportSize(width, height),
    onKeyEvent: (event: KeyEvent): boolean => this.pageChromeAndContinuous.handleKeyEvent(event),
  };

  private quoteCardAction(): ReaderQuoteCardAction {
    return (text: string, anchor: string, current: () => boolean): Promise<ReaderShareResult> => {
      const actions = readerSystemShareActions((): UIContext => this.getUIContext(), anchor);
      return actions.shareQuoteCard(
        text,
        this.bookTitle,
        (): Promise<ReaderQuoteCardCopy | undefined> => exportReaderQuoteCard(
          this.getUIContext(),
          text,
          this.bookTitle,
          this.bookAuthor,
          this.viewportAndPrefs.appearanceSnapshot(),
          current,
        ),
        current,
      );
    };
  }

  private controlFrameInput(): ReaderNativeControlFrameInput {
    const _session = this.chromeState.controlSession;
    const _launch = this.overlayState.sessionLaunch;
    void _session;
    void _launch;
    const mount: ReaderNativeControlMountPort = {
      entryCatalogNavigation: this.chapterSession.entryCatalogNavigation,
      entryCatalogPending: this.chapterSession.entryCatalogPending,
    };
    const pageChrome: ReaderNativeControlPageChromePort = {
      controlProgress: (): number => this.pageChromeAndContinuous.controlProgress(),
    };
    const directory: ReaderNativeControlDirectoryPort = {
      publication: this.directoryOps.publication,
      catalogPosition: (): number => this.directoryOps.catalogPosition(),
      loadBookmarks: (): void => this.directoryOps.loadBookmarks(),
      requestDownload: (chapterIndex?: number): void => this.directoryOps.requestDownload(chapterIndex),
      selectChapter: (chapterIndex: number): void => this.directoryOps.selectChapter(chapterIndex),
      selectNavigationTarget: (
        chapterIndex: number,
        chapterOffsetScalar: number,
        positionScope?: RemoteReadingPositionScope,
        directoryTargetProof?: ReaderDirectoryTargetProof,
      ): void => this.directoryOps.selectNavigationTarget(
        chapterIndex,
        chapterOffsetScalar,
        positionScope,
        directoryTargetProof,
      ),
      selectBookmarkAnchor: (
        chapterIndex: number,
        chapterOffset: number,
        positionScope?: RemoteReadingPositionScope,
      ): void => this.directoryOps.selectBookmarkAnchor(chapterIndex, chapterOffset, positionScope),
      step: (delta: number): void => this.directoryOps.step(delta),
      seek: (percent: number): void => this.directoryOps.seek(percent),
    };
    const bookmark: ReaderNativeControlBookmarkPort = {
      toggle: (): void => this.pageTurn.toggleBookmark(),
      controlStatus: (revision: number) => this.pageTurn.bookmarkControlStatus(revision),
      controlEnabled: (revision: number): boolean => this.pageTurn.bookmarkControlEnabled(revision),
    };
    const recovery: ReaderNativeControlRecoveryPort = {
      open: (identity: string): void => this.playbackAndControl.openRecovery(identity),
      hasContent: (): boolean => this.playbackAndControl.hasRecoveryContent(),
      overlayId: (): string => this.playbackAndControl.recoveryOverlayId(),
    };
    const mutation: ReaderNativeControlMutationPort = {
      chineseConversionIdentity: (): string => this.viewportAndPrefs.chineseConversionIdentity(),
      dispatchChineseConversionAction: (mode, identity?: string): void =>
        this.viewportAndPrefs.dispatchChineseConversionAction(mode, identity),
    };
    return new LocalNativeControlFrameInput(
      (): ReaderNativeControlFrameRoute => ({
        sourceId: this.sourceId,
        sourceName: this.sourceName,
        bookId: this.bookId,
        bookTitle: this.bookTitle,
        chapterCount: this.totalChapters,
      }),
      (): ReaderNativeControlChromePort => this.chromeState,
      (): ReaderNativeControlOverlayPort => this.overlayState,
      (): ReaderNativeControlProjectionPort => this.pageTurnState,
      (): ReaderNativeControlSessionPort => this.sessionState,
      mount,
      this.controlGeometry,
      pageChrome,
      directory,
      bookmark,
      this.controlAuxiliaryPort(),
      recovery,
      mutation,
      this.controlBrightnessPort(),
      (): boolean => this.playbackAndControl.readerInputIsCurrent(),
      (): number => this.viewportAndPrefs.layoutSnapshot().systemFontScale,
      (): string => this.readerAppScheme,
      (): number => this.readerWindowMetricsRevision,
      (): number => this.chromeState.tocEntries.length,
      (): number => {
        const catalogPosition = this.directoryOps.catalogPosition();
        if (catalogPosition >= 0) return catalogPosition;
        const activeIndex = this.chapterSession.activeChapterIndex();
        let readablePosition = 0;
        for (const entry of this.chromeState.tocEntries) {
          if (entry.navigable === false) continue;
          if (entry.index === activeIndex) return readablePosition;
          readablePosition += 1;
        }
        return -1;
      },
      (): number => this.chapterSession.activeChapterIndex(),
      (): boolean =>
        this.directoryOps.selection.ticket !== undefined ||
        (this.renderState.published.currentChapter === undefined && this.renderState.published.retainedChapterFrame !== undefined),
      (): boolean => this.playbackAndControl.isControlInputEnabled(),
      (): boolean => this.controlObscured,
      (): boolean => this.chapterStartBookmarkCreationEnabled,
      (): string => this.bookmarkLoadMessage,
      (): ReadingDirectoryRecovery => this.bookmarkRecovery,
      (): ReaderAutoPageState => this.playbackAndControl.automaticState(),
      (): ReaderAutoPageFullConfiguration => this.playbackAndControl.automaticConfiguration(),
      (): boolean => this.reduceMotion,
      (): boolean => this.offlineBookOperationActive,
      (): boolean => this.playbackAndControl.canRefreshCurrentChapter(),
      (): ReaderBookIdentity | undefined => this.bookmarkIdentity,
      this.quickSearchPublication,
    );
  }

  private controlBrightnessPort(): ReaderNativeControlBrightnessPort {
    const port: ReaderNativeControlBrightnessPort = {
      automatic: (): boolean => this.brightnessSession.automatic(),
      setManual: (percent: number): void => this.brightnessSession.setManual(percent),
      toggleAutomatic: (): void => this.brightnessSession.toggleAutomatic(),
      cancel: (): void => this.brightnessSession.cancel(),
    };
    return port;
  }

  private controlPreferencesPort(): ReaderControlDirectoryPreferencesPort {
    const port: ReaderControlDirectoryPreferencesPort = {
      applyWindowPolicyForChromeOwner: (): void => this.viewportAndPrefs.applyWindowPolicyForChromeOwner(),
      changeAppearanceTheme: (theme): void => this.viewportAndPrefs.changeAppearanceTheme(theme),
      changeAppearanceDayTheme: (theme): void => this.viewportAndPrefs.changeAppearanceDayTheme(theme),
      changeAppearanceNightTheme: (theme): void => this.viewportAndPrefs.changeAppearanceNightTheme(theme),
      changeAppearanceFont: (font): void => this.viewportAndPrefs.changeAppearanceFont(font),
      changeAppearanceFontOrder: (order: ReaderAppearanceFontSlot[]): ReaderControlFontOrderPresentation => {
        const lifecycle = this.chapterSession.lifecycleGeneration();
        const visit = this.controlDirectory.visitRevision();
        let retired = false;
        const current = (): boolean => !retired && this.chapterSession.mounted() &&
          lifecycle === this.chapterSession.lifecycleGeneration() && visit === this.controlDirectory.visitRevision();
        return {
          displayed: this.viewportAndPrefs.commitAppearanceFontOrder(order).then((snapshot): boolean =>
            current() && snapshot !== undefined),
          current,
          retire: (): void => { retired = true; },
        };
      },
      importReaderCustomFont: (): void => this.viewportAndPrefs.importReaderCustomFont(),
      changeAppearanceIndent: (indent): void => this.viewportAndPrefs.changeAppearanceIndent(indent),
      toggleAppearanceAlignment: (current): void => this.viewportAndPrefs.toggleAppearanceAlignment(current),
      stepAppearanceMetric: (metric, direction): void => this.viewportAndPrefs.stepAppearanceMetric(metric, direction),
      changeReaderSetting: (key, value: boolean): void => this.viewportAndPrefs.changeReaderSetting(key, value),
      changeWidePageLayout: (value): void => this.viewportAndPrefs.changeWidePageLayout(value),
      changeReaderScreenDirection: (direction): void => this.viewportAndPrefs.changeReaderScreenDirection(direction),
      changeReaderScreenTimeout: (timeout): void => this.viewportAndPrefs.changeReaderScreenTimeout(timeout),
      changeReaderPageTurnStyle: (style): void => this.viewportAndPrefs.changeReaderPageTurnStyle(style),
    };
    return port;
  }

  private controlAuxiliaryPort(): ReaderNativeControlAuxiliaryPort {
    return new LocalNativeControlAuxiliaryPort(this.auxiliarySession);
  }

  private controlPanelIntent(): ReaderControlIntentHandler {
    const interaction: ReaderNativeControlInteractionPort = {
      requestControlSession: (next: ReaderControlSessionState, _origin?: string): void =>
        this.playbackAndControl.requestControlSession(next),
      isControlInputEnabled: (): boolean => this.playbackAndControl.isControlInputEnabled(),
      onControlInputActivity: (): void => this.playbackAndControl.onControlInputActivity(),
      hideControl: (): void => this.playbackAndControl.hideControl(),
      switchSource: (focusId?: string): void => this.playbackAndControl.switchSource(focusId),
      refreshCurrentChapter: (): void => this.playbackAndControl.refreshCurrentChapter(),
      setControlPage: (page: ReaderControlPage, _origin?: string): void =>
        this.playbackAndControl.setControlPage(page),
      updateQuickSearchQuery: (query: string): void => this.playbackAndControl.updateQuickSearchQuery(query),
      runQuickSearch: (): void => this.playbackAndControl.runQuickSearch(),
      loadMoreQuickSearch: (needMore: boolean): void => this.playbackAndControl.loadMoreQuickSearch(needMore),
      selectSearchResult: (result, scope: number, ordinal: number): void =>
        this.playbackAndControl.selectSearchResult(result, scope, ordinal),
      openQuickReplace: (): void => this.playbackAndControl.openQuickReplace(),
      importControlReplace: (): Promise<void> => this.playbackAndControl.importControlReplace(),
      exportControlReplace: (): Promise<void> => this.playbackAndControl.exportControlReplace(),
    };
    const autoPlayback: ReaderNativeControlAutoPlaybackPort = {
      setSessionTimer: (minutes: number, seconds: number): void =>
        this.autoPage.setSessionTimer(minutes, seconds),
      setFollowHighlight: (enabled: boolean): void =>
        this.autoPage.setFollowHighlight(enabled),
    };
    const playback: ReaderNativeControlPlaybackPort = {
      auto: autoPlayback,
      toggleAutoPage: (): void => this.playbackAndControl.toggleAutoPage(),
      stopAutoPage: (): void => this.playbackAndControl.stopAutoPage(),
      changeAutoPageSpeed: (deltaSeconds: number): void =>
        this.playbackAndControl.changeAutoPageSpeed(deltaSeconds),
      setAutoPageSpeed: (seconds: number, onDeclined?: () => void): void =>
        this.playbackAndControl.setAutoPageSpeed(seconds, onDeclined),
    };
    const recovery: ReaderNativeControlRecoveryPort = {
      open: (identity: string): void => this.playbackAndControl.openRecovery(identity),
      hasContent: (): boolean => this.playbackAndControl.hasRecoveryContent(),
      overlayId: (): string => this.playbackAndControl.recoveryOverlayId(),
    };
    const directory: ReaderNativeControlDirectoryPort = {
      publication: this.directoryOps.publication,
      catalogPosition: (): number => this.directoryOps.catalogPosition(),
      loadBookmarks: (): void => this.directoryOps.loadBookmarks(),
      requestDownload: (chapterIndex?: number): void => this.directoryOps.requestDownload(chapterIndex),
      selectChapter: (chapterIndex: number): void => this.directoryOps.selectChapter(chapterIndex),
      selectNavigationTarget: (
        chapterIndex: number,
        chapterOffsetScalar: number,
        positionScope?: RemoteReadingPositionScope,
        directoryTargetProof?: ReaderDirectoryTargetProof,
      ): void => this.directoryOps.selectNavigationTarget(
        chapterIndex,
        chapterOffsetScalar,
        positionScope,
        directoryTargetProof,
      ),
      selectBookmarkAnchor: (
        chapterIndex: number,
        chapterOffset: number,
        positionScope?: RemoteReadingPositionScope,
      ): void => this.directoryOps.selectBookmarkAnchor(chapterIndex, chapterOffset, positionScope),
      step: (delta: number): void => this.directoryOps.step(delta),
      seek: (percent: number): void => this.directoryOps.seek(percent),
    };
    const progress: ReaderNativeControlProgressPort = {
      beginExit: (): void => this.chapterSession.beginExit(),
    };
    const turnInput: ReaderNativeControlTurnInputPort = {
      requestCatalog: (): void => this.chapterSession.scheduleCatalog(),
    };
    const mutation: ReaderNativeControlMutationPort = {
      chineseConversionIdentity: (): string => this.viewportAndPrefs.chineseConversionIdentity(),
      dispatchChineseConversionAction: (mode, identity?: string): void =>
        this.viewportAndPrefs.dispatchChineseConversionAction(mode, identity),
    };
    const speech: ReaderNativeControlSpeechPort = {
      retryTtsConfigurationMetadataOnOpen: (): void =>
        this.playbackAndControl.retryTtsConfigurationMetadataOnOpen(),
      toggleTts: (): void => this.playbackAndControl.toggleTts(),
      stopTts: (): void => this.playbackAndControl.stopTts(),
      previousTtsUtterance: (): void => this.playbackAndControl.previousTtsParagraph(),
      nextTtsUtterance: (): void => this.playbackAndControl.nextTtsParagraph(),
      seekTtsUtterance: (sliceIndex: number): void => this.playbackAndControl.seekTtsParagraph(sliceIndex),
      changeTtsRate: (rate: number, onDeclined?: () => void): void =>
        this.playbackAndControl.setTtsRate(rate, onDeclined),
      changeTtsTimer: (minutes: number, seconds: number, mode?: ReaderTtsTimerMode): void =>
        this.playbackAndControl.setTtsTimer(mode ?? 'duration', minutes, seconds),
      changeTtsFollowHighlight: (enabled: boolean): void =>
        this.playbackAndControl.setTtsFollowHighlight(enabled),
      changeTtsPauseOnInterruption: (enabled: boolean): void =>
        this.playbackAndControl.setTtsPauseOnInterruption(enabled),
      changeTtsAllowMixing: (enabled: boolean): void =>
        this.playbackAndControl.setTtsAllowMixing(enabled),
      changeTtsBackgroundPlayback: (enabled: boolean): void =>
        this.playbackAndControl.setTtsBackgroundPlayback(enabled),
      changeTtsKeepScreenOn: (enabled: boolean): void =>
        this.playbackAndControl.setTtsKeepScreenOn(enabled),
      changeTtsFailurePolicy: (policy: 'skip' | 'stop'): void =>
        this.playbackAndControl.setTtsFailurePolicy(policy),
      changeTtsVoice: (language: string, person: number): void =>
        this.playbackAndControl.changeTtsVoice(language, person),
      auditionReaderTtsVoice: (language: string, person: number): Promise<void> =>
        this.playbackAndControl.auditionReaderTtsVoice(language, person),
      stopReaderTtsAudition: (): void => this.playbackAndControl.stopReaderTtsAudition(),
      changeTtsEngine: (engine: string): Promise<void> => this.playbackAndControl.changeTtsEngine(engine),
      saveHttpTtsEngine: (config: ReaderTtsConfigurationDraft): Promise<void> => this.playbackAndControl.saveTtsConfig(config),
      deleteHttpTtsEngine: (id: number): Promise<void> => this.playbackAndControl.deleteTtsConfig(id),
    };
    const bookmarks: ReaderNativeControlBookmarkPort = {
      toggle: (): void => this.pageTurn.toggleBookmark(),
      controlStatus: (revision: number) => this.pageTurn.bookmarkControlStatus(revision),
      controlEnabled: (revision: number): boolean => this.pageTurn.bookmarkControlEnabled(revision),
    };
    const actors: ReaderNativeControlActors = new LocalNativeControlActors(
      interaction,
      playback,
      this.replacePanel,
      this.controlDirectory,
      this.controlGeometry,
      recovery,
      directory,
      progress,
      turnInput,
      this.controlBrightnessPort(),
      this.controlPreferencesPort(),
      mutation,
      speech,
      bookmarks,
      this.controlAuxiliaryPort(),
    );
    const other: ReaderNativeControlActions = {
      bookmarkEnabled: (): boolean =>
        this.pageTurn.bookmarkControlEnabled(this.pageTurnState.bookmarkPresentationRevision),
      windowMetricsRevision: (): number => this.readerWindowMetricsRevision,
      openBookInfo: (): void => this.onOpenBookInfo(),
      deleteBookmarks: (times: number[]): void => this.onDeleteBookmarks(times),
      createBookmark: (request: ReaderDirectoryChapterStartBookmarkRequest): void =>
        this.onCreateChapterStartBookmark(request),
      reduceMotion: (): boolean => this.reduceMotion,
    };
    return readerNativeControlIntent(actors, other);
  }

  private readonly projectTurnChrome: ReaderTurnPageChromeProjection = (chapter, title, start, end, layout) =>
    this.pageChromeAndContinuous.pageChromeSnapshotFor(chapter, title, start, end, layout);

  private turnRenderPage(prepared?: PreparedReaderPageTurn): ReaderPageTurnRenderPage {
    if (prepared === undefined) {
      return currentReaderTurnRenderPage(this.renderState, this.route, this.projectTurnChrome,
        () => this.pageTurn.bookmarkSnapshotCurrent(this.pageTurnState.bookmarkPresentationRevision));
    }
    return preparedReaderTurnRenderPage(this.renderState, prepared, this.projectTurnChrome,
      () => this.pageTurn.bookmarkSnapshotPrepared(prepared.key.chapterIndex, prepared.key.sourceId, prepared.key.bookId,
        prepared.context.contentVersion, prepared.page.startScalar, prepared.page.endScalar));
  }

  private followPagedSpeech(chapter: ReadingSessionChapter, target: ReaderTtsFollowTarget): void {
    const facts = this.renderState.published;
    const page = facts.currentPage;
    const key = this.pageGeometry.existingChapterKey(this.renderState, this.route, ReaderWindowCoordinator.metrics(), chapter.chapterIndex);
    if (page === undefined || key === undefined) return;
    const index = facts.physicalPagination.index;
    const current = index.findContainingPage(key, page.startScalar);
    const destination = index.findContainingPage(key, target.scalar);
    const plan = planReaderTtsFollowPage(target, page.startScalar, current, destination, (direction) => {
      const prepared = this.pageTurn.prepared(direction);
      return prepared === undefined ? undefined : { chapterIndex: prepared.context.chapter.chapterIndex,
        startScalar: prepared.page.startScalar, endScalar: prepared.page.endScalar };
    });
    switch (plan.action) {
      case 'aligned': this.ttsFollow.aligned(target); break;
      case 'prepare': this.pageTurn.enqueuePreparation(plan.direction); break;
      case 'turn': this.pageTurn.perform(plan.direction, 'ttsFollow', 0, target); break;
      case 'position':
        if (this.ttsFollow.positioning === target || facts.paginationWork.busy) return;
        this.ttsFollow.positioning = target;
        this.pagination.measureAndPublishFirstPage(chapter, target.scalar, 0, this.chapterSelectionToken, facts.lifecycleGeneration);
        break;
      case 'wait': break;
    }
  }

  aboutToAppear(): void {
    this.readingRecordTitle = this.bookTitle.trim().length > 0 ? this.bookTitle.trim() : this.bookId;
    this.pageTurnState.renderStageVisible = true;
    this.pageTurn.mount();
    this.chapterSession.beginMountSession();
    this.pageChromeAndContinuous.startClock();
    this.mountReadingPreferences();
    this.auxiliarySession.prepareOnMount();
    this.chapterSession.finishMountSession();
    this.syncChapterBookmarkCache();
  }

  aboutToDisappear(): void {
    this.retirePlayback();
    this.chapterSession.unmountSession();
    this.pageChromeAndContinuous.stopClock();
    this.pageChromeAndContinuous.clearChapterPresentation();
    this.pageTurn.invalidate(false);
    this.retireRenderStage((): void => {
      this.pageTurn.dispose();
      this.pageChromeAndContinuous.resetContinuousState();
      this.pagination.dispose();
      this.chapterSession.closeGateway();
      this.viewportAndPrefs.resetConversionLoad();
      this.viewportAndPrefs.dispose();
      this.auxiliarySession.dispose();
      this.chapterWindow.clear();
    });
  }

  private retireRenderStage(cleanup: () => void): void {
    // A mounted stage keeps both page slots even after the published page is cleared.
    const retiring = this.afterRenderStageDetached !== undefined;
    this.afterRenderStageDetached = cleanup;
    if (retiring) return;
    this.pageTurn.bridge.releaseContent();
    const attached = this.renderStageAttached;
    this.pageTurnState.renderStageVisible = false;
    if (!attached) this.finishRenderStageRetirement();
  }

  private finishRenderStageRetirement(): void {
    if (this.afterRenderStageDetached === undefined) return;
    // Wait for the offscreen capture as well as the mounted page slots. The scene is
    // unmounted for admission purposes, so the bridge drains without a new snapshot.
    const release = (): void => {
      const cleanup = this.afterRenderStageDetached;
      this.afterRenderStageDetached = undefined;
      cleanup?.();
    };
    void this.pageTurn.bridge.refreshTextures().then(release, release);
  }

  private mountReadingPreferences(): void {
    this.viewportAndPrefs.syncViewportOnMount();
    this.viewportAndPrefs.resetConversionLoad();
    void this.viewportAndPrefs.loadChineseConversionMode(this.renderState.published.lifecycleGeneration);
  }

  private retirePlayback(): void {
    this.chapterSession.handoffBeforeRetiringPlayback();
    this.playbackAndControl.dispose();
    this.chapterSession.resetRetiredSession();
  }

  private restartReadingEntry(): void {
    if (!this.chapterSession.mounted() || this.afterRenderStageDetached !== undefined) return;
    this.retirePlayback();
    this.auxiliarySession.cancel('sourceChanged');
    this.auxiliarySession.clearStaticCapsuleOrigin();
    this.chapterSession.beginIdentityChange();
    this.pageTurn.invalidate(false);
    this.retireRenderStage((): void => {
      this.pageTurn.dispose();
      this.pageChromeAndContinuous.resetContinuousState();
      this.pagination.dispose();
      this.chapterSession.closeGateway();
      this.chapterWindow.clear();
      this.pageTurn.mount();
      this.chapterSession.resumeMountAfterIdentityChange();
      this.pageTurnState.renderStageVisible = true;
      this.pageChromeAndContinuous.startClock();
      this.viewportAndPrefs.releaseWindowPolicyOwnership();
      this.viewportAndPrefs.retireSystemEvents();
      this.mountReadingPreferences();
      this.chapterSession.finishIdentityChange();
    });
  }

  private onReaderIdentityChanged(): void {
    this.restartReadingEntry();
    this.readingRecordTitle = this.bookTitle.trim().length > 0 ? this.bookTitle.trim() : this.bookId;
    this.chapterSession.syncReadingRecordClock();
  }

  private onRemoteCatalogChanged(): void {
    this.chapterSession.onCatalogChanged();
  }

  private onRequestedChapterChanged(): void {
    this.chapterSession.onRequestedChapterChanged();
  }

  private onRequestedBookmarkAnchorChanged(): void {
    this.chapterSession.onRequestedBookmarkAnchorChanged();
  }

  private reprojectVisibleChapter(scalar: number): void {
    const chapter = this.renderState.published.currentChapter;
    if (chapter === undefined) return;
    if (this.chromeState.readerSettingsSnapshot.navigationMode === 'continuous') {
      this.pageChromeAndContinuous.rebuildContinuousFragments(false, scalar);
      this.chapterSession.captureContinuousEntryAnchor(chapter, scalar);
    }
    this.pagination.measureAndPublishFirstPage(chapter, scalar, 0, this.route.chapterSelectionToken(),
      this.renderState.published.lifecycleGeneration);
  }

  private applySettledViewportChanges(work: ReaderDeferredTurnWork): void {
    const viewport = this.viewportAndPrefs;
    if (work.appearance !== undefined) viewport.admitAppearanceSnapshot(work.appearance);
    if (work.viewport !== undefined) viewport.updateViewportSize(work.viewport.width, work.viewport.height);
    if (work.windowReflow) viewport.reflowAfterWindowGeometryChange();
    if (work.windowSettings !== undefined) viewport.applyDeferredWindowSettings();
  }

  private onExpandedLayoutChanged(): void {
    this.viewportAndPrefs.reflowAfterWindowGeometryChange();
  }

  private onWindowMetricsRevisionChanged(): void {
    this.viewportAndPrefs.reflowAfterWindowGeometryChange();
  }

  private onPrefetchDownloadActivityChanged(): void {
    this.playbackAndControl.onPrefetchActivityChanged();
  }

  private onAppForegroundChanged(): void {
    if (!this.renderState.published.mounted) return;
    this.chapterSession.syncReadingRecordClock();
    if (this.route.appForeground()) {
      this.brightnessSession.refresh();
      this.viewportAndPrefs.requestReaderWindowChrome();
      this.playbackAndControl.scheduleTtsFollow();
    } else {
      this.pageTurn.cancelAutomaticPageStart();
      this.playbackAndControl.stopReaderTtsAudition();
      this.auxiliarySession.rememberBackgroundCapsuleOrigin();
      this.auxiliarySession.finish();
      this.autoPage.pause('background');
      this.playbackAndControl.pauseTtsForBackground();
      if (this.renderState.continuousActive()) this.pageChromeAndContinuous.onContinuousScrollStopped();
      this.chapterSession.handoffPendingProgress();
      this.brightnessSession.restore();
      this.pageTurn.backgroundBookmark();
    }
    this.viewportAndPrefs.syncForegroundSystemPreferences();
    this.playbackAndControl.observePrefetchActivity();
  }

  private onControlObscuredChanged(): void {
    this.playbackAndControl.onControlObscuredChanged();
  }

  private onControlInputBoundaryChanged(): void {
    this.playbackAndControl.onControlInputBoundaryChanged();
  }

  private onWindowChromeActiveChanged(): void {
    this.chapterSession.syncReadingRecordClock();
    this.viewportAndPrefs.onWindowChromeActiveChanged();
  }

  private onControlBookmarkFailureChanged(): void {
    this.directoryOps.onControlBookmarkFailureChanged();
  }

  private onControlDirectoryDataChanged(): void {
    if (!this.chapterSession.mounted()) return;
    this.directoryOps.onDirectoryDataChanged();
  }

  private syncChapterBookmarkCache(): void {
    if (!this.chapterSession.mounted() || !this.isReaderIdentityCurrent()) return;
    const marks: LocalReadingBookmark[] = [];
    for (const entry of this.directoryEntries) {
      if (entry.bookmarks === undefined) continue;
      for (const bookmark of entry.bookmarks) {
        const scope = bookmark.positionScope;
        if (scope === undefined ? this.sourceId === LOCAL_READING_SOURCE_ID :
          scope.sourceId === this.sourceId && scope.bookId === this.bookId) marks.push(bookmark);
      }
    }
    if (this.directoryEntries.some((entry: LocalReadingTocEntry): boolean => entry.bookmarks !== undefined)) {
      this.chapterSession.updateBookmarksCache(marks);
    }
  }

  private onSessionLaunchReduceMotionChanged(): void {
    this.auxiliarySession.onReduceMotionChanged();
    if (this.reduceMotion) {
      this.playbackAndControl.finishSourceSwitchWash();
      this.pageTurn.retireForReduceMotion();
    }
  }

  private syncSmartGestureMonitor(): void {
    this.viewportAndPrefs.updateSmartGestureMonitor();
  }

  private reconcileSessionLaunchLayout(): void {
    this.auxiliarySession.reconcileLayout();
  }

  private onSharedAppearanceChanged(): void {
    this.viewportAndPrefs.onSharedAppearanceChanged();
  }

  private sourceSwitchCompletionChanged(): void {
    this.playbackAndControl.onSourceSwitchCompletionChanged();
  }

  private sourceSwitchCompletionVisibleChanged(): void {
    this.playbackAndControl.onSourceSwitchCompletionVisibleChanged();
  }

  build() {
    ReaderMountedReadingScene({
      chrome: this.chromeState,
      pageTurn: this.pageTurnState,
      overlayState: this.overlayState,
      session: this.sessionState,
      actors: this.sceneActors,
      view: this.sceneView,
      expandedLayout: this.expandedLayout,
      windowChromeActive: this.windowChromeActive,
      reduceMotion: this.reduceMotion,
      sourceId: this.sourceId,
      bookId: this.bookId,
      sourceName: this.sourceName,
      bookTitle: this.bookTitle,
      sourceSwitchTransactionId: this.sourceSwitchTransactionId,
      sourceSwitchScopeId: this.sourceSwitchScopeId,
      sourceSwitchFailureMessage: this.sourceSwitchFailureMessage,
      sourceSwitchRollbackInFlight: this.sourceSwitchRollbackInFlight,
      sourceSwitchVisible: this.sourceSwitchPresentationVisible,
      controlObscured: this.controlObscured,
      interactionBlocked: this.interactionBlocked,
      totalChapters: this.totalChapters,
      directoryEntries: this.directoryEntries,
      bookmarkLoadMessage: this.bookmarkLoadMessage,
      bookmarkRecovery: this.bookmarkRecovery,
      offlineBookOperationActive: this.offlineBookOperationActive,
      chapterStartBookmarkCreationEnabled: this.chapterStartBookmarkCreationEnabled,
    });
  }
}
