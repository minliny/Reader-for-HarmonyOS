import type {
  ReadingInteractiveChapterPreparation,
} from '../application/ReadingInteractiveChapterPreparation';
import type { ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import type { MeasurementParagraph } from './ReaderReadingMeasurementNative';
import type { PhysicalReadingPage } from '../presentation/ReadingPhysicalPageModels';
import {
  ReaderAuxiliarySessionHost, type ReaderAuxiliaryCapsuleActivity, type ReaderAuxiliaryCapsuleChrome,
  type ReaderAuxiliaryCapsuleChromeAnchor, type ReaderAuxiliaryCapsuleControl,
  type ReaderAuxiliaryCapsuleControlRevisions, type ReaderAuxiliaryCapsuleFreeze,
  type ReaderAuxiliaryCapsuleLayout, type ReaderAuxiliaryCapsuleLayoutIdentity,
  type ReaderAuxiliaryCapsulePresentation, type ReaderAuxiliaryCapsuleRoute,
  type ReaderAuxiliarySessionControlSurface, type ReaderAuxiliarySessionEnvironment,
  type ReaderAuxiliarySessionView,
} from './ReaderAuxiliarySessionHost';
import type {
  ReaderBookmarkInteractionHost, ReaderBookmarkChrome, ReaderBookmarkGestureFinish,
  ReaderBookmarkInteractionPorts, ReaderBookmarkPointer, ReaderBookmarkProjectionUpdate, ReaderBookmarkScope,
  ReaderBookmarkViewport,
} from './ReaderBookmarkInteractionHost';
import type {
  ReaderControlDirectorySession, ReaderNativeControlFrameInput,
} from './ReaderControlDirectoryHost';
import {
  ReaderControlDirectoryOperationsHost, type ReaderControlDirectoryActionsPort,
  type ReaderControlDirectoryBookmarkPort, type ReaderControlDirectoryDataPort,
  type ReaderControlDirectoryDisplayPort, type ReaderControlDirectoryScopePort,
} from './ReaderControlDirectoryOperationsHost';
import type {
  ReaderControlGeometryHost, ReaderControlPlaybackSourceMinimum, ReaderControlGeometryEffects,
  ReaderControlGeometryPublication, ReaderControlGeometryScene,
} from './ReaderControlGeometryHost';
import type { ReaderPageTurnInputHost } from './ReaderPageTurnInputHost';
import type { ReaderPageTurnPreparationHost } from './ReaderPageTurnRuntimeHost';
import type {
  ReaderPageTurnSettlementHost, ReaderPageTurnDeferredEffects,
} from './ReaderPageTurnSettlementHost';
import {
  ReaderReadingChapterAcquisitionHost, type ReaderAcquiredChapter, type ReaderChapterAcquisitionEntry,
  type ReaderChapterAcquisitionPages, type ReaderChapterAcquisitionPresentation,
  type ReaderChapterAcquisitionRecovery, type ReaderChapterAcquisitionScope,
  type ReaderChapterAcquisitionSession, type ReaderChapterMaterializedSample,
  type ReaderChapterRangeAcquisition, type ReaderChapterSelectionRetirement,
} from './ReaderReadingChapterAcquisitionHost';
import type {
  ReaderReadingContentLifetime, ReaderReadingContentMutationHost, ReaderReadingContentPosition,
  ReaderReadingContentProjection, ReaderReadingContentScope, ReaderReadingConversionView,
} from './ReaderReadingContentMutationHost';
import {
  ReaderReadingImageResidencyHost, type ReaderReadingImageScope,
} from './ReaderReadingImageResidencyHost';
import {
  ReaderReadingMeasurementAdmissionHost, type ReaderMeasuredFirstPage, type ReaderMeasuredPageAdmissionFlow,
  type ReaderMeasuredPageAdmissionView,
} from './ReaderReadingMeasurementAdmissionHost';
import {
  admitReaderRestoredAnchor, type ReaderMountedEntryScene, type ReaderReadingNativeMountActors,
  type ReaderReadingNativeMountView,
} from './ReaderReadingMountHost';
import {
  ReaderReadingPageChromeHost, type ReaderContinuousChromeCatalogWitness, type ReaderRetainedChapterFrame,
} from './ReaderReadingPageChromeHost';
import {
  ReaderReadingPreferencesHost, type ReaderReadingPreferenceScope, type ReaderReadingPreferencesLifetime,
  type ReaderReadingPreferencesPage, type ReaderReadingPreferencesView, type ReaderReadingPreferencesWindow,
} from './ReaderReadingPreferencesHost';
import {
  ReaderReadingProgressHost, type ReaderReadingBackControls, type ReaderReadingExitEffects,
  type ReaderReadingProgressOwners, type ReaderReadingProgressView,
} from './ReaderReadingProgressHost';
import {
  type ReaderReadingRecoveryHost, readerNativeReadingRecovery, type ReaderReadingRecoveryScope,
} from './ReaderReadingRecoveryHost';
import {
  ReaderReadingSpeechHost, type ReaderReadingSpeechAdvanceSelection, type ReaderReadingSpeechChapter,
  type ReaderReadingSpeechControls, type ReaderReadingSpeechPresentation, type ReaderReadingSpeechProgress,
  type ReaderReadingSpeechSession, type ReaderReadingSpeechView,
} from './ReaderReadingSpeechHost';
import {
  type ReaderContinuousSurfaceEffects, type ReaderContinuousSurfaceView, ReadingOverlayRenderSnapshot,
  type ReadingOverlayRenderUpdate, ReaderReadingInputDevices, type ReaderMountedReadingSceneActors,
  type ReaderMountedReadingSceneView,
} from './ReaderReadingSurfaceHost';
import type { ReaderReadingViewportHost } from './ReaderReadingViewportHost';
import type { ReadingSourceSwitchOverlayHost } from './ReadingSourceSwitchOverlayHost';
import type {
  ReaderChapterSelectionScope, ReaderDeferredChapterSelection,
} from '../presentation/ReaderChapterSelectionOwner';
import { ReaderContentSearchPublication } from '../presentation/ReaderContentSearchPublication';
import { ReaderControlReplacePanel } from '../presentation/ReaderControlReplacePanel';
import { ReaderPageChromeSnapshot } from '../presentation/ReaderPageChromeModel';
import type {
  ReaderControlSelectionDisplay, ReaderMaterializedChapterContext, PreparedReaderPageTurn,
  ReaderRetainedPresentation,
} from '../presentation/ReaderPagePresentationModels';
import type { ReadingDirectoryRecovery } from '../presentation/ReadingDirectoryRecovery';
import type { ReaderAutoPageState, ReaderAutoPageStatus } from './ReaderAutoPageState';
import type {
  ReaderControlCapsuleSpeechFacts, ReaderControlCapsuleVerification,
} from './ReaderControlVerificationMotion';
import type { ReaderControlHostTiming, ReaderControlPage } from './ReaderControlHostSession';
import type {
  ReaderControlLaunchSource, ReaderControlIntentHandler,
} from './ReaderControlPanelNativeContract';
import type {
  ReaderControlSessionState, ReaderControlLocation, ReaderControlTemporaryInputKind,
} from './ReaderControlSessionState';
import { ReaderControlVerificationSession } from './ReaderControlVerificationSession';
import type { ReaderControlLayoutSnapshot, ReaderReadingLayoutSnapshot } from './ReaderLayoutGeometry';
import {
  ReaderMeasuredPagePublication, type ReaderFirstPageSurfacePublication, type ReaderMeasureEffects,
  type ReaderMeasureImages, type ReaderMeasureView, type ReaderReversePagePorts,
} from './ReaderMeasuredPagePublication';
import type { ReaderPageTurnDirection, ReaderPageGestureDecision } from './ReaderPageGestureState';
import { ReaderPageTurnRenderPage } from './ReaderPageTurnStage';
import type { ReaderSessionCapsuleType } from './ReaderSessionCapsuleModel';
import type { ReaderSessionLaunchTransaction } from './ReaderSessionLaunchController';
import type { ReadingSurfacePageFragment } from './ReadingSurface';
import { settings } from '@kit.BasicServicesKit';
import type { ReadingPhase } from '../application/ReadingExperienceRenderSnapshots';
import { CoreReadingAnchor, type CoreReadingLayout } from '../application/ReadingMeasurementFacts';
import { ReadingCommit } from '../application/ReadingCommit';
import type { ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import { ReaderReadingRecordHost } from '../application/ReaderReadingRecordHost';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import type {
  ReaderProgressProducerHost, ReaderProgressProducerIntent,
} from '../application/ReaderProgressProducerHost';
import type {
  ReadingExitProgressCoordinator, ReadingProgressIdentity,
} from '../application/ReadingExitProgressCoordinator';
import type {
  ReadingCapsuleMeasurement, ReadingAuxiliaryFlowBridge,
} from '../application/ReadingAuxiliaryFlowBridge';
import type { ReadingEntryNavigation } from '../application/ReadingEntrySnapshot';
import type {
  RemoteReadingPositionContext, RemoteReadingPositionScope,
} from '../../../common/reading/RemoteReadingPositionMigration';
import type {
  LocalReadingDownloadState, LocalReadingAnchor, LocalReadingContentMetrics, LocalReadingLayout,
  LocalReadingProgress, LocalReadingProgressState, LocalReadingTocEntry,
} from '../../../common/reading/LocalReadingFlowTypes';
import type { ReadingSessionCommittedProgress } from '../application/ReadingSessionContracts';
import { ReadingRecordGateway } from '../application/ReadingRecordGateway';
import { ReadingSessionFlowGateway } from '../application/ReadingSessionFlowGateway';
import type { ReadingEntrySnapshot } from '../application/ReadingEntryPreparation';
import type {
  ReaderNavigationMode, ReaderSettingsSnapshot,
} from '../../../common/reading/ReaderSettingsState';
import type {
  ReaderAppearanceSnapshot, ReaderAppearanceFontSlot, ReaderAppearanceTheme,
} from '../application/ReaderAppearanceState';
import type { ReaderChineseConversionMode } from '../../../common/reading/ReaderChineseConversionTypes';
import { ReadingSurfaceLayoutMap } from '../application/ReadingSurfaceLayoutMap';
import type { ReadingPaginationKey } from '../application/ReadingPaginationIndex';
import {
  ReadingChapterWindow, type ReadingSessionChapter, type ReadingSessionImage,
} from '../application/ReadingChapterWindow';
import {
  readingParagraphBoundaryMode, type ReadingParagraphBoundaryMode,
} from '../application/ReadingParagraphProjection';
import type {
  ReaderControlPlaybackPresentation, ReaderTtsPauseWitness, ReaderTtsPlaybackScope, ReaderTtsStartPage,
} from '../application/ReaderTtsPlaybackOwner';
import type { ReaderTtsCapsuleTiming } from '../../../common/ReaderStartupTrace';
import type { ReaderTtsState } from '../application/ReaderTtsState';
import type {
  ReaderControlSelectionStoredProgress, ReaderControlSelectionTicket,
} from '../application/ReaderControlSelectionTransaction';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import type { ReaderReadingNavigationPorts } from './ReaderReadingHostContracts';
import type { ReaderPageGeometryHost } from './ReaderPageGeometryHost';
import {
  ReaderReadingChapterPresentationHost, type ReaderReadingChapterPresentationScope,
} from './ReaderReadingChapterPresentationHost';
import type {
  ReaderReadingControlInteractionActors, ReaderReadingControlInteractionEffects,
  ReaderReadingControlInteractionScene, ReaderReadingControlInteractionView,
} from './ReaderReadingControlInteractionHost';
import { ReaderReadingPlaybackFlowHost } from './ReaderReadingPlaybackFlowHost';
import type { ReaderBookmarkAnchorRequest } from '../presentation/ReaderBookmarkAnchorRequest';
import type { ReaderPageBookmarkToggleRequest } from '../presentation/ReaderDirectoryMarkerState';
import type { ReaderAutoPageCoordinator } from './ReaderAutoPageCoordinator';
import type { ReaderBrightnessSession } from './ReaderBrightnessSession';
import type { ReaderControlPresentationReceipt } from './ReaderControlMinimumMeasurement';
import type { ReaderDeferredControlMinimum } from './ReaderControlMinimumState';
import type {
  ReaderControlFontOrderFacts, ReaderControlNavigation, ReaderControlNavigationIntent,
  ReaderControlNavigationScope,
} from './ReaderControlPresentationCoordinator';
import type {
  ReaderTtsFollowLease, ReaderTtsFollowScope, ReaderTtsFollowTarget,
} from './ReaderTtsPageFollow';
import type { ReaderCustomSurfacePaint } from '../../../common/HarmonyCapabilityPolicy';
import type { ReaderTextSelectionActivity } from '../application/ReaderKeyboardShortcuts';
import type { ReaderQuoteCardAction } from '../application/ReaderShareActions';
import type { ReaderSmartGestureSettings } from '../application/ReaderSmartGesturePolicy';
import type { ReadingWindowLayoutInput } from '../application/ReadingMeasurementCoordinator';
import type { ReadingPrefetchActivity } from '../application/ReadingPrefetchHost';
import type { RemoteReadingFailureKind } from '../application/RemoteContentAdmission';

export interface ReaderReadingSessionInput extends ReaderReadingNavigationPorts, ReadingExperienceSceneInputs {
  bookKind: () => string | undefined;
  bookTitle: () => string;
  bookAuthor: () => string;
  bookCoverUrl?: () => string;
  localSourceId: string;
  appForeground: () => boolean;
  windowChromeActive: () => boolean;
  windowChromeOverlayActive: () => boolean;
  interactionBlocked: () => boolean;
  controlObscured: () => boolean;
  reduceMotion: () => boolean;
  readerAppScheme: () => string;
  sharedAppearanceRevision: () => number;
  sourceSwitchTransactionId: () => string | undefined;
  sourceSwitchFailureMessage: () => string;
  bookmarkLoadMessage: () => string;
  bookmarkRecovery: () => ReadingDirectoryRecovery;
  parentDirectoryEntries: () => LocalReadingTocEntry[];
  overlayState: () => ReadingOverlayRenderSnapshot;
  publishOverlayState: (update: ReadingOverlayRenderUpdate) => void;
  readerPreferenceModule: () => string;
  controlsPresentedForWindow: () => boolean;
  isReaderIdentityCurrent: () => boolean;
  traceInitialReadingPhase: (phase: string, lifecycle: number) => void;
  sessionLaunchSpeechFacts: (launch: ReaderSessionLaunchTransaction) => ReaderControlCapsuleSpeechFacts | undefined;
  admitTocEntries: (entries: LocalReadingTocEntry[]) => void;
  onDirectoryProjectionChanged: (entries: LocalReadingTocEntry[]) => void;
  onChapterCommitted: (chapter: number, title: string) => void;
  onLoadControlBookmarks: (sourceId: string, bookId: string, current: () => boolean) => Promise<void>;
  onDownloadBook: () => void;
  onDownloadChapter: (chapter: number) => void;
  onReadingCommitted: (commit: ReadingCommit) => void;
  onExit: () => void;
  lastVisibleScalar: (content: string, map: ReadingSurfaceLayoutMap) => number;
  measurementTextWidth: () => number;
  scaledReadingImageHeight: (image: ReadingSessionImage, capacity: number) => number;
  currentChapterIndex: () => number;
  hasPartialEntryWindow: () => boolean;
  captureControlPlaybackPresentation: () => ReaderControlPlaybackPresentation;
  beginTtsStartCapsule: () => boolean;
  isControlPlaybackPresentationCurrent: (presentation: ReaderControlPlaybackPresentation, module: string) => boolean;
  captureTtsPauseWitness: () => ReaderTtsPauseWitness | undefined;
  showAcknowledgedStaticTtsCapsule: (presentation: ReaderControlPlaybackPresentation) => void;
  ttsStartPage: () => ReaderTtsStartPage | undefined;
  onSessionLaunchTtsState: (state: ReaderTtsState) => void;
  beginReadingRecordClock: (lifecycle: number) => void;
  publishSpeechPresentation: (presentation: ReaderReadingSpeechPresentation) => void;
  pageChrome: () => ReaderReadingPageChromeHost;
  controlDirectory: () => ReaderControlDirectorySession;
  controlGeometry: () => ReaderControlGeometryHost;
  controlVerification: () => ReaderControlVerificationSession;
  capsuleVerification: () => ReaderControlCapsuleVerification;
  replacePanel: () => ReaderControlReplacePanel;
  quickSearchPublication: () => ReaderContentSearchPublication;
  firstPageSurfacePublication: () => ReaderFirstPageSurfacePublication;
  readingViewport: () => ReaderReadingViewportHost;
  imageResidency: () => ReaderReadingImageResidencyHost;
  recovery: () => ReaderReadingRecoveryHost;
  contentMutation: () => ReaderReadingContentMutationHost;
  sourceSwitchOverlay: () => ReadingSourceSwitchOverlayHost;
  readerBookmark: () => ReaderBookmarkInteractionHost;
  readingRecordHost: () => ReaderReadingRecordHost;
  readingRecordGateway: () => ReadingRecordGateway;
  exitProgress: () => ReadingExitProgressCoordinator;
  progressProducers: () => ReaderProgressProducerHost;
  chapterWindow: () => ReadingChapterWindow;
}

export function createAuxiliarySession(
  verification: ReaderControlCapsuleVerification, host: ReaderReadingSessionInput,
): ReaderAuxiliarySessionHost {
  const view: ReaderAuxiliarySessionView = {
    read: (): ReaderSessionLaunchTransaction | undefined => host.overlayState().sessionLaunch,
    publish: (launch: ReaderSessionLaunchTransaction | undefined): void => {
      host.publishOverlayState(launch === undefined ? { sessionLaunch: { value: undefined },
        sessionLaunchControlSource: { value: undefined } } : { sessionLaunch: { value: launch } });
    },
    publishControlSource: (source: ReaderControlLaunchSource): void =>
      host.publishOverlayState({ sessionLaunchControlSource: { value: source } }),
    stageOpacity: (): number => host.overlayState().sessionLaunchStageOpacity,
    setStageOpacity: (opacity: number): void => { host.publishOverlayState({ sessionLaunchStageOpacity: opacity }); },
    beginFooterExit: (launch: ReaderSessionLaunchTransaction): void => {
      host.publishOverlayState({ sessionLaunchFooterExiting: true });
      host.publishOverlayState({ sessionLaunchFooterOffset: launch.sample.footerTranslateX });
      host.publishOverlayState({ sessionLaunchFooterOpacity: launch.sample.footerOpacity });
      host.publishOverlayState({ sessionLaunchFooterExitProgress: 0 });
    },
    finalizeFooterExit: (): void => {
      if (!host.overlayState().sessionLaunchFooterExiting) return;
      host.publishOverlayState({ sessionLaunchFooterOffset: 0 });
      host.publishOverlayState({ sessionLaunchFooterExitProgress: 1 });
      host.publishOverlayState({ sessionLaunchFooterOpacity: 1 });
    },
    clearFooterExit: (): void => {
      host.publishOverlayState({ sessionLaunchFooterExiting: false });
      host.publishOverlayState({ sessionLaunchFooterExitProgress: 0 });
    },
    renderChanged: (): void => {
      host.publishPageTurnProjection({ pageTurnRenderRevision: host.pageTurnProjection().pageTurnRenderRevision + 1 });
    },
  };
  const control: ReaderAuxiliarySessionControlSurface = {
    layoutKey: (): string => host.auxiliarySession().sessionLaunchLayoutKey(),
    hide: (): void => host.controlInteraction().commitSessionLaunchControlHidden(),
    restore: (duration: number): void => host.auxiliarySession().restoreCapsuleControl(duration),
  };
  const environment: ReaderAuxiliarySessionEnvironment = {
    ready: (): boolean => host.sessionStatus().mounted && host.appForeground() && !host.sessionStatus().exitRequested,
    mounted: (): boolean => host.sessionStatus().mounted,
    exiting: (): boolean => host.sessionStatus().exitRequested,
    uiContext: host.uiContext,
    viewportRevision: host.readerWindowMetricsRevision,
    reducedMotion: host.reduceMotion,
    observing: (): boolean => host.controlVerification().observing(),
    drainPageTurn: (): void => host.turnRuntime().preparation.drain(),
    updateWindow: (): void => host.preferences().applyWindowPolicyForChromeOwner(),
    speechFacts: host.sessionLaunchSpeechFacts,
    automaticStatus: (): ReaderAutoPageStatus => host.playback().automaticState().status,
    retireBusinessStart: (type: ReaderSessionCapsuleType): void => {
      if (type === 'tts') host.speech().cancelPending();
      else host.playback().auto.cancelStart();
    },
  };
  const presentation: ReaderAuxiliaryCapsulePresentation = {
    phase: (): ReadingPhase => host.sessionStatus().phase,
    hasPaintedBody: (): boolean => host.measuredPage().page !== undefined && host.pageTurnProjection().visibleFragments.length > 0,
    obscured: host.controlObscured,
    blocked: host.interactionBlocked,
    active: (): boolean => host.mountHost().isSessionActive(host.mountHost().lifecycleToken),
    freeze: (): ReaderAuxiliaryCapsuleFreeze => {
      const frozen = host.pageTurnProjection().pageTurnSessionCapsuleFrozen;
      return { frozen, snapshot: frozen ? host.turnRuntime().input.capsule : undefined };
    },
    pageChromeFrozen: (): boolean => host.pageChrome().frozen(),
    measurement: (): ReadingCapsuleMeasurement | undefined => host.chromeState().sessionCapsuleMeasurement,
    publishMeasurement: (receipt: ReadingCapsuleMeasurement): void =>
      host.publishChromeState({ sessionCapsuleMeasurement: { value: receipt } }),
  };
  const capsuleControl: ReaderAuxiliaryCapsuleControl = {
    visible: (): boolean => host.controlInteraction().controlVisible(),
    closingForCapsule: (): boolean => host.chromeState().sessionControlClosing,
    shellExitArmed: (): boolean => host.controlInteraction().controlShellExitArmed(),
    currentPage: (): ReaderControlPage => host.controlInteraction().controlPage(),
    layout: (revision: number): ReaderControlLayoutSnapshot => host.controlGeometry().layout(revision),
    revisions: (): ReaderAuxiliaryCapsuleControlRevisions => ({
      open: host.chromeState().controlOpenRevision, moduleVisit: host.controlDirectory().visitRevision(),
    }),
    playbackMinimum: (kind: 'tts' | 'autoPage', revision: number): ReaderControlPlaybackSourceMinimum =>
      host.controlGeometry().playbackSourceMinimum(kind, revision),
    visualSession: (): ReaderControlSessionState => host.controlDirectory().visualSession(),
    cancelNavigation: (): void => { host.controlInteraction().cancelControlNavigationIntent(); },
    invalidateBackdrop: (): void => host.controlGeometry().invalidateBackdrop(),
    publishRestoredSession: (session: ReaderControlSessionState): void => {
      host.controlDirectory().request(session);
      host.controlDirectory().copyVisual(session);
    },
  };
  const chrome: ReaderAuxiliaryCapsuleChrome = {
    continuous: (): boolean => host.chromeState().readerSettingsSnapshot.navigationMode === 'continuous',
    continuousProgressText: (): string => host.chromeState().continuousChromeProgressText,
    continuousChrome: (text: string): ReaderPageChromeSnapshot =>
      host.surface().continuousPageChromeSnapshot(host.pageTurnProjection().continuousRenderRevision, text),
    currentTurnPage: (): ReaderPageTurnRenderPage => host.pageChrome().currentPage(),
    presentedAnchor: (): ReaderAuxiliaryCapsuleChromeAnchor => ({
      chapterIndex: host.currentChapterIndex(), pageStart: host.measuredPage().page?.startScalar,
      clockText: host.chromeState().pageChromeClockText, renderRevision: host.pageTurnProjection().pageTurnRenderRevision,
    }),
    presentedPageChrome: (): ReaderPageChromeSnapshot => host.pageChrome().currentBodyChrome(),
  };
  const layout: ReaderAuxiliaryCapsuleLayout = {
    route: (): ReaderAuxiliaryCapsuleRoute => ({
      lifecycle: host.mountHost().lifecycleToken, sourceId: host.sourceId(), bookId: host.bookId(),
    }),
    identity: (): ReaderAuxiliaryCapsuleLayoutIdentity => ({
      width: host.chromeState().viewportWidth, height: host.chromeState().viewportHeight, scheme: host.readerAppScheme(),
      activeTheme: host.chromeState().appearanceSnapshot.activeTheme,
    }),
    paginationSignature: (): string => host.navigation().paginationLayoutSignature(),
    readingLayout: (): ReaderReadingLayoutSnapshot => host.readingViewport().readingLayout(),
    epoch: (): number => host.pageTurnProjection().measurementEpoch,
    paletteRevision: host.sharedAppearanceRevision,
    appearanceGeneration: (): number => host.preferences().appearanceMutationGeneration,
    suspendAdjacent: (): void => host.turnRuntime().preparation.suspend(),
    invalidateTextures: (): void => host.turnRuntime().presentation.texture.invalidate(),
  };
  const activity: ReaderAuxiliaryCapsuleActivity = {
    automatic: (): Readonly<ReaderAutoPageState> => host.playback().automaticState(),
    speech: (): ReaderTtsState => host.sessionStatus().ttsState,
    inputCurrent: (): boolean => host.controlInteraction().readerInputIsCurrent(),
    pageTurnIdle: (): boolean => host.turnRuntime().inputPhase() === 'idle',
    setSpeechDesiredPlaying: (desired: boolean): void => host.speech().setDesiredPlaying(desired),
    toggleAutoPage: (): void => host.playback().toggleAutoPage(),
    pauseAutoPage: (): void => host.playback().pauseAutoPage('manual'),
    toggleSpeech: (): void => host.speech().toggleTts(),
  };
  return new ReaderAuxiliarySessionHost(verification, view, control, environment, { presentation, control: capsuleControl, chrome, layout, activity });
}

export function createReadingPreferences(
  runtime: ReaderRuntimeOwner, feedback: ReaderTransientFeedback, host: ReaderReadingSessionInput,
): ReaderReadingPreferencesHost {
  const lifetime: ReaderReadingPreferencesLifetime = {
    scope: (): ReaderReadingPreferenceScope => ({
      lifecycleToken: host.mountHost().lifecycleToken,
      sourceId: host.sourceId(),
      bookId: host.bookId(),
      chapterSelectionToken: host.chapterSelectionToken(),
    }),
    mounted: (): boolean => host.sessionStatus().mounted,
    mountedToken: (lifecycle: number): boolean => host.mountHost().isMountedToken(lifecycle),
    sessionActive: (lifecycle: number): boolean => host.mountHost().isSessionActive(lifecycle),
    readerIdentityCurrent: host.isReaderIdentityCurrent,
    trace: host.traceInitialReadingPhase,
  };
  const view: ReaderReadingPreferencesView = {
    settings: (): ReaderSettingsSnapshot => host.chromeState().readerSettingsSnapshot,
    appearance: (): ReaderAppearanceSnapshot => host.chromeState().appearanceSnapshot,
    publishSettings: (snapshot: ReaderSettingsSnapshot): void => host.publishChromeState({ readerSettingsSnapshot: snapshot }),
    publishEntryAppearance: (snapshot: ReaderAppearanceSnapshot): void => host.publishChromeState({ appearanceSnapshot: snapshot }),
    admitAppearance: (snapshot: ReaderAppearanceSnapshot): void => host.readingViewport().admitAppearanceSnapshot(snapshot),
    settingsRecovery: (): ReaderRecoveryView => host.overlayState().readerSettingsRecovery,
    publishSettingsRecovery: (recovery: ReaderRecoveryView, busy: boolean): void => {
      host.publishOverlayState({ readerSettingsRecovery: recovery });
      host.publishOverlayState({ readerSettingsRecoveryBusy: busy });
    },
    appearanceRecovery: (): ReaderRecoveryView => host.overlayState().appearanceSaveRecovery,
    publishAppearanceRecovery: (recovery: ReaderRecoveryView): void => host.publishOverlayState({ appearanceSaveRecovery: recovery }),
    publishAppearanceRecoveryBusy: (busy: boolean): void => host.publishOverlayState({ appearanceSaveRecoveryBusy: busy }),
    recoveryInputCurrent: (): boolean => host.recovery().inputCurrent(),
    appearanceRecoveryChanged: (): void => { if (!host.recovery().hasContent()) host.recovery().retire(); },
  };
  const windowPort: ReaderReadingPreferencesWindow = {
    uiContext: host.uiContext,
    foreground: host.appForeground,
    chromeActive: host.windowChromeActive,
    overlayActive: host.windowChromeOverlayActive,
    expanded: host.expandedLayout,
    controlsPresented: host.controlsPresentedForWindow,
    capsuleStageFlying: (): boolean => {
      const launch = host.overlayState().sessionLaunch;
      return launch !== undefined && launch.ownership === 'stage' && !launch.sample.finished;
    },
    controlInputEnabled: (): boolean => host.controlInteraction().isControlInputEnabled(),
    publishControlsPresented: (presented: boolean): void => host.publishChromeState({ windowControlsPresented: presented }),
    publishPolicyPending: (pending: boolean): void => host.publishChromeState({ readerWindowPolicyPending: pending }),
    ttsWindowAwakeRequested: (): boolean => host.speech().ttsWindowAwakeRequested(),
    stopTtsOnScreenOff: (): void => host.speech().stopTtsOnScreenOff(),
    volumePageTurn: (direction: ReaderPageTurnDirection): void => {
      host.playback().manualInteraction();
      host.turnRuntime().input.request(direction);
    },
  };
  const page: ReaderReadingPreferencesPage = {
    expandedLayout: (): boolean => host.readingViewport().readingLayout().widthClass === 'expanded',
    inputCurrent: (): boolean => host.controlInteraction().readerInputIsCurrent(),
    inputIdle: (): boolean => host.turnRuntime().inputPhase() === 'idle',
    deferWindowSettings: (snapshot: ReaderSettingsSnapshot): void => {
      host.turnRuntime().pageTurn.deferWindowSettings(snapshot);
      host.turnRuntime().rollbackForDeferredMutation();
    },
    visibleContinuousScalar: (): number => host.surface().continuousVisibleScalar,
    restoreFromContinuousScalar: (scalar: number): void => { host.measuredPage().desiredChapterOffset = scalar; },
    reflowWindow: (): void => host.readingViewport().reflowAfterWindowGeometryChange(),
    renderChanged: (): void => host.publishPageTurnProjection({ pageTurnRenderRevision: host.pageTurnProjection().pageTurnRenderRevision + 1 }),
    resumePendingAutoPageTurn: (): void => host.playback().auto.resumePendingTurn(),
    sampleAndCommitContinuous: (lifecycle: number): Promise<void> => {
      host.surface().continuousAnchorSampler?.();
      return host.readingProgress().commitContinuousProgress(lifecycle);
    },
    invalidatePageTurnRuntime: (): void => host.turnRuntime().invalidate(true),
    resetBookTurnFailure: (): void => host.publishPageTurnProjection({ bookTurnRuntimeFailed: false }),
    publishNavigationModeChange: (mode: ReaderNavigationMode): void => {
      if (!host.navigation().hasCurrentMaterializedChapter()) return;
      if (mode === 'continuous') {
        host.surface().rebuildContinuousFragments(false, host.measuredPage().page?.startScalar ?? host.measuredPage().desiredChapterOffset);
        host.surface().continuousProgressRevision += 1;
      } else host.measuredPage().beginCanonicalModeMeasurement(host.surface().continuousVisibleScalar);
    },
    preparePageTurnIfReady: (): void => { if (host.sessionStatus().phase === 'ready') host.turnRuntime().preparation.schedule(); },
  };
  return new ReaderReadingPreferencesHost(runtime, feedback, lifetime, view, windowPort, page);
}

export function createMeasuredPage(
  host: ReaderReadingSessionInput,
): ReaderMeasuredPagePublication {
  const view: ReaderMeasureView = {
    lifecycle: (): number => host.mountHost().lifecycleToken,
    sourceId: host.sourceId,
    bookId: host.bookId,
    bookKind: host.bookKind,
    sessionActive: (lifecycle: number): boolean => host.mountHost().isSessionActive(lifecycle),
    selectionActive: (lifecycle: number, selection: number): boolean => host.mountHost().isSelectionActive(lifecycle, selection),
    selectionCurrent: (selection: number): boolean => host.navigation().isSelectionCurrent(selection),
    epoch: (): number => host.pageTurnProjection().measurementEpoch,
    layout: (): ReaderReadingLayoutSnapshot => host.readingViewport().readingLayout(),
    hasMeasuredViewport: (): boolean => host.readingViewport().hasMeasuredViewport(),
    context: host.uiContext,
    appearance: (): ReaderAppearanceSnapshot => host.chromeState().appearanceSnapshot,
    continuous: (): boolean => host.chromeState().readerSettingsSnapshot.navigationMode === 'continuous',
    phase: (): ReadingPhase => host.sessionStatus().phase,
    visibleFragments: (): ReadingSurfacePageFragment[] => host.pageTurnProjection().visibleFragments,
    currentPaginationKey: (): ReadingPaginationKey => host.navigation().currentPaginationKey(),
    layoutSignature: (): string => host.navigation().paginationLayoutSignature(),
    lastVisibleScalar: host.lastVisibleScalar,
    preparationPending: (): boolean => host.turnRuntime().preparation.pending !== undefined,
    noPendingSelection: (): boolean => host.turnRuntime().preparation.pending === undefined && host.directoryOps().selection.ticket === undefined,
  };
  const effects: ReaderMeasureEffects = {
    publishPhase: host.publishPresentationPhase,
    clearVisibleFragments: (): void => host.publishPageTurnProjection({ visibleFragments: [] }),
    hideChapterTitle: (): void => host.publishChromeState({ showChapterTitle: false }),
    invalidateHiddenMeasurementTree: (): void => host.publishPageTurnProjection({ measurementEpoch: host.pageTurnProjection().measurementEpoch + 1 }),
    ensureReadyDeadline: (lifecycle: number, selection: number): void => host.mountHost().hydration.ensureReadyDeadline(lifecycle, selection),
    armCompletionDeadline: (): void => host.mountHost().hydration.armCompletionDeadline(),
    retainNativeParagraphResources: (): void => host.imageResidency().retainNativeParagraphResources(),
    expandParagraphWindow: (request: ReaderChapterRangeAcquisition): void => host.acquisition().expandParagraphWindow(request),
    admitVisibleChapter: (chapter: ReadingSessionChapter): void => host.mountHost().setCurrentReadingChapter(chapter),
    completePreparedPageTurn: (page: PhysicalReadingPage, generation: number, selection: number, lifecycle: number): void =>
      host.turnRuntime().preparation.complete(page, generation, selection, lifecycle),
    completeFirstPage: (page: PhysicalReadingPage, generation: number, selection: number, lifecycle: number): Promise<void> =>
      host.firstPageAdmission().completeFirstPage(page, generation, selection, lifecycle),
    recordFirstLayout: (lifecycle: number): void => host.traceInitialReadingPhase('first-layout-ready', lifecycle),
    fail: (error: Error, lifecycle: number): void => host.recovery().fail(error, lifecycle),
  };
  const images: ReaderMeasureImages = {
    forParagraph: (paragraph: MeasurementParagraph): ReadingSessionImage | undefined => host.imageResidency().readingImageForParagraph(paragraph),
    scaledHeight: host.scaledReadingImageHeight,
    resolvePending: (image: ReadingSessionImage, generation: number, selection: number, lifecycle: number): void =>
      host.imageResidency().resolvePendingReadingImage(image, generation, selection, lifecycle),
    indexChapter: (chapter: ReadingSessionChapter): void => host.imageResidency().indexChapter(chapter),
  };
  const reverse: ReaderReversePagePorts = {
    window: host.chapterWindow(),
    preparation: (): ReaderPageTurnPreparationHost => host.turnRuntime().preparation,
    settlement: (): ReaderPageTurnSettlementHost => host.turnRuntime().settlement,
    input: (): ReaderPageTurnInputHost => host.turnRuntime().input,
    acquisition: host.acquisition,
    chapterPresentation: host.chapterPresentation,
    firstPage: host.firstPageAdmission,
    mounted: (): boolean => host.sessionStatus().mounted,
    selection: host.chapterSelectionToken,
    nextSelection: host.advanceChapterSelectionToken,
    knownChapter: (chapter: number): boolean => host.navigation().isKnownControlChapter(chapter),
    adjacentChapter: (chapter: number, step: number): number | undefined => host.navigation().adjacentChapterIndex(chapter, step),
    canTurn: (): boolean => host.turnRuntime().canTurnPage(),
    inputIdle: (): boolean => host.turnRuntime().inputPhase() === 'idle',
    stablePage: (page: PhysicalReadingPage, chapter: ReadingSessionChapter, selection: number, lifecycle: number): boolean =>
      host.navigation().isStableVisiblePageOwner(page, chapter, selection, lifecycle),
    retainWindow: (): void => host.navigation().retainCurrentChapterWindow(),
    admitNeighbourVersion: (chapter: number, version: string): void => host.navigation().admitChapterContentVersion(chapter, version),
    publishTurnRevision: (): void =>
      host.publishPageTurnProjection({ pageTurnRenderRevision: host.pageTurnProjection().pageTurnRenderRevision + 1 }),
    resolvePageImages: (chapter: ReadingSessionChapter, fragments: ReadingSurfacePageFragment[]): void =>
      host.imageResidency().resolvePageImagePixels(chapter, fragments),
    releaseImages: (): void => host.imageResidency().releaseUnretainedReadingImages(),
    resumeAutomatic: (): void => host.playback().auto.resumePendingTurn(),
    resumeSpeech: (): void => host.playback().resumeTtsFollow(),
    scheduleTexture: (): void => host.turnRuntime().presentation.texture.schedule(),
    clearRestoredProgress: (): void => { host.mountHost().recordRestoration(undefined); },
  };
  return new ReaderMeasuredPagePublication(view, effects, images, reverse);
}

export function createChapterAcquisition(
  feedback: ReaderTransientFeedback, preparation: ReadingInteractiveChapterPreparation, host: ReaderReadingSessionInput,
): ReaderReadingChapterAcquisitionHost {
  const scope = (): ReaderChapterAcquisitionScope => ({
    sourceId: host.sourceId(),
    bookId: host.bookId(),
    lifecycleToken: host.mountHost().lifecycleToken,
    selectionToken: host.chapterSelectionToken(),
  });
  const session: ReaderChapterAcquisitionSession = {
    scope,
    gateway: (): ReadingSessionFlowGateway => host.mountHost().activeGateway(),
    hasGateway: (): boolean => host.mountHost().gateway !== undefined,
    window: host.chapterWindow,
    boundaryMode: (): ReadingParagraphBoundaryMode => readingParagraphBoundaryMode(host.sourceId(), host.bookKind()),
    selectionActive: (lifecycle: number, selection: number): boolean => host.mountHost().isSelectionActive(lifecycle, selection),
    active: (lifecycle: number): boolean => host.mountHost().isSessionActive(lifecycle),
    mountedToken: (lifecycle: number): boolean => host.mountHost().isMountedToken(lifecycle),
  };
  const entry: ReaderChapterAcquisitionEntry = {
    toc: (): LocalReadingTocEntry[] => host.chromeState().tocEntries,
    requireKnownChapter: (index: number): void => { host.mountHost().requireKnownChapter(index); },
    catalogPending: (): boolean => host.mountHost().entryCatalogPending,
    downloadState: (index: number, proof: ReaderDirectoryTargetProof | undefined): LocalReadingDownloadState | undefined =>
      host.mountHost().knownChapterDownloadState(index, proof),
    prepared: (): ReadingEntrySnapshot | undefined => host.mountHost().preparedEntry,
    discardPrepared: (): void => host.mountHost().discardPreparedEntry(),
    restartPrepared: (lifecycle: number, selection: number, layout: Promise<void[]>): Promise<void> =>
      host.mountHost().restartPreparedReadingEntry(lifecycle, selection, layout),
    restoredProgress: (): LocalReadingProgressState | undefined => host.mountHost().restoredProgress(),
    updateRestoredProgress: (progress: LocalReadingProgressState): void => { host.mountHost().recordRestoration(progress); },
    markRetainedBodyReady: (lifecycle: number, selection: number): void => host.chapterPresentation().markRetainedChapterBodyReady(lifecycle, selection),
    traceChapterReady: (lifecycle: number): void => host.traceInitialReadingPhase('chapter-ready', lifecycle),
  };
  const presentation: ReaderChapterAcquisitionPresentation = {
    admitVersion: (index: number, version: string): void => host.navigation().admitChapterContentVersion(index, version),
    setCurrentWindowChapter: (chapter: ReadingSessionChapter): void => host.mountHost().setCurrentReadingChapter(chapter),
    retainWindow: (): void => host.navigation().retainCurrentChapterWindow(),
    present: (admission: ReaderAcquiredChapter): void => {
      host.measuredPage().chapter = admission.chapter;
      host.imageResidency().indexChapter(admission.chapter);
      host.measuredPage().materializedChapterSelectionToken = admission.selectionToken;
      admitReaderRestoredAnchor(host.measuredPage(), host.exitProgress(), admission.chapter, admission.projection.map,
        admission.isInitial ? host.mountHost().restoredProgress() : undefined, admission.requestedOffset, admission.requestedProgress);
      host.measuredPage().nativeMeasurement.chapterRanges = admission.projection.ranges;
      if (host.readingViewport().hasMeasuredViewport()) host.measuredPage().beginMeasurement(admission.lifecycleToken);
    },
    materializedSample: (): ReaderChapterMaterializedSample | undefined => {
      const chapter = host.measuredPage().chapter;
      const map = host.measuredPage().chapterLayoutMap;
      return chapter === undefined || map === undefined ? undefined : { chapter, map };
    },
    publishMetrics: (metrics: LocalReadingContentMetrics | undefined): void =>
      host.publishSessionStatus({ contentMetrics: { value: metrics } }),
  };
  const pages: ReaderChapterAcquisitionPages = {
    visiblePage: (): PhysicalReadingPage | undefined => host.measuredPage().page,
    chapter: (): ReadingSessionChapter | undefined => host.measuredPage().chapter,
    hasFacingChapter: (): boolean => host.readingViewport().readingLayout().facingChapterWidth > 0,
    stableVisibleOwner: (page: PhysicalReadingPage, chapter: ReadingSessionChapter, selection: number, lifecycle: number): boolean =>
      host.navigation().isStableVisiblePageOwner(page, chapter, selection, lifecycle),
    isReadableTarget: (index: number): boolean => host.navigation().isKnownControlChapter(index),
    turnGeneration: (): number => host.turnRuntime().preparation.generation,
    stillWantsNeighbour: (direction: ReaderPageTurnDirection): boolean =>
      host.turnRuntime().pageTurn.direction() === direction || host.turnRuntime().input.pointerId >= 0,
    reviseFacingSpread: (): void => {
      if (host.turnRuntime().inputPhase() === 'idle') {
        host.publishPageTurnProjection({ pageTurnRenderRevision: host.pageTurnProjection().pageTurnRenderRevision + 1 });
      }
    },
    prepareAdjacent: (direction: ReaderPageTurnDirection): void => {
      host.turnRuntime().preparation.enqueue(direction);
      host.turnRuntime().preparation.drain();
    },
  };
  const recovery: ReaderChapterAcquisitionRecovery = {
    fail: (error: Error, lifecycle: number): void => host.recovery().fail(error, lifecycle),
    showRecovery: (message: string, label: string, refresh: () => void): void => host.recovery().show(message, label, refresh),
    beginCacheRefresh: (index: number, lifecycle: number, context: RemoteReadingPositionContext | undefined): number => {
      const selection = host.advanceChapterSelectionToken();
      host.chapterPresentation().beginRetainedChapterPresentation(index, lifecycle, selection, true, context);
      host.acquisition().resetForChapterSelection();
      host.publishOverlayState({ failureCode: '' });
      host.mountHost().hydration.armReadyDeadline(lifecycle, selection);
      return selection;
    },
    reloadBookmarks: (chapter: ReadingSessionChapter, lifecycle: number, selection: number): void =>
      host.directoryOps().refreshBookmarks(chapter, lifecycle, selection),
    uiContext: host.uiContext,
    feedbackForeground: (): boolean => host.appForeground() && host.windowChromeActive(),
  };
  const retirement: ReaderChapterSelectionRetirement = {
    retireOpeningRun: (): void => {
      host.publishSessionStatus({ loadingChapterIndex: { value: undefined } });
      host.measuredPage().measurementRun.resetSelection();
    },
    retireRecovery: (): void => host.recovery().show(''),
    invalidatePageTurn: (rapid: boolean, tts: boolean): void => {
      host.firstPageAdmission().retireOrdinaryMeasurement();
      host.turnRuntime().invalidate(true, rapid, tts);
    },
    clearWorkingMeasurement: (): void => host.measuredPage().retireWorkingSelection(),
    resetVisibleProjection: (preserveDisplay: boolean): void =>
      host.surface().retireSelection(preserveDisplay || host.chapterPresentation().retainedChapterFrame() !== undefined),
    clearMaterializedContent: (): void => {
      host.imageResidency().resetChapter();
      host.measuredPage().retireMaterializedSelection();
      host.publishPageTurnProjection({ measurementEpoch: host.pageTurnProjection().measurementEpoch + 1 });
      host.publishPresentationPhase('loading');
    },
    cancelSelectionDeadlines: (): void => {
      host.measuredPage().measurementRun.cancelDeadline();
      host.mountHost().hydration.cancelReadyDeadline();
      host.mountHost().hydration.cancelCompletionDeadline();
      host.mountHost().hydration.resetCompletionRetries();
      host.turnRuntime().preparation.cancelRetry();
    },
  };
  return new ReaderReadingChapterAcquisitionHost(feedback, preparation, session, entry, presentation, pages, recovery, retirement);
}

export interface ReadingContentAndSurfacePortsBundle {
  contentLifetime: ReaderReadingContentLifetime;
  conversionView: ReaderReadingConversionView;
  contentPosition: ReaderReadingContentPosition;
  contentProjection: ReaderReadingContentProjection;
  continuousSurfaceView: ReaderContinuousSurfaceView;
  continuousSurfaceEffects: ReaderContinuousSurfaceEffects;
}

export function buildContentAndSurfacePorts(host: ReaderReadingSessionInput): ReadingContentAndSurfacePortsBundle {
  const contentLifetime: ReaderReadingContentLifetime = {
    scope: (): ReaderReadingContentScope => ({
      sourceId: host.sourceId(),
      bookId: host.bookId(),
      lifecycleToken: host.mountHost().lifecycleToken,
      selectionToken: host.chapterSelectionToken(),
    }),
    mounted: (): boolean => host.sessionStatus().mounted,
    active: (lifecycle: number): boolean => host.mountHost().isSessionActive(lifecycle),
    selectionActive: (lifecycle: number, selection: number): boolean => host.mountHost().isSelectionActive(lifecycle, selection),
  };
  const conversionView: ReaderReadingConversionView = {
    mode: (): ReaderChineseConversionMode => host.chromeState().chineseConversionMode,
    publishMode: (mode: ReaderChineseConversionMode): void => host.publishChromeState({ chineseConversionMode: mode }),
    operationId: (): string => host.chromeState().chineseConversionOperationId,
    publishOperationId: (id: string): void => host.publishChromeState({ chineseConversionOperationId: id }),
    uiContext: host.uiContext,
    foreground: host.appForeground,
    windowChromeActive: host.windowChromeActive,
  };
  const contentPosition: ReaderReadingContentPosition = {
    gateway: (): ReadingSessionFlowGateway => host.mountHost().activeGateway(),
    chapter: (): ReadingSessionChapter | undefined => host.measuredPage().chapter,
    ready: (): boolean => host.sessionStatus().phase === 'ready',
    failed: (): boolean => host.sessionStatus().phase === 'failed',
    navigationMode: (): ReaderNavigationMode => host.chromeState().readerSettingsSnapshot.navigationMode,
    hasVisiblePage: (): boolean => host.measuredPage().page !== undefined,
    visiblePageStart: (): number | undefined => host.measuredPage().page?.startScalar,
    sampleContinuousAnchor: (): void => host.surface().continuousAnchorSampler?.(),
    continuousVisibleScalar: (): number => host.surface().continuousVisibleScalar,
    awaitFirstPagePersistence: (): Promise<void> => host.firstPageAdmission().awaitOrdinaryFirstPagePersistence(),
    commitContinuousProgress: (lifecycle: number): Promise<void> => host.readingProgress().commitContinuousProgress(lifecycle),
    commitVisiblePage: (lifecycle: number): Promise<void> => host.readingProgress().commitVisiblePage(lifecycle),
    committed: (): ReadingCommit | undefined => host.exitProgress().committed,
    selectMappedPosition: (chapterIndex: number, offset: number, context?: RemoteReadingPositionContext): void =>
      host.directoryOps().selectAnchor(chapterIndex, offset, false, true, undefined, -1, false, false, context),
    retryReading: (): void => host.recovery().retryReading(),
    showPositionRecovery: (message: string, label: string, retry: () => void): void => host.recovery().show(message, label, retry),
  };
  const contentProjection: ReaderReadingContentProjection = {
    settlementActive: (): boolean => host.pageTurnProjection().pageTurnSettlementActive,
    preparationActive: (): boolean => host.turnRuntime().preparation.pending !== undefined,
    chapterSelectionPending: (): boolean => host.directoryOps().selection.ticket !== undefined,
    deferContentProjection: (chapterIndex: number): void => host.turnRuntime().pageTurn.deferContentProjection(chapterIndex),
    deferReplaceReload: (): void => host.turnRuntime().pageTurn.deferReplaceReload(),
    invalidatePageTurnRuntime: (): void => host.turnRuntime().invalidate(true),
    clearProcessedChapters: (): void => {
      host.acquisition().clearContentMetrics();
      host.navigation().invalidateProcessedContent();
    },
    retireQuickSearch: (): void => {
      host.quickSearchPublication().cancel();
      host.controlInteraction().publishQuickSearchState({ kind: 'idle' });
    },
    admitToc: host.admitTocEntries,
    notifyDirectoryChanged: host.onDirectoryProjectionChanged,
  };
  const continuousSurfaceView: ReaderContinuousSurfaceView = {
    retainedChrome: (): ReaderPageChromeSnapshot | undefined => host.chapterPresentation().retainedChapterFrame()?.continuousChrome,
    currentChapterIndex: host.currentChapterIndex,
    liveChrome: (revision: number, offset: number, count: number): ReaderPageChromeSnapshot =>
      host.pageChrome().continuousSnapshot(revision, offset, count),
    continuous: (): boolean => host.chromeState().readerSettingsSnapshot.navigationMode === 'continuous',
    revision: (): number => host.pageTurnProjection().continuousRenderRevision,
    progressText: (): string => host.chromeState().continuousChromeProgressText,
    hasPartialEntryWindow: host.hasPartialEntryWindow,
    inFlightDirection: (): ReaderPageTurnDirection | undefined => host.turnRuntime().pageTurn.inFlightDirection,
    lifecycle: (): number => host.mountHost().lifecycleToken,
    selection: host.chapterSelectionToken,
    turnSerial: (): number => host.turnRuntime().input.transactionSerial,
    mountedToken: (lifecycle: number): boolean => host.mountHost().isMountedToken(lifecycle),
    exiting: (): boolean => host.sessionStatus().exitRequested,
    adjacentChapterIndex: (chapterIndex: number, delta: number): number | undefined => host.navigation().adjacentChapterIndex(chapterIndex, delta),
    appearance: (): ReaderAppearanceSnapshot => host.readingViewport().visibleReadingAppearance(),
    measurementTextWidth: host.measurementTextWidth,
    context: host.uiContext,
    imageAt: (startScalar: number): ReadingSessionImage | undefined => host.imageResidency().atScalar(startScalar),
    visibleFragments: (): ReadingSurfacePageFragment[] => host.pageTurnProjection().visibleFragments,
    layout: (): ReaderReadingLayoutSnapshot => host.readingViewport().readingLayout(),
    layoutSignature: (): string => host.navigation().paginationLayoutSignature(),
    scaledImageHeight: host.scaledReadingImageHeight,
    ttsState: (): ReaderTtsState => host.sessionStatus().ttsState,
    ttsFollowHighlight: (): boolean => host.sessionStatus().ttsFollowHighlight,
    mounted: (): boolean => host.sessionStatus().mounted,
    controlVisible: (): boolean => host.controlInteraction().controlVisible(),
    ready: (): boolean => host.sessionStatus().phase === 'ready',
    progressInFlight: (): boolean => host.progressProducers().continuousInFlight,
    isUnknownCatalogEdge: (chapterIndex: number, direction: ReaderPageTurnDirection): boolean => host.turnRuntime().input.isUnknownCatalogEdge(chapterIndex, direction),
    viewportHeight: (): number => host.chromeState().viewportHeight,
    reducedMotion: host.reduceMotion,
  };
  const continuousSurfaceEffects: ReaderContinuousSurfaceEffects = {
    publishSelectionActive: (active: boolean): void => host.publishPageTurnProjection({ textSelectionActive: active }),
    retirePagePointer: (): void => host.turnRuntime().input.retirePointer(),
    retireRecovery: (): void => host.recovery().retire(),
    manualInteraction: (): void => host.playback().manualInteraction(),
    publishProgressText: (text: string): void => host.publishChromeState({ continuousChromeProgressText: text }),
    resolveContinuousImage: (startScalar: number): void => host.imageResidency().resolveContinuousImage(startScalar),
    scheduleEntryWindowHydration: (): void => host.mountHost().scheduleEntryWindowHydration(),
    commitProgress: (lifecycle: number): Promise<void> => host.readingProgress().commitContinuousProgress(lifecycle),
    completeRapid: (direction: ReaderPageTurnDirection): void => {
      host.turnRuntime().pageTurn.completeRapid(direction);
      host.turnRuntime().input.drain();
    },
    turnToPreviousChapter: (target: number, from: number, offset: number): boolean => host.turnRuntime().input.turnToPreviousChapter(target, from, offset),
    openPageTurnChapter: (chapterIndex: number, offset: number): boolean => host.navigation().openPageTurnChapter(chapterIndex, offset),
    bumpRevision: (): void => host.publishPageTurnProjection({ continuousRenderRevision: host.pageTurnProjection().continuousRenderRevision + 1 }),
    requestCatalogForTurn: (): void => host.turnRuntime().input.requestCatalog(),
  };
  return { contentLifetime, conversionView, contentPosition, contentProjection, continuousSurfaceView, continuousSurfaceEffects };
}

export function createDirectoryOperations(
  host: ReaderReadingSessionInput, feedback: ReaderTransientFeedback,
): ReaderControlDirectoryOperationsHost {
  const directoryData: ReaderControlDirectoryDataPort = {
    parentEntries: host.parentDirectoryEntries,
    publishEntriesRevision: (revision: number): void => host.publishChromeState({ controlDirectoryEntriesRevision: revision }),
    tocEntries: (): LocalReadingTocEntry[] => host.chromeState().tocEntries,
    catalogPending: (): boolean => host.mountHost().entryCatalogPending,
    catalogNavigation: (): ReadingEntryNavigation | undefined => host.mountHost().entryCatalogNavigation,
    readingToc: (): LocalReadingTocEntry[] => host.navigation().readingTocEntries(),
    hydrateCatalog: (): Promise<void> => host.mountHost().hydration.hydrateCatalog(),
    contentMetrics: (): LocalReadingContentMetrics | undefined => host.sessionStatus().contentMetrics,
    chapterWindow: host.chapterWindow(),
    chapter: (): ReadingSessionChapter | undefined => host.measuredPage().chapter,
    chapterMap: (): ReadingSurfaceLayoutMap | undefined => host.measuredPage().chapterLayoutMap,
    currentChapterIndex: host.currentChapterIndex,
    adjacentChapter: (chapter: number, delta: number): number | undefined => host.navigation().adjacentChapterIndex(chapter, delta),
    isKnownChapter: (chapter: number): boolean => host.navigation().isKnownControlChapter(chapter),
  };
  const directoryScope: ReaderControlDirectoryScopePort = {
    scope: (): ReaderChapterSelectionScope => ({
      sourceId: host.sourceId(),
      bookId: host.bookId(),
      lifecycleToken: host.mountHost().lifecycleToken,
      selectionToken: host.chapterSelectionToken(),
    }),
    nextSelection: host.advanceChapterSelectionToken,
    mounted: (): boolean => host.sessionStatus().mounted,
    exiting: (): boolean => host.sessionStatus().exitRequested,
    active: (lifecycle: number): boolean => host.mountHost().isSessionActive(lifecycle),
    selectionActive: (lifecycle: number, selection: number): boolean => host.mountHost().isSelectionActive(lifecycle, selection),
    session: (): ReaderControlSessionState => host.chromeState().controlSession,
    visualSession: (): ReaderControlSessionState => host.controlDirectory().visualSession(),
    controlVisible: (): boolean => host.controlInteraction().controlVisible(),
    controlInputEnabled: (): boolean => host.controlInteraction().isControlInputEnabled(),
    controlClosing: (): boolean => host.controlInteraction().controlShellExitArmed(),
    openRevision: (): number => host.chromeState().controlOpenRevision,
    moduleVisit: (): number => host.controlDirectory().visitRevision(),
    foreground: host.appForeground,
    windowChromeActive: host.windowChromeActive,
    uiContext: host.uiContext,
    verification: host.controlVerification,
  };
  const directoryBookmarks: ReaderControlDirectoryBookmarkPort = {
    message: host.bookmarkLoadMessage,
    read: host.onLoadControlBookmarks,
    publishFailed: (failed: boolean): void => host.publishChromeState({ controlBookmarkLoadFailed: failed }),
    reconcileChangedMarkers: (): void => {
      host.readerBookmark().onDirectoryChanged();
      if (host.turnRuntime().usesBookTurnSimulation() && host.turnRuntime().inputPhase() === 'idle') {
        host.turnRuntime().presentation.texture.invalidate(true);
        host.turnRuntime().presentation.texture.schedule();
      }
    },
  };
  const directoryActions: ReaderControlDirectoryActionsPort = {
    gateway: (): ReadingSessionFlowGateway => host.mountHost().activeGateway(),
    yieldPrefetchForDownload: (): void => host.playback().reportPrefetch(false, true),
    downloadBook: host.onDownloadBook,
    downloadChapter: host.onDownloadChapter,
    clearChapterEndTimer: (): void => host.speech().clearTtsChapterEndTimer(),
    prepareSelection: (request): boolean => host.navigation().prepareChapterSelectionRequest(request),
    queueOnSettlement: (request): boolean => host.navigation().queueChapterSelectionOnSettlement(request),
    interruptPlayback: (stopTts: boolean): void => host.speech().interruptForContentChange(stopTts),
    loadSelection: (request, lifecycle: number, selection: number): void =>
      host.navigation().loadAdmittedChapterSelection(request, lifecycle, selection),
    closeControl: (): void => host.controlInteraction().hideControl(),
    reopenRefreshed: (ticket: ReaderControlSelectionTicket, stored: ReaderControlSelectionStoredProgress,
      context: RemoteReadingPositionContext): Promise<void> => host.acquisition().openChapter(stored.chapterIndex, false,
      ticket.lifecycleToken, ticket.selectionToken, stored.chapterOffset, undefined, false, context),
  };
  const directoryDisplay: ReaderControlDirectoryDisplayPort = {
    visiblePage: (): PhysicalReadingPage | undefined => host.measuredPage().page,
    committed: (): ReadingCommit | undefined => host.exitProgress().committed,
    continuous: (): boolean => host.chromeState().readerSettingsSnapshot.navigationMode === 'continuous',
    visibleScalar: (): number => host.surface().continuousVisibleScalar,
    pageToken: (): number => host.measuredPage().selection,
    materializedToken: (): number => host.measuredPage().materializedChapterSelectionToken,
    materializedCurrent: (): boolean => host.navigation().hasCurrentMaterializedChapter(),
    captureMaterialized: (): ReaderMaterializedChapterContext => host.measuredPage().captureMaterializedChapterContext(),
    preparationOrigin: (): ReaderMaterializedChapterContext | undefined =>
      host.turnRuntime().preparation.pending?.origin ?? host.measuredPage().previousChapterMeasurement?.origin,
    preparedChapter: (): ReadingSessionChapter | undefined => host.turnRuntime().preparation.pending?.origin.chapter,
    layoutSignature: (): string => host.navigation().paginationLayoutSignature(),
    ready: (): boolean => host.sessionStatus().phase === 'ready',
    stablePage: (page: PhysicalReadingPage, chapter: ReadingSessionChapter, selection: number, lifecycle: number): boolean =>
      host.navigation().isStableVisiblePageOwner(page, chapter, selection, lifecycle),
    chapterCommitted: host.onChapterCommitted,
    presentationReady: (chapter: ReadingSessionChapter, page: PhysicalReadingPage, selection: number, lifecycle: number): boolean =>
      host.chapterPresentation().notifyReadingPresentationReady(chapter, page, selection, lifecycle),
    finishTrace: (lifecycle: number): void => host.mountHost().hydration.finishTrace(lifecycle),
    beginRetainedFailure: (ticket: ReaderControlSelectionTicket): void =>
      host.chapterPresentation().beginRetainedChapterPresentation(ticket.targetChapterIndex, ticket.lifecycleToken, ticket.selectionToken, false, undefined, undefined, true),
    resetAfterSelectionFailure: (): void => host.acquisition().resetForChapterSelection(),
    invalidateUnverifiedDisplay: (): void => {
      host.chapterPresentation().clearChapterPresentation();
      host.exitProgress().clearCommitted();
      host.publishPresentationPhase('failed');
    },
    publishFailure: (code: string, hint: (admittedCode: string) => string): void => {
      host.publishOverlayState({ failureCode: code });
      host.publishOverlayState({ failureHint: hint(host.overlayState().failureCode) });
    },
    retireFailedTurn: (): void => host.turnRuntime().finishPerformance('failed'),
    showRecovery: (message: string, label: string, retry: () => void): void => host.recovery().show(message, label, retry),
    restoreVerified: (display: ReaderControlSelectionDisplay, stored: ReaderControlSelectionStoredProgress): void =>
      host.navigation().restoreVerifiedControlSelection(display, stored),
    releaseImages: (): void => host.imageResidency().releaseUnretainedReadingImages(),
  };
  return new ReaderControlDirectoryOperationsHost(directoryData, directoryScope, directoryBookmarks,
    directoryActions, directoryDisplay, feedback);
}

export function createFirstPageAdmission(host: ReaderReadingSessionInput): ReaderReadingMeasurementAdmissionHost {
  const firstPageView: ReaderMeasuredPageAdmissionView = {
    publishPhysicalPage: (page: PhysicalReadingPage, chapterIndex: number, lifecycle: number, selection: number): void => {
      host.chapterPresentation().observeRetainedChapterCommit(chapterIndex, lifecycle, selection);
      host.measuredPage().publishFirstPage(page, lifecycle, selection, host.firstPageSurfacePublication());
    },
    coreLayout: (): CoreReadingLayout => host.navigation().coreLayout(),
    bookId: host.bookId,
    selectionToken: host.chapterSelectionToken,
    isReaderIdentityCurrent: host.isReaderIdentityCurrent,
    sourceSwitchRequested: (): boolean => host.sourceSwitchTransactionId() !== undefined,
    navigationMode: (): ReaderNavigationMode => host.chromeState().readerSettingsSnapshot.navigationMode,
    canRemeasurePresentedPage: (): boolean => host.sessionStatus().phase === 'ready' && !host.sessionStatus().exitRequested,
    publishReadyPhase: (): void => host.publishPresentationPhase('ready'),
    publishTitleVisibility: (start: number): void =>
      host.publishChromeState({ showChapterTitle: host.measuredPage().isChapterFirstPageStart(start) }),
    publishTitle: (title: string): void => host.publishChromeState({ chapterTitle: title }),
    refreshPageProvider: (): void =>
      host.publishPageTurnProjection({ pageTurnRenderRevision: host.pageTurnProjection().pageTurnRenderRevision + 1 }),
    fail: (error: Error, lifecycle: number): void => host.recovery().fail(error, lifecycle),
  };
  const firstPageFlow: ReaderMeasuredPageAdmissionFlow = {
    captureProgressIntent: (chapter: ReadingSessionChapter, anchor: LocalReadingAnchor, layout: CoreReadingLayout,
      owner: () => boolean, current: () => boolean, publish: (stored: LocalReadingProgress) => void): ReaderProgressProducerIntent =>
      host.readingProgress().progressProducerIntent(chapter, anchor, layout, owner, current, publish),
    admitCommittedProgress: (stored: ReadingSessionCommittedProgress): void => host.readingProgress().admitCommittedProgress(stored),
    directoryProof: (chapter: ReadingSessionChapter, selection: number): ReaderDirectoryTargetProof | undefined =>
      host.acquisition().directoryProofForProgress(chapter, selection),
    acknowledgeDirectoryProof: (selection: number, proof: ReaderDirectoryTargetProof, bookId: string, index: number): void =>
      host.acquisition().acknowledgeDirectoryProof(selection, proof, bookId, index),
    admitRetainedSpeechCommit: (): void => host.chapterPresentation().admitTtsCommit(),
    beginReadingRecord: host.beginReadingRecordClock,
    finishPageTurnPerf: (outcome: 'presented' | 'committed'): void => host.turnRuntime().finishPerformance(outcome),
    notifyPresentationReady: (first: ReaderMeasuredFirstPage): boolean =>
      host.chapterPresentation().notifyReadingPresentationReady(first.chapter, first.page, first.selectionToken, first.lifecycleToken),
    notifyControlReadingReady: (first: ReaderMeasuredFirstPage): boolean =>
      host.directoryOps().notifyReadingReady(first.chapter.chapterIndex, first.chapter.chapterTitle, first.page, first.selectionToken, first.lifecycleToken),
    completeControlSelection: (stored: ReadingSessionCommittedProgress, first: ReaderMeasuredFirstPage): void =>
      host.directoryOps().completeAfterCommit(stored, first.page, first.selectionToken, first.lifecycleToken),
    prepareNextPageTurn: (): void => host.turnRuntime().preparation.schedule(),
    prefetchNextChapter: (first: ReaderMeasuredFirstPage): void =>
      host.acquisition().prefetchNextChapter(first.chapter, first.lifecycleToken, first.selectionToken),
    completeRapidTurn: (): void => host.turnRuntime().pageTurn.completeRapid(),
    drainRapidTurn: (): void => { host.turnRuntime().input.drain(); },
    notifyAutomaticPageCommit: (): void => host.playback().auto.pageCommitted(),
  };
  return new ReaderReadingMeasurementAdmissionHost(host.mountHost(), host.measuredPage(), firstPageView,
    firstPageFlow, host.directoryOps().selection, host.progressProducers());
}

export function createSpeech(host: ReaderReadingSessionInput, feedback: ReaderTransientFeedback): ReaderReadingSpeechHost {
  const speechSession: ReaderReadingSpeechSession = {
    scope: (): ReaderTtsPlaybackScope => ({
      lifecycleToken: host.mountHost().lifecycleToken,
      selectionToken: host.chapterSelectionToken(),
      sourceId: host.sourceId(),
      bookId: host.bookId(),
    }),
    bookTitle: host.bookTitle,
    bookAuthor: host.bookAuthor,
    bookCoverUrl: (): string => host.bookCoverUrl?.() ?? '',
    uiContext: host.uiContext,
    mounted: (): boolean => host.sessionStatus().mounted,
    mountedToken: (lifecycle: number): boolean => host.mountHost().isMountedToken(lifecycle),
    active: (lifecycle: number): boolean => host.mountHost().isSessionActive(lifecycle),
    ready: (): boolean => host.sessionStatus().phase === 'ready',
    foreground: host.appForeground,
    progressAllowed: (lifecycle: number): boolean => host.mountHost().isSessionActive(lifecycle) ||
      (host.sessionStatus().exitRequested && host.mountHost().isMountedToken(lifecycle) && host.isReaderIdentityCurrent()),
  };
  const speechView: ReaderReadingSpeechView = {
    publish: host.publishSpeechPresentation,
    applyWindowPolicy: (): Promise<void> =>
      host.preferences().applyReaderWindowPolicy(host.chromeState().readerSettingsSnapshot, host.controlsPresentedForWindow()),
    observePrefetch: (): void => host.playback().reportPrefetch(),
    followPage: (state: ReaderTtsState): void => host.playback().offerTts(state),
    retirePageFollow: (): void => host.playback().invalidateTtsFollow(),
  };
  const speechProgress: ReaderReadingSpeechProgress = {
    chapter: (): ReadingSessionChapter | undefined => host.measuredPage().chapter,
    scalarCount: (): number => host.measuredPage().requireChapterLayoutMap().scalarCount(),
    layout: (): LocalReadingLayout => host.navigation().coreLayout(),
    intent: (chapter: ReadingSessionChapter, anchor: CoreReadingAnchor, layout: LocalReadingLayout,
      current: () => boolean, publish: (stored: LocalReadingProgress) => void): ReaderProgressProducerIntent =>
      host.readingProgress().progressProducerIntent(chapter, anchor, layout, current, current, publish),
    commit: (intent: ReaderProgressProducerIntent): Promise<void> => host.progressProducers().commitTts(intent),
    admit: (stored: LocalReadingProgress): void => host.readingProgress().admitCommittedProgress(stored),
    accepted: (): ReadingCommit | undefined => host.exitProgress().committed,
  };
  const speechChapter: ReaderReadingSpeechChapter = {
    startPage: host.ttsStartPage,
    materializedContentVersion: (): string => host.measuredPage().materializedContentVersion,
    hydrateEntry: (chapter: ReadingSessionChapter): Promise<void> => host.mountHost().hydration.expandWindow(chapter),
    window: host.chapterWindow,
    captureAdvanceSelection: (state: ReaderTtsState): ReaderReadingSpeechAdvanceSelection => {
      const owner = host.playback().ttsLease(state);
      return {
        sessionGeneration: owner.sessionGeneration,
        positionGeneration: owner.positionGeneration,
        isCurrent: (): boolean => host.playback().isTtsFollowCurrent(owner),
        select: (target: number, offset: number): void => {
          host.directoryOps().selectAnchor(target, offset, offset === 0, false, undefined, -1, false, false, undefined, owner);
        },
      };
    },
    continuous: (): boolean => host.chromeState().readerSettingsSnapshot.navigationMode === 'continuous',
    hydrateCatalogForNext: (chapterIndex: number): Promise<void> | undefined =>
      host.turnRuntime().input.isUnknownCatalogEdge(chapterIndex, 'next') ? host.mountHost().hydration.hydrateCatalog() : undefined,
    nextChapterIndex: (chapterIndex: number): number | undefined => host.navigation().adjacentChapterIndex(chapterIndex, 1),
    load: (target: number, current: () => boolean): Promise<ReadingSessionChapter> =>
      host.mountHost().activeGateway().loadChapter(host.bookId(), target, current),
    admitContentVersion: (chapter: ReadingSessionChapter): void => host.navigation().admitChapterContentVersion(chapter.chapterIndex, chapter.contentVersion),
  };
  const speechControls: ReaderReadingSpeechControls = {
    capsule: {
      capture: host.captureControlPlaybackPresentation,
      beginForStart: host.beginTtsStartCapsule,
      beginForResume: (presentation: ReaderControlPlaybackPresentation): boolean | undefined =>
        host.isControlPlaybackPresentationCurrent(presentation, 'tts') ? !host.auxiliarySession().beginSessionCapsuleMorph('tts') : undefined,
      pauseWitness: host.captureTtsPauseWitness,
      desiredPlaying: (): boolean => {
        const launch = host.overlayState().sessionLaunch;
        return launch !== undefined && launch.geometry.type === 'tts' ? launch.desiredPlaying : true;
      },
      timing: (): ReaderTtsCapsuleTiming | undefined => host.capsuleVerification().ttsTiming(host.overlayState().sessionLaunch?.generation),
      showStatic: host.showAcknowledgedStaticTtsCapsule,
      observeStart: (): void => host.onSessionLaunchTtsState(host.sessionStatus().ttsState),
      fail: (): void => host.auxiliarySession().cancel('failure'),
    },
    inputAllowed: (): boolean => host.controlInteraction().readerInputIsCurrent() && !host.windowChromeOverlayActive(),
    controlVisible: (): boolean => host.controlInteraction().controlVisible(),
    controlInputEnabled: (): boolean => host.controlInteraction().isControlInputEnabled(),
    chromeOverlayActive: host.windowChromeOverlayActive,
    preferenceModule: host.readerPreferenceModule,
    openTtsConfiguration: (): void => {
      host.controlInteraction().openReaderControl();
      host.controlInteraction().setControlPage('moduleTts');
    },
    onSpeechState: host.onSessionLaunchTtsState,
    retireBlockedStarts: (): void => host.playback().retirePendingStarts(),
    retireSpeechCapsule: (): void => {
      host.auxiliarySession().clearStaticCapsuleOrigin('tts');
      if (host.overlayState().sessionLaunch?.geometry.type === 'tts') host.auxiliarySession().cancel('stop');
    },
    autoPageActive: (): boolean => host.playback().automaticState().status !== 'stopped',
    cancelAutoPageStart: (): void => host.playback().auto.cancelStart(),
    pauseAutoPage: (): void => host.playback().pauseAutoPage('manual'),
    stopAutoPage: (): void => host.playback().stopAutoPage(),
    waitForLaunchMotion: (): Promise<void> => host.auxiliarySession().waitForLaunchMotion(),
  };
  return new ReaderReadingSpeechHost(feedback, speechSession, speechView, speechProgress, speechChapter, speechControls);
}

export function createReadingProgress(host: ReaderReadingSessionInput): ReaderReadingProgressHost {
  const readingProgressOwners: ReaderReadingProgressOwners = {
    progress: host.exitProgress(),
    mount: host.mountHost(),
    measured: host.measuredPage(),
    surface: host.surface(),
    speech: host.speech(),
    turn: host.turnRuntime().settlement,
    turnInput: host.turnRuntime().input,
    bookmark: host.readerBookmark(),
    autoPage: host.playback().auto,
    auxiliary: host.auxiliarySession(),
    record: host.readingRecordHost(),
    recordGateway: host.readingRecordGateway(),
    recovery: host.recovery(),
    controlVerification: host.controlVerification(),
  };
  const readingProgressView: ReaderReadingProgressView = {
    identity: (): ReadingProgressIdentity => ({ sourceId: host.sourceId(), bookId: host.bookId() }),
    ready: (): boolean => host.sessionStatus().phase === 'ready',
    currentSelection: host.chapterSelectionToken,
    continuous: (): boolean => host.chromeState().readerSettingsSnapshot.navigationMode === 'continuous',
    layout: (): LocalReadingLayout => host.navigation().coreLayout(),
    mayRenewRetainedVisit: (): boolean => host.appForeground() && host.windowChromeActive() && host.isReaderIdentityCurrent(),
    exitRequested: (): boolean => host.sessionStatus().exitRequested,
    settlementActive: (): boolean => host.pageTurnProjection().pageTurnSettlementActive,
    publishCommit: host.onReadingCommitted,
  };
  const readingExitEffects: ReaderReadingExitEffects = {
    markRequested: (): void => { host.publishSessionStatus({ exitRequested: true }); },
    observePrefetch: (): void => host.playback().reportPrefetch(),
    rollbackUncommittedTurn: (): boolean => host.turnRuntime().rollbackUncommittedBookTurnSettlement(),
    releaseTurnRecoveryInput: (): void => host.turnRuntime().releaseRecoveryInput(),
    retireCapsuleOrigin: (): void => { host.auxiliarySession().clearStaticCapsuleOrigin(); },
    exit: host.onExit,
  };
  const readingBackControls: ReaderReadingBackControls = {
    visible: (): boolean => host.controlInteraction().controlVisible(),
    cancelPendingNavigation: (): boolean => host.controlInteraction().cancelControlNavigationIntent(),
    invalidateBackdrop: (): void => host.controlGeometry().invalidateBackdrop(),
    consumeKeyboard: (): boolean => host.controlGeometry().consumeKeyboardBack(),
    consumeTemporaryBack: (report: () => void): boolean => host.controlGeometry().consumeTemporaryBack(report),
    visualSession: (): ReaderControlSessionState => host.controlDirectory().visualSession(),
    timing: (): ReaderControlHostTiming => host.controlInteraction().controlTiming(),
    requestBackSession: (session: ReaderControlSessionState): void => host.controlInteraction().requestControlSession(session, 'system-back'),
  };
  return new ReaderReadingProgressHost(readingProgressOwners, readingProgressView, readingExitEffects, readingBackControls);
}

interface ReadingExperienceSceneInputs {
  readonly bookTurnComponentId: string;
  readonly sourceName: () => string;
  readonly readingPrefetchListening: () => boolean;
  readonly readingPrefetchScreenLocked: () => boolean;
  readonly setReadingPrefetchScreenLocked: (locked: boolean) => void;
  readonly publishPrefetchActivity: (activity: ReadingPrefetchActivity) => void;
  readonly sourceSwitchPresentationVisible: () => boolean;
  readonly sourceSwitchRollbackInFlight: () => boolean;
  readonly sourceSwitchScopeId: () => number;
  readonly smartGestureSettings: () => ReaderSmartGestureSettings;
  readonly externalInputCurrent: () => boolean;
  readonly readingSessionScope: () => ReaderReadingRecoveryScope;
  readonly controlScope: () => ReaderControlNavigationScope;
  readonly inputDevices: () => ReaderReadingInputDevices;
  readonly brightnessSession: () => ReaderBrightnessSession;
  readonly textSelectionActivity: () => ReaderTextSelectionActivity;
  readonly controlFrameInput: () => ReaderNativeControlFrameInput;
  readonly controlPanelIntent: () => ReaderControlIntentHandler;
  readonly sessionLaunchMaterial: () => ReaderCustomSurfacePaint;
  readonly loadingChapterTitle: () => string;
  readonly quoteCardAction: () => ReaderQuoteCardAction;
  readonly onControlInputBoundaryChanged: () => void;
  readonly hideControlForStaticSessionCapsule: (type: ReaderSessionCapsuleType) => void;
  readonly captureReadingRecordElapsed: (continueClock: boolean) => void;
  readonly clearReadingRecordTimer: () => void;
  readonly flushReadingRecord: () => Promise<void>;
  readonly logDurationFlushError: (error: Error) => void;
  readonly entryPresentationProvider: () => ReaderRetainedPresentation | undefined;
  readonly bookmarkPositionForScope: (scope: RemoteReadingPositionScope | undefined,
    chapterIndex: number, chapterOffset: number, proof?: ReaderDirectoryTargetProof) => RemoteReadingPositionContext | undefined;
  readonly resumeAfterCatalogChange: () => void;
  readonly onReconcileBookmarks: (generation: number, presentation: string) => void;
  readonly onContinueBookmarks: (generation: number, presentation: string) => void;
  readonly onReconcileOffline: (generation: number, presentation: string) => void;
  readonly onContinueOffline: (generation: number, presentation: string) => void;
  readonly onRollbackReaderTarget: (transactionId: string, scopeId: number) => void;
  readonly onReadingFailure: (source: string, book: string, code: string, kind: RemoteReadingFailureKind) => void;
  readonly onSwitchSource: (focusId?: string) => void;
  readonly onDismissSourceSwitchFailure: (scope: number) => void;
  readonly onRetryFailedSourceSwitch: (scope: number) => void;
  readonly currentReadingViewportStart: () => number | undefined;
  readonly onRequestedChapterChanged: () => void;
  readonly currentBookmarkViewport: () => ReaderBookmarkViewport | undefined;
  readonly onTogglePageBookmark: (request: ReaderPageBookmarkToggleRequest) => void;
  readonly finishBookmarkGestureInArena: (finish: ReaderBookmarkGestureFinish) => void;
  readonly onReadingReady: (chapter: number) => void;
  readonly registerExit: () => (() => void) | undefined;
  readonly setScreenLockObserver: (observer: (locked: boolean) => void) => void;
  readonly onReaderPageGestureDecision: (decision: ReaderPageGestureDecision) => ReaderPageGestureDecision;
}

export interface ControlGeometryAdaptersBundle {
  readonly firstPageSurface: ReaderFirstPageSurfacePublication;
  readonly scene: ReaderControlGeometryScene;
  readonly publication: ReaderControlGeometryPublication;
  readonly effects: ReaderControlGeometryEffects;
}

export interface ControlInteractionAdaptersBundle {
  readonly actors: ReaderReadingControlInteractionActors;
  readonly scene: ReaderReadingControlInteractionScene;
  readonly view: ReaderReadingControlInteractionView;
  readonly effects: ReaderReadingControlInteractionEffects;
  readonly settlementDeferred: ReaderPageTurnDeferredEffects;
}

export interface MountAndMountedSceneAdaptersBundle {
  readonly nativeMountActors: ReaderReadingNativeMountActors;
  readonly nativeMountView: ReaderReadingNativeMountView;
  readonly mountedSceneActors: ReaderMountedReadingSceneActors;
  readonly mountedSceneView: ReaderMountedReadingSceneView;
}

export function createReadingPlayback(
  host: ReaderReadingSessionInput,
  transientFeedback: ReaderTransientFeedback, auxiliary: ReadingAuxiliaryFlowBridge,
): ReaderReadingPlaybackFlowHost {
  return new ReaderReadingPlaybackFlowHost(transientFeedback, auxiliary, {
    scope: (): ReaderTtsFollowScope => ({ sourceId: host.sourceId(), bookId: host.bookId(), lifecycleToken: host.mountHost().lifecycleToken }),
    session: host.sessionStatus,
    foreground: host.appForeground,
    sessionActive: (lifecycle: number): boolean => host.mountHost().isSessionActive(lifecycle),
    inputCurrent: (): boolean => host.controlInteraction().readerInputIsCurrent(),
    windowActive: host.windowChromeActive,
    windowOverlay: host.windowChromeOverlayActive,
    controlsBlockTurn: (): boolean => host.controlInteraction().controlVisible() || host.controlObscured() || host.interactionBlocked(),
    interactionBlocked: host.interactionBlocked,
    controlsObscured: host.controlObscured,
    continuous: (): boolean => host.chromeState().readerSettingsSnapshot.navigationMode === 'continuous',
    context: host.uiContext,
    advanceAutomaticRevision: (): void => host.publishSessionStatus({ autoPageRevision: host.sessionStatus().autoPageRevision + 1 }),
    speech: host.speech,
  }, {
    projection: host.pageTurnProjection,
    runtime: host.turnRuntime,
    measured: host.measuredPage,
    surface: host.surface,
    progressInFlight: (): boolean => host.exitProgress().writeActive || host.progressProducers().continuousInFlight,
    currentPaginationKey: (): ReadingPaginationKey => host.navigation().currentPaginationKey(),
    containsChapter: (index: number): boolean => host.navigation().isKnownControlChapter(index),
    retireUncommittedSpeechChapter: (): void => host.chapterPresentation().cancelUncommittedTtsChapter(),
    selectSpeechTarget: (target: ReaderTtsFollowTarget): void =>
      host.directoryOps().selectAnchor(target.chapterIndex, target.scalar, false, false, undefined, -1, false, false, undefined, target),
  }, {
    host: host.auxiliarySession,
    launch: (): ReaderSessionLaunchTransaction | undefined => host.overlayState().sessionLaunch,
    verification: host.controlVerification,
    hideControlForAutomaticCapsule: (): void => host.hideControlForStaticSessionCapsule('autoPage'),
  }, {
    listening: host.readingPrefetchListening,
    identityCurrent: host.isReaderIdentityCurrent,
    screenLocked: host.readingPrefetchScreenLocked,
    committed: (): ReadingCommit | undefined => host.exitProgress().committed,
    publish: host.publishPrefetchActivity,
  }, {
    syncSmartGesture: (): void => host.inputDevices().sync(),
    applyWindowPolicy: (): void => host.preferences().applyWindowPolicyForChromeOwner(),
    retireSourceSwitchOverlay: (): void => host.sourceSwitchOverlay().retire(),
    controlInputBoundaryChanged: host.onControlInputBoundaryChanged,
    retireBookmarkForBackground: (): void => host.readerBookmark().background(),
    screenAwakeForeground: (foreground: boolean): void => host.preferences().setScreenAwakeForeground(foreground),
    retireDurationForBackground: (): void => {
      host.captureReadingRecordElapsed(false);
      host.clearReadingRecordTimer();
      void host.flushReadingRecord().catch((error: Error): void => {
        host.logDurationFlushError(error);
      });
    },
    admitRetainedRecency: (): void => host.mountHost().admitRetainedReadingRecency(),
    beginDuration: host.beginReadingRecordClock,
    retireRecovery: (): void => host.recovery().retire(),
    rearmScreenAwake: (): void => host.preferences().rearmScreenAwake(),
  });
}

export function buildMountedEntryScene(
  host: ReaderReadingSessionInput,
): ReaderMountedEntryScene {
  return {
    mount: host.mountHost,
    chrome: host.chromeState,
    projection: host.pageTurnProjection,
    session: host.sessionStatus,
    measured: host.measuredPage(),
    surface: host.surface(),
    preferences: host.preferences(),
    acquisition: host.acquisition(),
    exitProgress: host.exitProgress(),
    images: host.imageResidency,
    firstPage: host.firstPageAdmission,
    progress: host.readingProgress,
    preparation: (): ReaderPageTurnPreparationHost => host.turnRuntime().preparation,
    settlement: (): ReaderPageTurnSettlementHost => host.turnRuntime().settlement,
    directory: host.directoryOps,
    turnInput: (): ReaderPageTurnInputHost => host.turnRuntime().input,
    recovery: host.recovery,
    autoPage: (): ReaderAutoPageCoordinator => host.playback().auto,
    foreground: host.appForeground,
    windowChromeActive: host.windowChromeActive,
    selection: host.chapterSelectionToken,
    uiContext: host.uiContext,
    viewportReady: (): boolean => host.readingViewport().hasMeasuredViewport(),
    layoutSignature: (): string => host.navigation().paginationLayoutSignature(),
    paginationKey: (): ReadingPaginationKey => host.navigation().currentPaginationKey(),
    retainedEntry: host.entryPresentationProvider,
    bookmarkPosition: (bookmark: ReaderBookmarkAnchorRequest): RemoteReadingPositionContext | undefined =>
      host.bookmarkPositionForScope(bookmark.positionScope, bookmark.chapterIndex, bookmark.chapterOffset, bookmark.directoryTargetProof),
    publishMounted: (mounted: boolean): void => host.publishSessionStatus({ mounted }),
    publishPhase: host.publishPresentationPhase,
    admitChapterVersion: (index: number, version: string): void => host.navigation().admitChapterContentVersion(index, version),
    retainWindow: (): void => host.navigation().retainCurrentChapterWindow(),
    traceInputReady: (lifecycle: number): void => host.traceInitialReadingPhase('input-ready', lifecycle),
    resumeAutomatic: (): void => host.playback().auto.resumePendingTurn(),
    startRecord: host.beginReadingRecordClock,
    readableToc: (): LocalReadingTocEntry[] => host.navigation().readingTocEntries(),
    publishToc: host.admitTocEntries,
    directoryChanged: host.onDirectoryProjectionChanged,
    publishCatalogLoading: (loading: boolean): void => host.publishSessionStatus({ entryCatalogLoading: loading }),
    publishCatalogFailed: (failed: boolean): void => host.publishSessionStatus({ entryCatalogLoadFailed: failed }),
    reportPrefetch: (): void => host.playback().reportPrefetch(),
    resumePaging: host.resumeAfterCatalogChange,
  };
}

export function createReadingRecovery(
  host: ReaderReadingSessionInput,
): ReaderReadingRecoveryHost {
  return readerNativeReadingRecovery({
    mount: host.mountHost(),
    measured: host.measuredPage(),
    preferences: host.preferences(),
    exitProgress: host.exitProgress(),
    acquisition: host.acquisition(),
    playback: host.playback(),
    runtime: host.turnRuntime,
    directory: host.directoryOps,
    chapterPresentation: host.chapterPresentation,
    viewport: host.readingViewport,
    record: host.readingRecordHost,
  }, {
    scope: host.readingSessionScope,
    session: host.sessionStatus,
    overlay: host.overlayState,
    publishOverlay: host.publishOverlayState,
    publishSession: host.publishSessionStatus,
    markFailed: (): void => host.publishPresentationPhase('failed'),
    preferenceModule: host.readerPreferenceModule,
    uiContext: host.uiContext,
    expanded: host.expandedLayout,
    controlLayout: (): ReaderControlLayoutSnapshot => host.controlGeometry().layout(host.readerWindowMetricsRevision()),
    controlVisible: (): boolean => host.controlInteraction().controlVisible(),
    controlMotionVisible: (): boolean => host.controlInteraction().controlMotionVisible(),
    controlInputEnabled: (): boolean => host.controlInteraction().isControlInputEnabled(),
    hideControl: (): void => host.controlInteraction().hideControl(),
    readerInputCurrent: (): boolean => host.controlInteraction().readerInputIsCurrent(),
    advanceSelection: (): void => { host.advanceChapterSelectionToken(); },
    reportFailure: host.onReadingFailure,
  }, {
    current: host.bookmarkRecovery,
    reconcileBookmarks: host.onReconcileBookmarks,
    continueBookmarks: host.onContinueBookmarks,
    reconcileOffline: host.onReconcileOffline,
    continueOffline: host.onContinueOffline,
  }, {
    presentationVisible: host.sourceSwitchPresentationVisible,
    rollbackInFlight: host.sourceSwitchRollbackInFlight,
    scopeId: host.sourceSwitchScopeId,
    transactionId: host.sourceSwitchTransactionId,
    rollback: host.onRollbackReaderTarget,
  });
}

export function buildControlGeometryAdapters(
  host: ReaderReadingSessionInput,
): ControlGeometryAdaptersBundle {
  return {
    firstPageSurface: {
      publishBody: (page: PhysicalReadingPage): void => host.publishPageTurnProjection({ visibleFragments: page.fragments }),
      clearLoadingTarget: (): void => host.publishSessionStatus({ loadingChapterIndex: { value: undefined } }),
      continuous: (): boolean => host.chromeState().readerSettingsSnapshot.navigationMode === 'continuous',
      presentContinuous: (page: PhysicalReadingPage): void =>
        host.surface().rebuildContinuousFragments(false, host.chapterPresentation().continuousChapterCommitScalar(page)),
      finishRetained: (lifecycle: number, selection: number): void =>
        host.chapterPresentation().finishRetainedChapterPresentation(lifecycle, selection),
      releaseUnretainedImages: (): void => host.imageResidency().releaseUnretainedReadingImages(),
    },
    scene: {
      scope: host.controlScope,
      uiContext: host.uiContext,
      mounted: (): boolean => host.sessionStatus().mounted,
      mountedToken: (lifecycle: number): boolean => host.mountHost().isMountedToken(lifecycle),
      active: (lifecycle: number): boolean => host.mountHost().isSessionActive(lifecycle),
      foreground: host.appForeground,
      chromeActive: host.windowChromeActive,
      overlayActive: host.windowChromeOverlayActive,
      interactionBlocked: host.interactionBlocked,
      controlObscured: host.controlObscured,
      width: (): number => host.readingViewport().effectiveViewportWidth(),
      height: (): number => host.readingViewport().effectiveViewportHeight(),
      expanded: host.expandedLayout,
      pageInputIdle: (): boolean => host.turnRuntime().inputPhase() === 'idle',
      controlInputEnabled: (): boolean => host.controlInteraction().isControlInputEnabled(),
      session: (): ReaderControlSessionState => host.chromeState().controlSession,
      motionSession: (): ReaderControlSessionState => host.controlInteraction().controlMotionSession(),
      navigation: (): ReaderControlNavigation => host.controlInteraction().navigation,
      auxiliarySession: host.auxiliarySession,
      launch: (): ReaderSessionLaunchTransaction | undefined => host.overlayState().sessionLaunch,
    },
    publication: {
      readReceipt: (): ReaderControlPresentationReceipt | undefined => host.chromeState().controlPresentationReceipt,
      publishReceipt: (receipt: ReaderControlPresentationReceipt | undefined): void =>
        host.publishChromeState({ controlPresentationReceipt: { value: receipt } }),
      readRevision: (): number => host.chromeState().controlMinimumRevision,
      publishRevision: (revision: number): void => host.publishChromeState({ controlMinimumRevision: revision }),
      publishReady: (ready: boolean): void => host.publishChromeState({ controlMinimumReady: ready }),
      publishTemporaryLayer: (kind: ReaderControlTemporaryInputKind): void =>
        host.publishChromeState({ controlTemporaryLayerPresented: kind }),
      publishTemporaryDismiss: (revision: number): void =>
        host.publishChromeState({ dismissControlTemporaryRevision: revision }),
      publishTemporaryRetire: (revision: number): void =>
        host.publishChromeState({ retireControlTemporaryRevision: revision }),
    },
    effects: {
      commitNavigation: (location: ReaderControlLocation, intent: ReaderControlNavigationIntent, source: ReaderControlSessionState,
        session: ReaderControlSessionState): ReaderControlPage | undefined => {
        return host.controlDirectory().acceptMeasuredVisit(location, intent, source, session,
          (): void => host.publishChromeState({ controlNavigationIntent: { value: undefined } }));
      },
      prepareControlPage: (page: ReaderControlPage): void => host.controlInteraction().prepareControlPage(page),
      prepareReplace: (): void => host.controlInteraction().prepareControlReplacePage(),
      dismissFromBackdrop: (): void => host.controlInteraction().hideControl('backdrop'),
      fontOrder: (): ReaderAppearanceFontSlot[] => host.preferences().appearanceFontOrder(),
      commitFontOrder: (order: ReaderAppearanceFontSlot[]): Promise<ReaderAppearanceSnapshot | undefined> =>
        host.preferences().commitAppearanceFontOrder(order),
      fontOrderDisplayed: (facts: ReaderControlFontOrderFacts): void =>
        host.controlVerification().effect('font-reorder', 'order-admitted', facts),
    },
  };
}

export function buildControlInteractionAdapters(
  host: ReaderReadingSessionInput,
): ControlInteractionAdaptersBundle {
  return {
    actors: {
      session: host.controlDirectory(),
      geometry: host.controlGeometry(),
      directory: host.directoryOps,
      mount: host.mountHost,
      turn: host.turnRuntime,
      auxiliary: host.auxiliarySession,
      recovery: host.recovery,
      speech: host.speech,
      preferences: host.preferences,
      contentMutation: host.contentMutation,
      acquisition: host.acquisition,
      verification: host.controlVerification(),
      brightness: host.brightnessSession,
      replace: host.replacePanel(),
      search: host.quickSearchPublication(),
    },
    scene: {
      scope: host.controlScope,
      mounted: (): boolean => host.sessionStatus().mounted,
      exiting: (): boolean => host.sessionStatus().exitRequested,
      foreground: host.appForeground,
      windowChromeActive: host.windowChromeActive,
      windowChromeOverlayActive: host.windowChromeOverlayActive,
      controlObscured: host.controlObscured,
      interactionBlocked: host.interactionBlocked,
      readerIdentityCurrent: host.isReaderIdentityCurrent,
      externalInputCurrent: host.externalInputCurrent,
      reducedMotion: host.reduceMotion,
      ready: (): boolean => host.sessionStatus().phase === 'ready',
      sessionLaunchActive: (): boolean => host.overlayState().sessionLaunch !== undefined,
      bookTitle: host.bookTitle,
      currentChapter: (): ReadingSessionChapter | undefined => host.measuredPage().chapter,
      viewportStart: host.currentReadingViewportStart,
    },
    view: {
      session: (): ReaderControlSessionState => host.chromeState().controlSession,
      openRevision: (): number => host.chromeState().controlOpenRevision,
      advanceOpenRevision: (): void => host.publishChromeState({ controlOpenRevision: host.chromeState().controlOpenRevision + 1 }),
      navigationIntent: (): ReaderControlNavigationIntent | undefined => host.chromeState().controlNavigationIntent,
      publishNavigationIntent: (intent: ReaderControlNavigationIntent | undefined): void =>
        host.publishChromeState({ controlNavigationIntent: { value: intent } }),
      presentationReceipt: (): ReaderControlPresentationReceipt | undefined => host.chromeState().controlPresentationReceipt,
      minimumReady: (): boolean => host.chromeState().controlMinimumReady,
      replaceMutationPending: (): boolean => host.chromeState().controlReplaceState.mutationPending,
      searchQuery: (): string => host.chromeState().quickSearchQuery,
      publishSearchQuery: (query: string): void => host.publishChromeState({ quickSearchQuery: query }),
      searchRevision: (): number => host.chromeState().quickSearchRevision,
      advanceSearchRevision: (): void => host.publishChromeState({ quickSearchRevision: host.chromeState().quickSearchRevision + 1 }),
      sessionClosing: (): boolean => host.chromeState().sessionControlClosing,
      publishClosing: (closing: boolean): void => host.publishChromeState({ sessionControlClosing: closing }),
      advancePageRenderRevision: (): void =>
        host.publishPageTurnProjection({ pageTurnRenderRevision: host.pageTurnProjection().pageTurnRenderRevision + 1 }),
      pageTurnSettlementActive: (): boolean => host.pageTurnProjection().pageTurnSettlementActive,
      pageTurnInputOwned: (): boolean => host.pageTurnProjection().pageTurnInputOwned,
      hasMeasuredViewport: (): boolean => !(host.chromeState().viewportWidth <= 0 || host.chromeState().viewportHeight <= 0),
      navigationMode: (): ReaderNavigationMode => host.chromeState().readerSettingsSnapshot.navigationMode,
      hasContinuousContent: (): boolean => host.surface().hasContinuousRenderContent(),
    },
    effects: {
      observePrefetch: (): void => host.playback().reportPrefetch(),
      retirePendingPlaybackStarts: (): void => host.playback().retirePendingStarts(),
      pauseAutomaticForRefresh: (): void => host.playback().pauseAutoPage('touch'),
      openSourcePicker: host.onSwitchSource,
    },
    settlementDeferred: {
      controlMinimum: (): ReaderDeferredControlMinimum | undefined => host.controlGeometry().minimum.deferred,
      clearControlMinimum: (): void => host.controlGeometry().minimum.clearDeferred(),
      admitControlMinimum: (minimum: ReaderDeferredControlMinimum): void =>
        host.controlGeometry().admit(minimum.candidates, minimum.identity),
      exit: (): void => host.readingProgress().beginExit(),
      requestedChapterChanged: host.onRequestedChapterChanged,
      selectChapter: (selection: ReaderDeferredChapterSelection): void => {
        host.directoryOps().selectAnchor(selection.chapterIndex, selection.chapterOffset, selection.requireChapterStart, selection.stopTts,
          selection.requestedProgress, selection.controlOwnerRevision, selection.closeControlOnCommit,
          selection.refreshContent, selection.positionContext, selection.ttsOwner);
      },
      reloadReplacement: (lifecycle: number, bookId: string): void =>
        host.contentMutation().reloadCurrentPageAfterReplacePersist(lifecycle, bookId),
      reloadProjection: (lifecycle: number, chapterIndex: number): void =>
        host.contentMutation().reloadCurrentChapterAfterContentProjectionChange(lifecycle, chapterIndex),
      appearance: (snapshot: ReaderAppearanceSnapshot): void => host.readingViewport().admitAppearanceSnapshot(snapshot),
      viewport: (width: number, height: number, lifecycle: number): void =>
        host.readingViewport().admitReaderViewportSize(width, height, lifecycle),
      reflowWindow: (): void => host.readingViewport().reflowAfterWindowGeometryChange(),
      windowSettings: (settings: ReaderSettingsSnapshot): void => host.preferences().commitReaderWindowSettings(settings),
    },
  };
}

export function buildBookmarkInteractionPorts(
  host: ReaderReadingSessionInput,
): ReaderBookmarkInteractionPorts {
  return {
    scope: (): ReaderBookmarkScope => ({
      sourceId: host.sourceId(), bookId: host.bookId(), lifecycle: host.mountHost().lifecycleToken,
      selection: host.chapterSelectionToken(), mounted: host.sessionStatus().mounted, exitRequested: host.sessionStatus().exitRequested,
    }),
    pointer: (): ReaderBookmarkPointer => ({
      epoch: host.turnRuntime().input.pointerEpoch, inputRevision: host.pageTurnProjection().pageTurnInputRevision,
    }),
    viewport: host.currentBookmarkViewport,
    chapter: (): ReadingSessionChapter | undefined => host.measuredPage().chapter,
    layoutMap: (): ReadingSurfaceLayoutMap | undefined => host.measuredPage().chapterLayoutMap,
    directory: (): LocalReadingTocEntry[] => host.directoryOps().entries(),
    recovery: host.bookmarkRecovery,
    dispatch: host.onTogglePageBookmark,
    interactionEnabled: (): boolean => host.controlInteraction().isReaderPageInteractionEnabled(),
    canTurnPage: (): boolean => host.turnRuntime().canTurnPage(),
    tapOnlyInput: (): boolean => host.turnRuntime().tapOnlyInput(),
    yieldSpeculativePage: (): void => {
      if (host.measuredPage().adjacentMeasurementContext !== undefined && host.controlInteraction().isReaderPageInteractionEnabled() &&
        !host.turnRuntime().tapOnlyInput()) host.turnRuntime().preparation.suspend();
    },
    finishGesture: host.finishBookmarkGestureInArena,
    pageTurnDisplaced: (): boolean =>
      host.pageTurnProjection().pageTurnOffsetX !== 0 || host.pageTurnProjection().pageTurnDirection !== undefined,
    uiContext: host.uiContext,
    layout: (): ReaderReadingLayoutSnapshot => host.readingViewport().readingLayout(),
    geometry: (): ReaderPageGeometryHost => host.readingViewport().geometry,
    chrome: (): ReaderBookmarkChrome => ({
      settings: host.chromeState().readerSettingsSnapshot,
      bookTitle: host.bookTitle(), clockText: host.chromeState().pageChromeClockText,
    }),
    theme: (): ReaderAppearanceTheme => host.readingViewport().visibleReadingAppearance().activeTheme,
    reduceMotion: host.reduceMotion,
    feedbackCurrent: (): boolean =>
      host.mountHost().isSessionActive(host.mountHost().lifecycleToken) && host.appForeground() && host.windowChromeActive(),
    projection: host.pageTurnProjection,
    publishProjection: (update: ReaderBookmarkProjectionUpdate): void => host.publishPageTurnProjection({
      bookmarkPageOffsetY: update.bookmarkPageOffsetY,
      bookmarkPullMounted: update.bookmarkPullMounted,
      bookmarkRibbonFrame: update.bookmarkRibbonFrame === undefined ? undefined : { value: update.bookmarkRibbonFrame.value },
      bookmarkRibbonLatchScale: update.bookmarkRibbonLatchScale,
      bookmarkPullHintOpacity: update.bookmarkPullHintOpacity,
      bookmarkPullHintText: update.bookmarkPullHintText,
      bookmarkPullHintTone: update.bookmarkPullHintTone,
      bookmarkPreviewChanged: update.bookmarkPreviewChanged,
      bookmarkPendingTarget: update.bookmarkPendingTarget,
      bookmarkPresentationRevision: update.bookmarkPresentationRevision,
    }),
    unavailableMessage: (): string => host.overlayState().bookmarkUnavailableMessage,
    publishUnavailableMessage: (message: string): void => host.publishOverlayState({ bookmarkUnavailableMessage: message }),
  };
}

export function createReadingPageChrome(
  host: ReaderReadingSessionInput,
): ReaderReadingPageChromeHost {
  return new ReaderReadingPageChromeHost({
    measured: host.measuredPage,
    preparedOrigin: (): ReaderMaterializedChapterContext | undefined => host.turnRuntime().preparation.pending?.origin,
    retained: (): ReaderRetainedChapterFrame | undefined => host.chapterPresentation().retainedChapterFrame(),
    captureMaterialized: (): ReaderMaterializedChapterContext => host.measuredPage().captureMaterializedChapterContext(),
    preparedIsFresh: (prepared: PreparedReaderPageTurn): boolean => host.turnRuntime().input.preparedIsFresh(prepared),
    catalogPending: (): boolean => host.mountHost().entryCatalogPending,
    continuousCatalog: (): ReaderContinuousChromeCatalogWitness => ({
      toc: host.chromeState().tocEntries,
      revision: host.directoryOps().sourceRevision(), navigation: host.mountHost().entryCatalogNavigation,
    }),
    catalogCount: (): number | undefined => host.mountHost().entryCatalogNavigation?.readableChapterCount,
    toc: (): LocalReadingTocEntry[] => host.navigation().readingTocEntries(),
    tocEntryAt: (chapter: number): LocalReadingTocEntry | undefined => host.navigation().tocEntryAt(chapter),
    readablePosition: (chapter: number): number => host.navigation().readableChapterPosition(chapter),
    adjacentChapter: (chapter: number): number | undefined => host.navigation().adjacentChapterIndex(chapter, 1),
    chapterInWindow: (chapter: number): ReadingSessionChapter | undefined => host.chapterWindow().get(chapter),
    metrics: (): LocalReadingContentMetrics | undefined => host.sessionStatus().contentMetrics,
    metricsPercent: (metrics: LocalReadingContentMetrics, chapter: number, scalar: number): number =>
      host.acquisition().metricsPercent(metrics, chapter, scalar),
  }, {
    sourceId: host.sourceId,
    bookId: host.bookId,
    bookTitle: host.bookTitle,
    sessionActive: (lifecycle: number): boolean => host.mountHost().isSessionActive(lifecycle),
    settlement: (): ReaderPageTurnSettlementHost => host.turnRuntime().settlement,
    bookmark: host.readerBookmark,
    chrome: host.chromeState,
    projection: host.pageTurnProjection,
    layout: (): ReaderReadingLayoutSnapshot => host.readingViewport().readingLayout(),
    layoutSignature: (): string => host.navigation().paginationLayoutSignature(),
    visibleAppearance: (): ReaderAppearanceSnapshot => host.readingViewport().visibleReadingAppearance(),
    appearanceAtPage: (page: PhysicalReadingPage): ReaderAppearanceSnapshot => host.readingViewport().pageReadingAppearance(page),
    continuousChrome: (): ReaderPageChromeSnapshot | undefined => host.surface().hasContinuousRenderContent() ?
      host.surface().continuousPageChromeSnapshot(host.pageTurnProjection().continuousRenderRevision,
        host.chromeState().continuousChromeProgressText) : undefined,
    launchInProgress: (): boolean => host.overlayState().sessionLaunch !== undefined,
    capsuleVisible: (): boolean => host.auxiliarySession().shouldShowSessionCapsule(),
    capsuleWidth: (): number => host.auxiliarySession().activeSessionCapsuleWidth(),
    capsuleHeight: (): number => host.auxiliarySession().activeSessionCapsuleHeight(),
  }, {
    publishClock: (text: string): void => host.publishChromeState({ pageChromeClockText: text }),
    advanceRenderRevision: (): void =>
      host.publishPageTurnProjection({ pageTurnRenderRevision: host.pageTurnProjection().pageTurnRenderRevision + 1 }),
    scheduleTextures: (): void => host.turnRuntime().presentation.texture.schedule(),
    flushReadingImagePixels: (): void => host.imageResidency().flushDeferredReadingImagePixels(),
    clearCapsuleFreeze: (): void => host.turnRuntime().input.clearCapsule(),
    flushCapsuleMeasurement: (): void => host.auxiliarySession().flushCapsuleMeasurement(),
  });
}

export function createChapterPresentation(
  host: ReaderReadingSessionInput,
  chapters: ReadingChapterWindow,
): ReaderReadingChapterPresentationHost {
  return new ReaderReadingChapterPresentationHost(chapters, {
    scope: (): ReaderReadingChapterPresentationScope => ({
      lifecycleToken: host.mountHost().lifecycleToken, selectionToken: host.chapterSelectionToken(),
    }),
    selectionActive: (lifecycle: number, selection: number): boolean => host.mountHost().isSelectionActive(lifecycle, selection),
    mounted: (): boolean => host.sessionStatus().mounted,
    exiting: (): boolean => host.sessionStatus().exitRequested,
  }, {
    localSource: (): boolean => host.sourceId() === host.localSourceId,
    captureRetained: (): ReaderRetainedChapterFrame | undefined => host.pageChrome().captureRetained(),
    continuous: (): boolean => host.chromeState().readerSettingsSnapshot.navigationMode === 'continuous',
    loadingPermitted: (): boolean => host.windowChromeActive() && host.sessionStatus().phase !== 'failed' &&
      host.sourceSwitchFailureMessage().length === 0 && !host.sourceSwitchOverlay().shouldShowPreparation() &&
      !(host.directoryOps().selection.ticket?.closeOnCommit === false && host.controlInteraction().controlVisible()) &&
      !(host.measuredPage().page !== undefined && host.measuredPage().selection === host.chapterSelectionToken()),
    observeRevision: (): void => { host.pageTurnProjection().chapterPresentationRevision; },
    publishRevision: (): void =>
      host.publishPageTurnProjection({ chapterPresentationRevision: host.pageTurnProjection().chapterPresentationRevision + 1 }),
  }, {
    offset: (): number | undefined => host.sessionStatus().ttsState.charStart,
    followHighlight: (): boolean => host.sessionStatus().ttsFollowHighlight,
    owns: (lease: ReaderTtsFollowLease): boolean => host.playback().holdsTtsLease(lease),
    matchesMaterializedChapter: (): boolean => host.sessionStatus().ttsState.chapterIndex === host.measuredPage().chapter?.chapterIndex &&
      host.sessionStatus().ttsState.contentVersion === host.measuredPage().materializedContentVersion,
    retireAbandonedSelection: (): void => {
      host.advanceChapterSelectionToken();
      host.directoryOps().selection.reset();
      host.acquisition().resetForChapterSelection(false, true, true);
    },
    restoreOrigin: (frame: ReaderRetainedChapterFrame): void => {
      host.measuredPage().restoreMaterializedChapterContext(frame.context, true);
      host.measuredPage().admit(frame.page, host.chapterSelectionToken());
      host.publishPageTurnProjection({ visibleFragments: frame.page.fragments });
      host.publishPresentationPhase('ready');
      host.publishPageTurnProjection({ pageTurnRenderRevision: host.pageTurnProjection().pageTurnRenderRevision + 1 });
    },
    prepareTurn: (): void => host.turnRuntime().preparation.schedule(),
  }, {
    current: (page: PhysicalReadingPage, chapter: ReadingSessionChapter, selection: number, lifecycle: number): boolean =>
      host.sessionStatus().phase === 'ready' && host.navigation().isStableVisiblePageOwner(page, chapter, selection, lifecycle),
    resolveImages: (chapter: ReadingSessionChapter, page: PhysicalReadingPage): void =>
      host.imageResidency().resolvePageImagePixels(chapter, page.fragments),
    traceReady: (lifecycle: number): void => host.traceInitialReadingPhase('ready-deliver', lifecycle),
    scheduleCatalog: (): void => host.mountHost().hydration.scheduleCatalog(),
    settlePresentationRecovery: (): void => host.recovery().settle('presentation'),
    onReadingReady: host.onReadingReady,
    observePrefetch: (): void => host.playback().reportPrefetch(),
    prepareCatalogNearEnd: (): void => host.mountHost().prepareRemoteCatalogNearEnd(),
    clearTtsPositioning: (): void => host.playback().clearTtsPositioning(),
    scheduleTtsFollowResume: (): void => host.playback().scheduleTtsFollow(),
    scheduleTtsWarmup: (): void => host.speech().scheduleTtsPresentationWarmup(),
  });
}

export function createImageResidency(
  host: ReaderReadingSessionInput,
): ReaderReadingImageResidencyHost {
  return new ReaderReadingImageResidencyHost({
    measured: host.measuredPage(), mount: host.mountHost(), surface: host.surface(), window: host.chapterWindow(),
    turn: host.turnRuntime().settlement, turnPresentation: host.turnRuntime().presentation,
    directory: host.directoryOps(), recovery: host.recovery(),
  }, {
    scope: (): ReaderReadingImageScope => ({ sourceId: host.sourceId(), bookId: host.bookId(), selection: host.chapterSelectionToken() }),
    continuous: (): boolean => host.chromeState().readerSettingsSnapshot.navigationMode === 'continuous',
    turnIdle: (): boolean => host.turnRuntime().inputPhase() === 'idle',
    chromeFrozen: (): boolean => host.pageChrome().frozen(),
    visibleFragments: (): ReadingSurfacePageFragment[] => host.pageTurnProjection().visibleFragments,
    readyPage: (): PhysicalReadingPage | undefined => host.chapterPresentation().readyPage,
    retainedChapter: (): ReadingSessionChapter | undefined => host.chapterPresentation().retainedChapterFrame()?.context.chapter,
    retainWindow: (): void => host.navigation().retainCurrentChapterWindow(),
    publishVisibleFragments: (fragments: ReadingSurfacePageFragment[]): void => host.publishPageTurnProjection({ visibleFragments: fragments }),
    publishContinuousRevision: (): void =>
      host.publishPageTurnProjection({ continuousRenderRevision: host.pageTurnProjection().continuousRenderRevision + 1 }),
    publishPageTurnRevision: (): void =>
      host.publishPageTurnProjection({ pageTurnRenderRevision: host.pageTurnProjection().pageTurnRenderRevision + 1 }),
  });
}

export function createInputDevices(
  host: ReaderReadingSessionInput,
): ReaderReadingInputDevices {
  return new ReaderReadingInputDevices({
    sourceSwitch: host.sourceSwitchOverlay(), chapterPresentation: host.chapterPresentation(),
    geometry: host.controlGeometry(), recovery: host.recovery(), selection: host.textSelectionActivity(),
    progress: host.readingProgress(), turn: host.turnRuntime(), control: host.controlDirectory(), directory: host.directoryOps(),
    mount: host.mountHost(), playback: host.playback(), surface: host.surface(),
  }, {
    session: host.sessionStatus,
    overlay: host.overlayState,
    projection: host.pageTurnProjection,
    chrome: host.chromeState,
    foreground: host.appForeground,
    settings: host.smartGestureSettings,
    windowActive: host.windowChromeActive,
    windowOverlay: host.windowChromeOverlayActive,
    identityCurrent: host.isReaderIdentityCurrent,
    context: host.uiContext,
    readerInputCurrent: (): boolean => host.controlInteraction().readerInputIsCurrent(),
    pageInputCurrent: (): boolean => host.controlInteraction().isReaderPageInteractionEnabled(),
    controlVisible: (): boolean => host.controlInteraction().controlVisible(),
    controlObscured: host.controlObscured,
    interactionBlocked: host.interactionBlocked,
    sourceSwitchVisible: host.sourceSwitchPresentationVisible,
    sourceSwitchFailure: host.sourceSwitchFailureMessage,
    sourceSwitchRollingBack: host.sourceSwitchRollbackInFlight,
    openControl: (shortcut?: 'search' | 'directory'): void => host.controlInteraction().openReaderControl(undefined, shortcut),
  });
}

export function buildMountAndMountedSceneAdapters(
  host: ReaderReadingSessionInput,
): MountAndMountedSceneAdaptersBundle {
  return {
    nativeMountActors: {
      preferences: host.preferences(), controlDirectory: host.controlDirectory(), controlVerification: host.controlVerification(),
      controlGeometry: host.controlGeometry(), directory: host.directoryOps(), turn: host.turnRuntime().presentation,
      settlement: host.turnRuntime().settlement, preparation: host.turnRuntime().preparation, measured: host.measuredPage(),
      surface: host.surface(), pageChrome: host.pageChrome(), chapterPresentation: host.chapterPresentation(),
      acquisition: host.acquisition(), speech: host.speech(), recovery: host.recovery(), bookmark: host.readerBookmark(),
      autoPage: host.playback().auto, auxiliary: host.auxiliarySession(), contentMutation: host.contentMutation(),
      producers: host.progressProducers(), record: host.readingRecordHost(), images: host.imageResidency(),
      smartGesture: host.inputDevices().native, sourceSwitch: host.sourceSwitchOverlay(),
      brightness: host.brightnessSession(), search: host.quickSearchPublication(), replace: host.replacePanel(),
    },
    nativeMountView: {
      registerExit: host.registerExit,
      admitInitialWindowGeometry: (): void => host.readingViewport().admitInitialWindowGeometry(),
      controlInputBoundaryChanged: host.onControlInputBoundaryChanged,
      publishBookTurnCapability: (): void => host.publishPageTurnProjection({ bookTurnRuntimeFailed: false }),
      hideNativeTurnSurface: (): void => host.publishPageTurnProjection({ bookTurnSurfaceOpacity: 0 }),
      bindScreenLockObservation: (): void => {
        host.setScreenLockObserver((locked: boolean): void => {
          host.setReadingPrefetchScreenLocked(locked);
          host.playback().reportPrefetch();
        });
      },
      invalidatePageTurnRuntime: (disposeTextures: boolean): void => host.turnRuntime().invalidate(disposeTextures),
      windowLayout: (): ReadingWindowLayoutInput => host.readingViewport().windowMetricsLayoutInput(),
      clearExitRequest: (): void => host.publishSessionStatus({ exitRequested: false }),
      windowChromeActive: host.windowChromeActive,
      clearLoadingChapter: (): void => host.publishSessionStatus({ loadingChapterIndex: { value: undefined } }),
      retirePrefetch: (): void => host.playback().reportPrefetch(false, false, true),
    },
    mountedSceneActors: {
      surface: host.surface(), viewport: host.readingViewport(), input: host.inputDevices(),
      controls: host.controlInteraction(), controlDirectory: host.controlDirectory(), controlGeometry: host.controlGeometry(),
      playback: host.playback(), chapterPresentation: host.chapterPresentation(), pageChrome: host.pageChrome(),
      sourceSwitch: host.sourceSwitchOverlay(), bookmark: host.readerBookmark(), turn: host.turnRuntime(), recovery: host.recovery(),
      capsule: host.auxiliarySession(), preferences: host.preferences(), speech: host.speech(), mount: host.mountHost(),
      progress: host.readingProgress(), measured: host.measuredPage(),
    },
    mountedSceneView: {
      bookTurnSurfaceId: host.bookTurnComponentId,
      inputRevision: (): number => host.pageTurnProjection().pageTurnInputRevision,
      gestureDecision: host.onReaderPageGestureDecision,
      selectionActivity: (owner: string, active: boolean): void =>
        host.surface().admitTextSelectionActivity(host.textSelectionActivity(), owner, active),
      quoteCard: host.quoteCardAction(),
      controlFrame: host.controlFrameInput,
      controlIntent: host.controlPanelIntent,
      sessionLaunchMaterial: host.sessionLaunchMaterial,
      preferenceModule: host.readerPreferenceModule,
      loadingTitle: host.loadingChapterTitle,
      scheme: host.readerAppScheme,
      reduceMotion: host.reduceMotion,
      windowChromeActive: host.windowChromeActive,
      sourceSwitchFailure: host.sourceSwitchFailureMessage,
      sourceSwitchScope: host.sourceSwitchScopeId,
      sourceSwitchVisible: host.sourceSwitchPresentationVisible,
      sourceSwitchRollingBack: host.sourceSwitchRollbackInFlight,
      sourceSwitchTransaction: host.sourceSwitchTransactionId,
      dismissSourceSwitchFailure: host.onDismissSourceSwitchFailure,
      retrySourceSwitch: host.onRetryFailedSourceSwitch,
      switchSource: host.onSwitchSource,
      selection: host.chapterSelectionToken,
      windowMetricsRevision: host.readerWindowMetricsRevision,
      bookmarkRecovery: host.bookmarkRecovery,
      smartGesturesEnabled: (): boolean => host.smartGestureSettings().enabled,
      controlObscured: host.controlObscured,
      expanded: host.expandedLayout,
      foreground: host.appForeground,
      sourceName: host.sourceName,
      sourceId: host.sourceId,
      bookId: host.bookId,
    },
  };
}
