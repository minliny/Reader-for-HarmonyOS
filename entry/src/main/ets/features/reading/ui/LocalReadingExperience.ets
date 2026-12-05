import { settings } from '@kit.BasicServicesKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import type { UIContext } from '@ohos.arkui.UIContext';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { RulesMutationOwner } from '../../../app/services/RulesMutationOwner';
import { errorMessageOf } from '../../../common/ErrorMessage';
import type { ReaderCustomSurfacePaint, ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import type { SourceSwitchCompletionPresentation } from '../../../common/SourceSwitchCompletionPresentation';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import type { RemoteReadingBookSeed, RemoteReadingSession } from '../../../common/reading/ReadingFlowTypes';
import type {
  RemoteReadingPositionContext,
  RemoteReadingPositionScope,
} from '../../../common/reading/RemoteReadingPositionMigration';
import { ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import { readerThemeDefinition } from '../../../ui/foundation/ReaderThemeRegistry';
import { defaultNavigationPreferences, readerCustomSurfacePaint } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { ReaderControlReplaceGateway } from '../application/ReaderControlReplaceGateway';
import { ReaderTextSelectionActivity } from '../application/ReaderKeyboardShortcuts';
import {
  ReaderProgressProducerHost,
  ReadingExitProgressCoordinator,
} from '../application/ReadingProgressCoordinator';
import { ReaderReadingRecordHost } from '../application/ReaderReadingRecordHost';
import type { ReaderQuoteCardAction, ReaderQuoteCardCopy } from '../application/ReaderShareActions';
import { DEFAULT_READER_SMART_GESTURES, type ReaderSmartGestureSettings } from '../application/ReaderSmartGesturePolicy';
import { ReadingAuxiliaryFlowBridge } from '../application/ReadingAuxiliaryFlowBridge';
import { ReadingChapterWindow } from '../application/ReadingChapterWindow';
import { ReadingCommit } from '../application/ReadingCommit';
import { ReadingInteractiveChapterPreparation } from '../application/ReadingInteractiveChapterPreparation';
import type { ReadingPrefetchActivity } from '../application/ReadingPrefetchHost';
import { ReadingRecordGateway } from '../application/ReadingRecordGateway';
import type { RemoteReadingFailureKind } from '../application/RemoteContentAdmission';
import type { ReaderBookmarkAnchorRequest } from '../presentation/ReaderBookmarkAnchorRequest';
import type { ReaderBookIdentity } from '../presentation/ReaderBookmarkProjection';
import { ReaderContentSearchPublication } from '../presentation/ReaderContentSearchPublication';
import { ReaderControlReplacePanel } from '../presentation/ReaderControlReplacePanel';
import type { ReaderControlReplaceState } from '../presentation/ReaderControlReplaceState';
import type {
  ReaderDirectoryChapterStartBookmarkRequest,
  ReaderPageBookmarkToggleRequest,
} from '../presentation/ReaderDirectoryMarkerState';
import {
  EMPTY_READING_DIRECTORY_RECOVERY,
  type ReadingDirectoryRecovery,
} from '../presentation/ReadingDirectoryRecovery';
import type { ReaderExitRequest } from '../presentation/ReadingEntryPresentation';
import { ReaderAuxiliarySessionHost } from './ReaderAuxiliarySessionHost';
import { ReaderBrightnessSession } from './ReaderBrightnessSession';
import { ReaderChapterSessionController } from './ReaderChapterSessionController';
import {
  ReaderControlDirectorySession,
  readerNativeControlIntent,
  type ReaderControlDirectoryLifecycle,
  type ReaderNativeControlActors,
  type ReaderNativeControlFrameInput,
  type ReaderNativeControlFrameRoute,
} from './ReaderControlDirectoryHost';
import { ReaderControlDirectoryOperationsHost } from './ReaderControlDirectoryOperationsHost';
import { ReaderControlGeometryHost } from './ReaderControlLayout';
import {
  readerControlContentLocation,
  type ReaderControlIntentHandler,
  type ReaderControlPage,
  type ReaderControlSessionState,
} from './ReaderControlState';
import { ReaderPageChromeAndContinuousController } from './ReaderPageChromeAndContinuousController';
import { ReaderPageGeometryHost } from './ReaderPageGeometryHost';
import { ReaderPageTurnController } from './ReaderPageTurnController';
import { ReaderPaginationController } from './ReaderPaginationController';
import { ReaderPlaybackAndControlController } from './ReaderPlaybackAndControlController';
import {
  ReaderMountedReadingScene,
  type ReaderMountedReadingSceneActors,
  type ReaderMountedReadingSceneView,
} from './ReaderReadingSurfaceHost';
import { exportReaderQuoteCard, readerSystemShareActions } from './ReaderSharePresentation';
import { ReaderViewportAndPrefsController } from './ReaderViewportAndPrefsController';
import {
  ReadingChromeState,
  ReadingOverlayState,
  ReadingPageTurnState,
  ReadingRenderState,
  ReadingSessionState,
} from './ReadingRenderState';
import type {
  ReadingSessionControllers,
  ReadingSessionContext,
  ReadingSessionRoute,
  ReadingSessionSharedActors,
} from './ReadingSessionContext';

export { ReaderRetainedPresentation } from '../presentation/ReaderPagePresentationModels';
export { readerEntryPresentation } from '../presentation/ReaderRetainedPresentationHost';

const LOCAL_READING_SOURCE_ID = 'local';

@Component
export struct LocalReadingExperience {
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
  private readonly readingRecordGateway: ReadingRecordGateway = new ReadingRecordGateway(this.replaceRuntime);
  private readonly progressProducers: ReaderProgressProducerHost = new ReaderProgressProducerHost();
  private readonly exitProgress: ReadingExitProgressCoordinator = new ReadingExitProgressCoordinator(this.progressProducers);
  private readonly chapterWindow: ReadingChapterWindow = new ReadingChapterWindow();
  private readonly interactiveChapterPreparation: ReadingInteractiveChapterPreparation =
    new ReadingInteractiveChapterPreparation();
  private readonly textSelectionActivity: ReaderTextSelectionActivity = new ReaderTextSelectionActivity();
  private readonly readingRecordHost: ReaderReadingRecordHost = new ReaderReadingRecordHost(
    this.readingRecordGateway,
    (): string => this.bookTitle.trim().length > 0 ? this.bookTitle.trim() : this.bookId,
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
      readerCustomSurfacePaint(this.readerAppScheme === 'night' ? 'dark' : 'light', this.launchNavigationPreferences),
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
    externalInputCurrent: (): boolean => this.inputCurrent === undefined || this.inputCurrent(),
    uiContext: (): UIContext => this.getUIContext(),
    chapterSelectionToken: (): number => this.chapterSelectionToken,
    advanceChapterSelectionToken: (): number => ++this.chapterSelectionToken,
    entryPresentationProvider: () => this.entryPresentationProvider(),
    registerExit: (): (() => void) | undefined =>
      this.onExitRequestHandler((): void => this.chapterSession.requestExit()),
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
      session: () => this.viewportAndPrefs as never,
      runtimeCurrent: (): boolean => this.isReaderIdentityCurrent(),
      sessionActive: (lifecycleToken: number): boolean =>
        this.sessionState.mounted && lifecycleToken === this.chapterSession.lifecycleGeneration(),
      chapter: () => this.pagination.currentChapterMaybe(),
      selectionToken: (): number => this.chapterSelectionToken,
      selectionActive: (lifecycleToken: number, selectionToken: number): boolean =>
        this.sessionState.mounted &&
        lifecycleToken === this.chapterSession.lifecycleGeneration() &&
        selectionToken === this.chapterSelectionToken,
      persistPosition: (): Promise<() => boolean> => this.viewportAndPrefs.persistBeforeContentMutation(),
      reloadContent: (lifecycleToken: number, bookId: string): void =>
        this.viewportAndPrefs.reloadCurrentPageAfterReplacePersist(lifecycleToken, bookId),
    },
  );

  private readonly controlDirectoryLifecycle: ReaderControlDirectoryLifecycle = {
    publish: (session: ReaderControlSessionState): void => {
      this.chromeState.controlSession = session;
    },
    openRevision: (): number => this.chromeState.controlOpenRevision,
    cancelAutomaticStart: (): void => this.pageTurn.cancelAutomaticPageStart(),
    scheduleSpeechFollow: (): void => this.playbackAndControl.scheduleTtsFollow(),
    publishClosing: (closing: boolean): void => this.playbackAndControl.admitSessionControlClosing(closing),
    windowOwnedByControl: (): boolean => this.playbackAndControl.controlVisible(),
    search: (): ReaderContentSearchPublication => this.quickSearchPublication,
    bumpSearchRevision: (): void => {
      this.chromeState.quickSearchRevision += 1;
    },
    replace: (): ReaderControlReplacePanel => this.replacePanel,
    preparePage: (page: ReaderControlPage): void => this.playbackAndControl.prepareControlPage(page),
    resetSearch: (): void => this.playbackAndControl.resetQuickSearch(),
    canResumeReading: (): boolean => this.sessionState.mounted && !this.sessionState.exitRequested,
  } as ReaderControlDirectoryLifecycle;

  private readonly controlDirectory: ReaderControlDirectorySession =
    new ReaderControlDirectorySession(this.chromeState.controlSession, this.controlDirectoryLifecycle);

  private readonly controlGeometry: ReaderControlGeometryHost =
    new ReaderControlGeometryHost({} as never, {} as never, {} as never);

  private readonly directoryOps: ReaderControlDirectoryOperationsHost =
    new ReaderControlDirectoryOperationsHost({} as never, {} as never, {} as never, {} as never, {} as never, this.transientFeedback);

  private readonly controllers: ReadingSessionControllers = {} as ReadingSessionControllers;

  private readonly shared: ReadingSessionSharedActors = {
    transientFeedback: this.transientFeedback,
    auxiliaryFlows: this.auxiliaryFlows,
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

  private readonly sessionContext: ReadingSessionContext = {
    localSourceId: LOCAL_READING_SOURCE_ID,
    bookTurnComponentId: this.bookTurnSurfaceId,
    renderState: this.renderState,
    route: this.route,
    shared: this.shared,
    controllers: this.controllers,
  };

  private readonly pageTurn: ReaderPageTurnController = new ReaderPageTurnController(this.sessionContext);
  private readonly pagination: ReaderPaginationController = new ReaderPaginationController(this.sessionContext);
  private readonly chapterSession: ReaderChapterSessionController = new ReaderChapterSessionController(this.sessionContext);
  private readonly viewportAndPrefs: ReaderViewportAndPrefsController = new ReaderViewportAndPrefsController(this.sessionContext);
  private readonly pageChromeAndContinuous: ReaderPageChromeAndContinuousController =
    new ReaderPageChromeAndContinuousController(this.sessionContext);
  private readonly playbackAndControl: ReaderPlaybackAndControlController =
    new ReaderPlaybackAndControlController(this.sessionContext);
  private readonly auxiliarySession: ReaderAuxiliarySessionHost = new ReaderAuxiliarySessionHost(this.sessionContext);

  private readonly sceneActors: ReaderMountedReadingSceneActors = {
    turn: this.pageTurn,
    pagination: this.pagination,
    chapterSession: this.chapterSession,
    viewport: this.viewportAndPrefs,
    pageChrome: this.pageChromeAndContinuous,
    playback: this.playbackAndControl,
    capsule: this.auxiliarySession,
    controlDirectory: this.controlDirectory,
    controlGeometry: this.controlGeometry,
  };

  private readonly sceneView: ReaderMountedReadingSceneView = {
    bookTurnSurfaceId: this.bookTurnSurfaceId,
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
      readerCustomSurfacePaint(this.readerAppScheme === 'night' ? 'dark' : 'light', this.launchNavigationPreferences),
    bookmarkRecovery: (): ReadingDirectoryRecovery => this.bookmarkRecovery,
    sourceSwitchTransaction: (): string | undefined => this.sourceSwitchTransactionId,
    sourceSwitchScopeId: (): number => this.sourceSwitchScopeId,
    sourceSwitchFailure: (): string => this.sourceSwitchFailureMessage,
    sourceSwitchRollingBack: (): boolean => this.sourceSwitchRollbackInFlight,
    sourceSwitchVisible: (): boolean => this.sourceSwitchCompletionVisible || this.sourceSwitchPresentationVisible,
    inputRevision: (): number => this.pageTurnState.pageTurnInputRevision,
    textSelectionAllowed: (): boolean =>
      this.playbackAndControl.isReaderPageInteractionEnabled() && !this.playbackAndControl.recoveryRequestCurrent(),
    quoteCard: this.quoteCardAction(),
    selectionActivity: (owner: string, active: boolean): void =>
      this.pageChromeAndContinuous.admitTextSelectionActivity(this.textSelectionActivity, owner, active),
    controlFrame: (): ReaderNativeControlFrameInput => this.controlFrameInput(),
    controlIntent: (): ReaderControlIntentHandler => this.controlPanelIntent(),
    onSwitchSource: (focusId?: string): void => this.onSwitchSource(focusId),
    onDismissSourceSwitchFailure: (scope: number): void => this.onDismissSourceSwitchFailure(scope),
    onRetryFailedSourceSwitch: (scope: number): void => this.onRetryFailedSourceSwitch(scope),
    onViewportResize: (width: number, height: number): void => this.viewportAndPrefs.updateViewportSize(width, height),
    onKeyEvent: (event: KeyEvent): boolean => this.pageChromeAndContinuous.handleKeyEvent(event),
  };

  private quoteCardAction(): ReaderQuoteCardAction {
    return (copy: ReaderQuoteCardCopy): void => {
      void exportReaderQuoteCard(this.getUIContext(), readerSystemShareActions(), copy).catch((error: Error): void => {
        hilog.warn(0x5244, 'Reader', 'Quote card export warning: %{public}s', errorMessageOf(error));
      });
    };
  }

  private controlFrameInput(): ReaderNativeControlFrameInput {
    const _session = this.chromeState.controlSession;
    const _launch = this.overlayState.sessionLaunch;
    void _session;
    void _launch;
    return {
      route: (): ReaderNativeControlFrameRoute => ({
        sourceId: this.sourceId,
        bookId: this.bookId,
        bookTitle: this.bookTitle,
        bookAuthor: this.bookAuthor,
        bookCoverUrl: this.bookCoverUrl,
        sourceName: this.sourceName,
        totalChapters: this.totalChapters,
        inBookshelf: this.inBookshelf,
        bookmarkIdentity: this.bookmarkIdentity,
        bookmarkLoadMessage: this.bookmarkLoadMessage,
        directoryEntries: this.directoryEntries,
        offlineBookOperationActive: this.offlineBookOperationActive,
        lifecycleToken: this.chapterSession.lifecycleGeneration(),
        selectionToken: this.chapterSelectionToken,
      } as ReaderNativeControlFrameRoute),
      chrome: (): ReadingChromeState => this.chromeState,
      overlay: (): ReadingOverlayState => this.overlayState,
      projection: (): ReadingPageTurnState => this.pageTurnState,
      session: (): ReadingSessionState => this.sessionState,
      geometry: this.controlGeometry,
      directory: this.directoryOps,
      auxiliary: this.auxiliarySession,
      brightness: this.brightnessSession,
      selectionPossible: (): boolean => this.playbackAndControl.readerInputIsCurrent(),
      systemFontScale: (): number => this.viewportAndPrefs.layoutSnapshot().systemFontScale,
      appScheme: (): string => this.readerAppScheme,
      windowMetricsRevision: (): number => this.readerWindowMetricsRevision,
      readableTocCount: (): number => this.chromeState.tocEntries.length,
      currentReadablePosition: (): number => this.pageChromeAndContinuous.controlProgress(),
      currentChapter: (): number => this.chapterSession.activeChapterIndex(),
      chapterSelectionPending: (): boolean => this.pageTurnState.pageTurnSettlementActive,
      controlInputEnabled: (): boolean => this.playbackAndControl.isControlInputEnabled(),
      controlObscured: (): boolean => this.controlObscured,
      chapterStartBookmarkEnabled: (): boolean => this.chapterStartBookmarkCreationEnabled,
    } as unknown as ReaderNativeControlFrameInput;
  }

  private controlPanelIntent(): ReaderControlIntentHandler {
    const actors: ReaderNativeControlActors = {
      session: this.controlDirectory,
      auxiliary: this.auxiliarySession,
      geometry: this.controlGeometry,
      directory: this.directoryOps,
    } as unknown as ReaderNativeControlActors;
    return readerNativeControlIntent(actors, {
      bookmarkEnabled: (): boolean => this.pageTurn.bookmarkControlEnabled(this.pageTurnState.bookmarkPresentationRevision),
    } as never);
  }

  aboutToAppear(): void {
    this.controllers.pageTurn = this.pageTurn;
    this.controllers.pagination = this.pagination;
    this.controllers.chapterSession = this.chapterSession;
    this.controllers.viewportAndPrefs = this.viewportAndPrefs;
    this.controllers.pageChromeAndContinuous = this.pageChromeAndContinuous;
    this.controllers.playbackAndControl = this.playbackAndControl;
    this.controllers.auxiliarySession = this.auxiliarySession;
    this.chapterSession.mountSession();
  }

  aboutToDisappear(): void {
    this.chapterSession.unmountSession();
  }

  private onReaderIdentityChanged(): void {
    this.chapterSession.onIdentityChanged();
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

  private onExpandedLayoutChanged(): void {
    this.viewportAndPrefs.onExpandedLayoutChanged();
  }

  private onWindowMetricsRevisionChanged(): void {
    this.viewportAndPrefs.onWindowMetricsChanged();
  }

  private onPrefetchDownloadActivityChanged(): void {
    this.playbackAndControl.onPrefetchActivityChanged();
  }

  private onAppForegroundChanged(): void {
    this.viewportAndPrefs.onAppForegroundChanged();
  }

  private onControlObscuredChanged(): void {
    this.playbackAndControl.onControlObscuredChanged();
  }

  private onControlInputBoundaryChanged(): void {
    this.playbackAndControl.onControlInputBoundaryChanged();
  }

  private onWindowChromeActiveChanged(): void {
    this.viewportAndPrefs.onWindowChromeActiveChanged();
  }

  private onControlBookmarkFailureChanged(): void {
    this.directoryOps.onControlBookmarkFailureChanged();
  }

  private onControlDirectoryDataChanged(): void {
    this.chapterSession.onCatalogChanged();
  }

  private onSessionLaunchReduceMotionChanged(): void {
    this.auxiliarySession.onReduceMotionChanged();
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
      overlay: this.overlayState,
      session: this.sessionState,
      actors: this.sceneActors,
      view: this.sceneView,
      renderRevision: this.pageTurnState.pageTurnRenderRevision,
      offsetX: this.pageTurnState.pageTurnOffsetX,
      bookTurnOpacity: this.pageTurnState.bookTurnSurfaceOpacity,
      currentSlot: this.pageTurnState.pageTurnCurrentSlot,
      continuousRevision: this.pageTurnState.continuousRenderRevision,
      bookmarkOffsetY: this.pageTurnState.bookmarkPageOffsetY,
      clockText: this.chromeState.pageChromeClockText,
      batteryPercent: this.chromeState.pageChromeBatteryPercent,
    });
  }
}
