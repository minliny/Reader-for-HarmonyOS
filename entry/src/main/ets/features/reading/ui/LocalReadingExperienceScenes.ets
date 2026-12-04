import type { ReaderAuxiliarySessionHost } from './ReaderAuxiliarySessionHost';
import type {
  ReaderBookmarkChrome, ReaderBookmarkGestureFinish, ReaderBookmarkInteractionHost,
  ReaderBookmarkInteractionPorts, ReaderBookmarkPointer, ReaderBookmarkProjectionUpdate,
  ReaderBookmarkRenderProjection, ReaderBookmarkScope, ReaderBookmarkViewport,
} from './ReaderBookmarkInteractionHost';
import type { ReaderControlDirectorySession, ReaderNativeControlFrameInput } from './ReaderControlDirectoryHost';
import type { ReaderControlDirectoryOperationsHost } from './ReaderControlDirectoryOperationsHost';
import type {
  ReaderControlGeometryEffects, ReaderControlGeometryHost, ReaderControlGeometryPublication,
  ReaderControlGeometryScene,
} from './ReaderControlGeometryHost';
import type { ReaderPageGeometryHost } from './ReaderPageGeometryHost';
import type { ReaderPageTurnInputHost } from './ReaderPageTurnInputHost';
import type { ReaderPageTurnPreparationHost } from './ReaderPageTurnPreparationHost';
import type { ReaderPageTurnRuntimeHost } from './ReaderPageTurnRuntimeHost';
import type { ReaderPageTurnDeferredEffects, ReaderPageTurnSettlementHost } from './ReaderPageTurnSettlementHost';
import type { ReaderReadingChapterAcquisitionHost } from './ReaderReadingChapterAcquisitionHost';
import type {
  ReaderReadingChapterPresentationHost, ReaderReadingChapterPresentationLifetime,
  ReaderReadingChapterPresentationReady, ReaderReadingChapterPresentationScope,
  ReaderReadingChapterPresentationSpeech, ReaderReadingChapterPresentationView,
} from './ReaderReadingChapterPresentationHost';
import type { ReaderReadingContentMutationHost } from './ReaderReadingContentMutationHost';
import type {
  ReaderReadingControlInteractionActors, ReaderReadingControlInteractionEffects,
  ReaderReadingControlInteractionHost, ReaderReadingControlInteractionScene,
  ReaderReadingControlInteractionView,
} from './ReaderReadingControlInteractionHost';
import type {
  ReaderReadingDocumentIdentity, ReaderReadingDocumentIndexView,
} from './ReaderReadingDocumentIndexHost';
import type {
  ReaderReadingImageResidencyHost, ReaderReadingImageResidencyOwners, ReaderReadingImageResidencyView,
  ReaderReadingImageScope,
} from './ReaderReadingImageResidencyHost';
import type { ReaderReadingMeasurementAdmissionHost } from './ReaderReadingMeasurementAdmissionHost';
import type {
  ReaderMountedEntryScene, ReaderReadingMountHost, ReaderReadingNativeMountActors,
  ReaderReadingNativeMountView,
} from './ReaderReadingMountHost';
import type {
  ReaderContinuousChromeCatalogWitness, ReaderPageChromeDocument, ReaderPageChromeEffects,
  ReaderPageChromeView, ReaderRetainedChapterFrame,
} from './ReaderReadingPageChromeHost';
import type {
  ReaderPlaybackCapsule, ReaderPlaybackLifecycleEffects, ReaderPlaybackPage, ReaderPlaybackPrefetch,
  ReaderPlaybackScene, ReaderReadingPlaybackFlowHost,
} from './ReaderReadingPlaybackFlowHost';
import type { ReaderReadingPreferencesHost } from './ReaderReadingPreferencesHost';
import type { ReaderReadingProgressHost } from './ReaderReadingProgressHost';
import type {
  ReaderNativeRecoveryActors, ReaderNativeRecoveryView, ReaderReadingDirectoryRecovery,
  ReaderReadingRecoveryHost, ReaderReadingRecoveryScope, ReaderReadingSourceRecovery,
} from './ReaderReadingRecoveryHost';
import type {
  ReaderReadingRouteSelectionActors, ReaderReadingRouteSelectionView,
} from './ReaderReadingRouteSelectionHost';
import type { ReaderReadingSpeechHost } from './ReaderReadingSpeechHost';
import type {
  ReaderMountedReadingSceneActors, ReaderMountedReadingSceneView, ReaderReadingInputDeviceActors,
  ReaderReadingInputDevices, ReaderReadingInputDeviceView, ReaderReadingStageActors,
  ReaderReadingSurfaceHost, ReaderReadingViewportEffects, ReaderReadingViewportHost,
  ReaderReadingViewportScope, ReaderReadingViewportView, ReadingChromeRenderSnapshot,
  ReadingChromeRenderUpdate, ReadingOverlayRenderSnapshot, ReadingOverlayRenderUpdate,
  ReadingPageTurnRenderSnapshot, ReadingPageTurnRenderUpdate, ReadingSessionRenderSnapshot,
  ReadingSessionRenderUpdate,
} from './ReaderReadingSurfaceHost';
import type { ReadingSourceSwitchOverlayHost } from './ReadingSourceSwitchOverlayHost';
import type { ReaderBookmarkAnchorRequest } from '../presentation/ReaderBookmarkAnchorRequest';
import type { ReaderDeferredChapterSelection } from '../presentation/ReaderChapterSelectionOwner';
import type { ReaderPageBookmarkToggleRequest } from '../presentation/ReaderDirectoryMarkerState';
import type { ReaderPageChromeSnapshot } from '../presentation/ReaderPageChromeModel';
import type {
  PreparedReaderPageTurn, ReaderMaterializedChapterContext, ReaderRetainedPresentation,
} from '../presentation/ReaderPagePresentationModels';
import type { ReadingDirectoryRecovery } from '../presentation/ReadingDirectoryRecovery';
import type { ReaderAutoPageCoordinator } from './ReaderAutoPageCoordinator';
import type { ReaderBrightnessSession } from './ReaderBrightnessSession';
import type { ReaderControlPresentationReceipt } from './ReaderControlMinimumMeasurement';
import type { ReaderDeferredControlMinimum } from './ReaderControlMinimumState';
import type { ReaderControlIntentHandler } from './ReaderControlPanelNativeContract';
import type {
  ReaderControlFontOrderFacts, ReaderControlNavigation, ReaderControlNavigationIntent,
  ReaderControlNavigationScope,
} from './ReaderControlPresentationCoordinator';
import type { ReaderControlPage } from './ReaderControlHostSession';
import type {
  ReaderControlLocation, ReaderControlSessionState, ReaderControlTemporaryInputKind,
} from './ReaderControlSessionState';
import type { ReaderControlVerificationSession } from './ReaderControlVerificationSession';
import type { ReaderControlLayoutSnapshot, ReaderReadingLayoutSnapshot } from './ReaderLayoutGeometry';
import type {
  ReaderFirstPageSurfacePublication, ReaderMeasuredPagePublication,
} from './ReaderMeasuredPagePublication';
import type { ReaderPageGestureDecision, ReaderPageTurnDirection } from './ReaderPageGestureState';
import type { ReaderPageTurnRenderPage } from './ReaderPageTurnStage';
import type { ReaderSessionCapsuleType } from './ReaderSessionCapsuleModel';
import type { ReaderSessionLaunchTransaction } from './ReaderSessionLaunchController';
import type { ReaderTtsFollowLease, ReaderTtsFollowScope, ReaderTtsFollowTarget } from './ReaderTtsPageFollow';
import type { PhysicalReadingPage } from './ReadingMeasurementModels';
import type { ReadingSurfacePageFragment } from './ReadingSurface';
import type { UIContext } from '@ohos.arkui.UIContext';
import type { ReaderCustomSurfacePaint } from '../../../common/HarmonyCapabilityPolicy';
import type { LocalReadingContentMetrics, LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { ReaderAppearanceFontSlot, ReaderAppearanceSnapshot, ReaderAppearanceTheme } from '../application/ReaderAppearanceState';
import type { ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import type { ReaderTextSelectionActivity } from '../application/ReaderKeyboardShortcuts';
import type { ReaderQuoteCardAction } from '../application/ReaderShareActions';
import type { ReaderSmartGestureSettings } from '../application/ReaderSmartGesturePolicy';
import type { ReaderNavigationMode, ReaderSettingsSnapshot } from '../../../common/reading/ReaderSettingsState';
import type { ReaderTtsState } from '../application/ReaderTtsState';
import type { ReadingSessionChapter, ReadingSessionImage } from '../application/ReadingChapterWindow';
import type { ReadingCommit } from '../application/ReadingCommit';
import type { ReadingPhase } from '../application/ReadingExperienceRenderSnapshots';
import type { ReadingWindowLayoutInput } from '../application/ReadingMeasurementCoordinator';
import type { ReadingPaginationKey } from '../application/ReadingPaginationIndex';
import type { ReadingPrefetchActivity } from '../application/ReadingPrefetchHost';
import type { ReadingSurfaceLayoutMap } from '../application/ReadingSurfaceLayoutMap';
import type { RemoteReadingFailureKind } from '../application/RemoteContentAdmission';
import type { RemoteReadingPositionContext, RemoteReadingPositionScope } from '../../../common/reading/RemoteReadingPositionMigration';
import type { ReadingExperiencePortHost } from './LocalReadingExperiencePorts';

export interface ReadingExperienceSceneExtras {
  readonly bookTurnComponentId: string;
  readonly bookAuthor: () => string;
  readonly sourceName: () => string;
  readonly paneWidthHint: () => number;
  readonly paneHeightHint: () => number;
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

export interface PlaybackAdaptersBundle {
  readonly scene: ReaderPlaybackScene;
  readonly page: ReaderPlaybackPage;
  readonly capsule: ReaderPlaybackCapsule;
  readonly prefetch: ReaderPlaybackPrefetch;
  readonly lifetime: ReaderPlaybackLifecycleEffects;
}

export interface RecoveryAdaptersBundle {
  readonly directoryRecovery: ReaderReadingDirectoryRecovery;
  readonly sourceRecovery: ReaderReadingSourceRecovery;
  readonly actors: ReaderNativeRecoveryActors;
  readonly view: ReaderNativeRecoveryView;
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

export interface PageChromeAdaptersBundle {
  readonly document: ReaderPageChromeDocument;
  readonly view: ReaderPageChromeView;
  readonly effects: ReaderPageChromeEffects;
}

export interface ChapterPresentationAdaptersBundle {
  readonly lifetime: ReaderReadingChapterPresentationLifetime;
  readonly view: ReaderReadingChapterPresentationView;
  readonly speech: ReaderReadingChapterPresentationSpeech;
  readonly ready: ReaderReadingChapterPresentationReady;
}

export interface ViewportAdaptersBundle {
  readonly view: ReaderReadingViewportView;
  readonly effects: ReaderReadingViewportEffects;
}

export interface ImageAdaptersBundle {
  readonly owners: ReaderReadingImageResidencyOwners;
  readonly view: ReaderReadingImageResidencyView;
}

export interface InputDeviceAdaptersBundle {
  readonly actors: ReaderReadingInputDeviceActors;
  readonly view: ReaderReadingInputDeviceView;
}

export interface DocumentAndRouteAdaptersBundle {
  readonly documentIndexView: ReaderReadingDocumentIndexView;
  readonly routeActors: ReaderReadingRouteSelectionActors;
  readonly routeView: ReaderReadingRouteSelectionView;
}

export interface MountAndMountedSceneAdaptersBundle {
  readonly nativeMountActors: ReaderReadingNativeMountActors;
  readonly nativeMountView: ReaderReadingNativeMountView;
  readonly readingStageActors: ReaderReadingStageActors;
  readonly mountedSceneActors: ReaderMountedReadingSceneActors;
  readonly mountedSceneView: ReaderMountedReadingSceneView;
}

export function buildPlaybackAdapters(
  host: ReadingExperiencePortHost,
  extras: ReadingExperienceSceneExtras,
): PlaybackAdaptersBundle {
  return {
    scene: {
      scope: (): ReaderTtsFollowScope => ({ sourceId: host.sourceId(), bookId: host.bookId(), lifecycleToken: host.mountHost().lifecycleToken }),
      session: (): ReadingSessionRenderSnapshot => host.sessionStatus(),
      foreground: (): boolean => host.appForeground(),
      sessionActive: (lifecycle: number): boolean => host.mountHost().isSessionActive(lifecycle),
      inputCurrent: (): boolean => host.controlInteraction().readerInputIsCurrent(),
      windowActive: (): boolean => host.windowChromeActive(),
      windowOverlay: (): boolean => host.windowChromeOverlayActive(),
      controlsBlockTurn: (): boolean => host.controlInteraction().controlVisible() || host.controlObscured() || host.interactionBlocked(),
      interactionBlocked: (): boolean => host.interactionBlocked(),
      controlsObscured: (): boolean => host.controlObscured(),
      continuous: (): boolean => host.chromeState().readerSettingsSnapshot.navigationMode === 'continuous',
      context: (): UIContext => host.uiContext(),
      advanceAutomaticRevision: (): void => host.publishSessionStatus({ autoPageRevision: host.sessionStatus().autoPageRevision + 1 }),
      speech: (): ReaderReadingSpeechHost => host.speech(),
    },
    page: {
      projection: (): ReadingPageTurnRenderSnapshot => host.pageTurnProjection(),
      runtime: (): ReaderPageTurnRuntimeHost => host.turnRuntime(),
      measured: (): ReaderMeasuredPagePublication => host.measuredPage(),
      surface: (): ReaderReadingSurfaceHost => host.surface(),
      progressInFlight: (): boolean => host.exitProgress().writeActive || host.progressProducers().continuousInFlight,
      currentPaginationKey: (): ReadingPaginationKey => host.documentIndex().currentPaginationKey(),
      containsChapter: (index: number): boolean => host.documentIndex().isKnownControlChapter(index),
      retireUncommittedSpeechChapter: (): void => host.chapterPresentation().cancelUncommittedTtsChapter(),
      selectSpeechTarget: (target: ReaderTtsFollowTarget): void =>
        host.directoryOps().selectAnchor(target.chapterIndex, target.scalar, false, false, undefined, -1, false, false, undefined, target),
    },
    capsule: {
      host: (): ReaderAuxiliarySessionHost => host.auxiliarySession(),
      launch: (): ReaderSessionLaunchTransaction | undefined => host.overlayState().sessionLaunch,
      verification: (): ReaderControlVerificationSession => host.controlVerification(),
      hideControlForAutomaticCapsule: (): void => extras.hideControlForStaticSessionCapsule('autoPage'),
    },
    prefetch: {
      listening: (): boolean => extras.readingPrefetchListening(),
      identityCurrent: (): boolean => host.isReaderIdentityCurrent(),
      screenLocked: (): boolean => extras.readingPrefetchScreenLocked(),
      committed: (): ReadingCommit | undefined => host.exitProgress().committed,
      publish: (activity: ReadingPrefetchActivity): void => extras.publishPrefetchActivity(activity),
    },
    lifetime: {
      syncSmartGesture: (): void => extras.inputDevices().sync(),
      applyWindowPolicy: (): void => host.preferences().applyWindowPolicyForChromeOwner(),
      retireSourceSwitchOverlay: (): void => host.sourceSwitchOverlay().retire(),
      controlInputBoundaryChanged: (): void => extras.onControlInputBoundaryChanged(),
      retireBookmarkForBackground: (): void => host.readerBookmark().background(),
      screenAwakeForeground: (foreground: boolean): void => host.preferences().setScreenAwakeForeground(foreground),
      retireDurationForBackground: (): void => {
        extras.captureReadingRecordElapsed(false);
        extras.clearReadingRecordTimer();
        void extras.flushReadingRecord().catch((error: Error): void => {
          extras.logDurationFlushError(error);
        });
      },
      admitRetainedRecency: (): void => host.mountHost().admitRetainedReadingRecency(),
      beginDuration: (lifecycle: number): void => host.beginReadingRecordClock(lifecycle),
      retireRecovery: (): void => host.recovery().retire(),
      rearmScreenAwake: (): void => host.preferences().rearmScreenAwake(),
    },
  };
}

export function buildMountedEntryScene(
  host: ReadingExperiencePortHost,
  extras: ReadingExperienceSceneExtras,
): ReaderMountedEntryScene {
  return {
    mount: (): ReaderReadingMountHost => host.mountHost(),
    chrome: (): ReadingChromeRenderSnapshot => host.chromeState(),
    projection: (): ReadingPageTurnRenderSnapshot => host.pageTurnProjection(),
    session: (): ReadingSessionRenderSnapshot => host.sessionStatus(),
    measured: host.measuredPage(),
    surface: host.surface(),
    preferences: host.preferences(),
    acquisition: host.acquisition(),
    exitProgress: host.exitProgress(),
    images: (): ReaderReadingImageResidencyHost => host.imageResidency(),
    firstPage: (): ReaderReadingMeasurementAdmissionHost => host.firstPageAdmission(),
    progress: (): ReaderReadingProgressHost => host.readingProgress(),
    preparation: (): ReaderPageTurnPreparationHost => host.turnRuntime().preparation,
    settlement: (): ReaderPageTurnSettlementHost => host.turnRuntime().settlement,
    directory: (): ReaderControlDirectoryOperationsHost => host.directoryOps(),
    turnInput: (): ReaderPageTurnInputHost => host.turnRuntime().input,
    recovery: (): ReaderReadingRecoveryHost => host.recovery(),
    autoPage: (): ReaderAutoPageCoordinator => host.playback().auto,
    foreground: (): boolean => host.appForeground(),
    windowChromeActive: (): boolean => host.windowChromeActive(),
    selection: (): number => host.chapterSelectionToken(),
    uiContext: (): UIContext => host.uiContext(),
    viewportReady: (): boolean => host.readingViewport().hasMeasuredViewport(),
    layoutSignature: (): string => host.documentIndex().paginationLayoutSignature(),
    paginationKey: (): ReadingPaginationKey => host.documentIndex().currentPaginationKey(),
    retainedEntry: (): ReaderRetainedPresentation | undefined => extras.entryPresentationProvider(),
    bookmarkPosition: (bookmark: ReaderBookmarkAnchorRequest): RemoteReadingPositionContext | undefined =>
      extras.bookmarkPositionForScope(bookmark.positionScope, bookmark.chapterIndex, bookmark.chapterOffset, bookmark.directoryTargetProof),
    publishMounted: (mounted: boolean): void => host.publishSessionStatus({ mounted }),
    publishPhase: (phase: ReadingPhase): void => host.publishPresentationPhase(phase),
    admitChapterVersion: (index: number, version: string): void => host.documentIndex().admitChapterContentVersion(index, version),
    retainWindow: (): void => host.documentIndex().retainCurrentChapterWindow(),
    traceInputReady: (lifecycle: number): void => host.traceInitialReadingPhase('input-ready', lifecycle),
    resumeAutomatic: (): void => host.playback().auto.resumePendingTurn(),
    startRecord: (lifecycle: number): void => host.beginReadingRecordClock(lifecycle),
    readableToc: (): LocalReadingTocEntry[] => host.documentIndex().readingTocEntries(),
    publishToc: (entries: LocalReadingTocEntry[]): void => host.admitTocEntries(entries),
    directoryChanged: (entries: LocalReadingTocEntry[]): void => host.onDirectoryProjectionChanged(entries),
    publishCatalogLoading: (loading: boolean): void => host.publishSessionStatus({ entryCatalogLoading: loading }),
    publishCatalogFailed: (failed: boolean): void => host.publishSessionStatus({ entryCatalogLoadFailed: failed }),
    reportPrefetch: (): void => host.playback().reportPrefetch(),
    resumePaging: (): void => extras.resumeAfterCatalogChange(),
  };
}

export function buildRecoveryAdapters(
  host: ReadingExperiencePortHost,
  extras: ReadingExperienceSceneExtras,
): RecoveryAdaptersBundle {
  return {
    directoryRecovery: {
      current: (): ReadingDirectoryRecovery => host.bookmarkRecovery(),
      reconcileBookmarks: (generation: number, presentation: string): void => extras.onReconcileBookmarks(generation, presentation),
      continueBookmarks: (generation: number, presentation: string): void => extras.onContinueBookmarks(generation, presentation),
      reconcileOffline: (generation: number, presentation: string): void => extras.onReconcileOffline(generation, presentation),
      continueOffline: (generation: number, presentation: string): void => extras.onContinueOffline(generation, presentation),
    },
    sourceRecovery: {
      presentationVisible: (): boolean => extras.sourceSwitchPresentationVisible(),
      rollbackInFlight: (): boolean => extras.sourceSwitchRollbackInFlight(),
      scopeId: (): number => extras.sourceSwitchScopeId(),
      transactionId: (): string | undefined => host.sourceSwitchTransactionId(),
      rollback: (transactionId: string, scopeId: number): void => extras.onRollbackReaderTarget(transactionId, scopeId),
    },
    actors: {
      mount: host.mountHost(),
      measured: host.measuredPage(),
      preferences: host.preferences(),
      exitProgress: host.exitProgress(),
      acquisition: host.acquisition(),
      playback: host.playback(),
      runtime: (): ReaderPageTurnRuntimeHost => host.turnRuntime(),
      directory: (): ReaderControlDirectoryOperationsHost => host.directoryOps(),
      chapterPresentation: (): ReaderReadingChapterPresentationHost => host.chapterPresentation(),
      viewport: (): ReaderReadingViewportHost => host.readingViewport(),
      record: () => host.readingRecordHost(),
    },
    view: {
      scope: (): ReaderReadingRecoveryScope => extras.readingSessionScope(),
      session: (): ReadingSessionRenderSnapshot => host.sessionStatus(),
      overlay: (): ReadingOverlayRenderSnapshot => host.overlayState(),
      publishOverlay: (update: ReadingOverlayRenderUpdate): void => host.publishOverlayState(update),
      publishSession: (update: ReadingSessionRenderUpdate): void => host.publishSessionStatus(update),
      markFailed: (): void => host.publishPresentationPhase('failed'),
      preferenceModule: (): string => host.readerPreferenceModule(),
      uiContext: (): UIContext => host.uiContext(),
      expanded: (): boolean => host.expandedLayout(),
      controlLayout: (): ReaderControlLayoutSnapshot => host.controlGeometry().layout(host.readerWindowMetricsRevision()),
      controlVisible: (): boolean => host.controlInteraction().controlVisible(),
      controlMotionVisible: (): boolean => host.controlInteraction().controlMotionVisible(),
      controlInputEnabled: (): boolean => host.controlInteraction().isControlInputEnabled(),
      hideControl: (): void => host.controlInteraction().hideControl(),
      readerInputCurrent: (): boolean => host.controlInteraction().readerInputIsCurrent(),
      advanceSelection: (): void => { host.advanceChapterSelectionToken(); },
      reportFailure: (source: string, book: string, code: string, kind: RemoteReadingFailureKind): void =>
        extras.onReadingFailure(source, book, code, kind),
    },
  };
}

export function buildControlGeometryAdapters(
  host: ReadingExperiencePortHost,
  extras: ReadingExperienceSceneExtras,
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
      scope: (): ReaderControlNavigationScope => extras.controlScope(),
      uiContext: (): UIContext => host.uiContext(),
      mounted: (): boolean => host.sessionStatus().mounted,
      mountedToken: (lifecycle: number): boolean => host.mountHost().isMountedToken(lifecycle),
      active: (lifecycle: number): boolean => host.mountHost().isSessionActive(lifecycle),
      foreground: (): boolean => host.appForeground(),
      chromeActive: (): boolean => host.windowChromeActive(),
      overlayActive: (): boolean => host.windowChromeOverlayActive(),
      interactionBlocked: (): boolean => host.interactionBlocked(),
      controlObscured: (): boolean => host.controlObscured(),
      width: (): number => host.readingViewport().effectiveViewportWidth(),
      height: (): number => host.readingViewport().effectiveViewportHeight(),
      expanded: (): boolean => host.expandedLayout(),
      pageInputIdle: (): boolean => host.turnRuntime().inputPhase() === 'idle',
      controlInputEnabled: (): boolean => host.controlInteraction().isControlInputEnabled(),
      session: (): ReaderControlSessionState => host.chromeState().controlSession,
      motionSession: (): ReaderControlSessionState => host.controlInteraction().controlMotionSession(),
      navigation: (): ReaderControlNavigation => host.controlInteraction().navigation,
      auxiliarySession: (): ReaderAuxiliarySessionHost => host.auxiliarySession(),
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
  host: ReadingExperiencePortHost,
  extras: ReadingExperienceSceneExtras,
): ControlInteractionAdaptersBundle {
  return {
    actors: {
      session: host.controlDirectory(),
      geometry: host.controlGeometry(),
      directory: (): ReaderControlDirectoryOperationsHost => host.directoryOps(),
      mount: (): ReaderReadingMountHost => host.mountHost(),
      turn: (): ReaderPageTurnRuntimeHost => host.turnRuntime(),
      auxiliary: (): ReaderAuxiliarySessionHost => host.auxiliarySession(),
      recovery: (): ReaderReadingRecoveryHost => host.recovery(),
      speech: (): ReaderReadingSpeechHost => host.speech(),
      preferences: (): ReaderReadingPreferencesHost => host.preferences(),
      contentMutation: (): ReaderReadingContentMutationHost => host.contentMutation(),
      acquisition: (): ReaderReadingChapterAcquisitionHost => host.acquisition(),
      verification: host.controlVerification(),
      brightness: (): ReaderBrightnessSession => extras.brightnessSession(),
      replace: host.replacePanel(),
      search: host.quickSearchPublication(),
    },
    scene: {
      scope: (): ReaderControlNavigationScope => extras.controlScope(),
      mounted: (): boolean => host.sessionStatus().mounted,
      exiting: (): boolean => host.sessionStatus().exitRequested,
      foreground: (): boolean => host.appForeground(),
      windowChromeActive: (): boolean => host.windowChromeActive(),
      windowChromeOverlayActive: (): boolean => host.windowChromeOverlayActive(),
      controlObscured: (): boolean => host.controlObscured(),
      interactionBlocked: (): boolean => host.interactionBlocked(),
      readerIdentityCurrent: (): boolean => host.isReaderIdentityCurrent(),
      externalInputCurrent: (): boolean => extras.externalInputCurrent(),
      reducedMotion: (): boolean => host.reduceMotion(),
      ready: (): boolean => host.sessionStatus().phase === 'ready',
      sessionLaunchActive: (): boolean => host.overlayState().sessionLaunch !== undefined,
      bookTitle: (): string => host.bookTitle(),
      currentChapter: (): ReadingSessionChapter | undefined => host.measuredPage().chapter,
      viewportStart: (): number | undefined => extras.currentReadingViewportStart(),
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
      openSourcePicker: (focusId?: string): void => extras.onSwitchSource(focusId),
    },
    settlementDeferred: {
      controlMinimum: (): ReaderDeferredControlMinimum | undefined => host.controlGeometry().minimum.deferred,
      clearControlMinimum: (): void => host.controlGeometry().minimum.clearDeferred(),
      admitControlMinimum: (minimum: ReaderDeferredControlMinimum): void =>
        host.controlGeometry().admit(minimum.candidates, minimum.identity),
      exit: (): void => host.readingProgress().beginExit(),
      requestedChapterChanged: (): void => extras.onRequestedChapterChanged(),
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
  host: ReadingExperiencePortHost,
  extras: ReadingExperienceSceneExtras,
): ReaderBookmarkInteractionPorts {
  return {
    scope: (): ReaderBookmarkScope => ({
      sourceId: host.sourceId(), bookId: host.bookId(), lifecycle: host.mountHost().lifecycleToken,
      selection: host.chapterSelectionToken(), mounted: host.sessionStatus().mounted, exitRequested: host.sessionStatus().exitRequested,
    }),
    pointer: (): ReaderBookmarkPointer => ({
      epoch: host.turnRuntime().input.pointerEpoch, inputRevision: host.pageTurnProjection().pageTurnInputRevision,
    }),
    viewport: (): ReaderBookmarkViewport | undefined => extras.currentBookmarkViewport(),
    chapter: (): ReadingSessionChapter | undefined => host.measuredPage().chapter,
    layoutMap: (): ReadingSurfaceLayoutMap | undefined => host.measuredPage().chapterLayoutMap,
    directory: (): LocalReadingTocEntry[] => host.directoryOps().entries(),
    recovery: (): ReadingDirectoryRecovery => host.bookmarkRecovery(),
    dispatch: (request: ReaderPageBookmarkToggleRequest): void => extras.onTogglePageBookmark(request),
    interactionEnabled: (): boolean => host.controlInteraction().isReaderPageInteractionEnabled(),
    canTurnPage: (): boolean => host.turnRuntime().canTurnPage(),
    tapOnlyInput: (): boolean => host.turnRuntime().tapOnlyInput(),
    yieldSpeculativePage: (): void => {
      if (host.measuredPage().adjacentMeasurementContext !== undefined && host.controlInteraction().isReaderPageInteractionEnabled() &&
        !host.turnRuntime().tapOnlyInput()) host.turnRuntime().preparation.suspend();
    },
    finishGesture: (finish: ReaderBookmarkGestureFinish): void => extras.finishBookmarkGestureInArena(finish),
    pageTurnDisplaced: (): boolean =>
      host.pageTurnProjection().pageTurnOffsetX !== 0 || host.pageTurnProjection().pageTurnDirection !== undefined,
    uiContext: (): UIContext => host.uiContext(),
    layout: (): ReaderReadingLayoutSnapshot => host.readingViewport().readingLayout(),
    geometry: (): ReaderPageGeometryHost => host.readingViewport().geometry,
    chrome: (): ReaderBookmarkChrome => ({
      settings: host.chromeState().readerSettingsSnapshot,
      bookTitle: host.bookTitle(), clockText: host.chromeState().pageChromeClockText,
    }),
    theme: (): ReaderAppearanceTheme => host.readingViewport().visibleReadingAppearance().activeTheme,
    reduceMotion: (): boolean => host.reduceMotion(),
    feedbackCurrent: (): boolean =>
      host.mountHost().isSessionActive(host.mountHost().lifecycleToken) && host.appForeground() && host.windowChromeActive(),
    projection: (): ReaderBookmarkRenderProjection => host.pageTurnProjection(),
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

export function buildPageChromeAdapters(host: ReadingExperiencePortHost): PageChromeAdaptersBundle {
  return {
    document: {
      measured: (): ReaderMeasuredPagePublication => host.measuredPage(),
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
      toc: (): LocalReadingTocEntry[] => host.documentIndex().readingTocEntries(),
      tocEntryAt: (chapter: number): LocalReadingTocEntry | undefined => host.documentIndex().tocEntryAt(chapter),
      readablePosition: (chapter: number): number => host.documentIndex().readableChapterPosition(chapter),
      adjacentChapter: (chapter: number): number | undefined => host.documentIndex().adjacentChapterIndex(chapter, 1),
      chapterInWindow: (chapter: number): ReadingSessionChapter | undefined => host.chapterWindow().get(chapter),
      metrics: (): LocalReadingContentMetrics | undefined => host.sessionStatus().contentMetrics,
      metricsPercent: (metrics: LocalReadingContentMetrics, chapter: number, scalar: number): number =>
        host.acquisition().metricsPercent(metrics, chapter, scalar),
    },
    view: {
      sourceId: (): string => host.sourceId(),
      bookId: (): string => host.bookId(),
      bookTitle: (): string => host.bookTitle(),
      sessionActive: (lifecycle: number): boolean => host.mountHost().isSessionActive(lifecycle),
      settlement: (): ReaderPageTurnSettlementHost => host.turnRuntime().settlement,
      bookmark: (): ReaderBookmarkInteractionHost => host.readerBookmark(),
      chrome: (): ReadingChromeRenderSnapshot => host.chromeState(),
      projection: (): ReadingPageTurnRenderSnapshot => host.pageTurnProjection(),
      layout: (): ReaderReadingLayoutSnapshot => host.readingViewport().readingLayout(),
      layoutSignature: (): string => host.documentIndex().paginationLayoutSignature(),
      visibleAppearance: (): ReaderAppearanceSnapshot => host.readingViewport().visibleReadingAppearance(),
      appearanceAtPage: (page: PhysicalReadingPage): ReaderAppearanceSnapshot => host.readingViewport().pageReadingAppearance(page),
      continuousChrome: (): ReaderPageChromeSnapshot | undefined => host.surface().hasContinuousRenderContent() ?
        host.surface().continuousPageChromeSnapshot(host.pageTurnProjection().continuousRenderRevision,
          host.chromeState().continuousChromeProgressText) : undefined,
      launchInProgress: (): boolean => host.overlayState().sessionLaunch !== undefined,
      capsuleVisible: (): boolean => host.auxiliarySession().shouldShowSessionCapsule(),
      capsuleWidth: (): number => host.auxiliarySession().activeSessionCapsuleWidth(),
      capsuleHeight: (): number => host.auxiliarySession().activeSessionCapsuleHeight(),
    },
    effects: {
      publishClock: (text: string): void => host.publishChromeState({ pageChromeClockText: text }),
      advanceRenderRevision: (): void =>
        host.publishPageTurnProjection({ pageTurnRenderRevision: host.pageTurnProjection().pageTurnRenderRevision + 1 }),
      scheduleTextures: (): void => host.turnRuntime().presentation.texture.schedule(),
      flushReadingImagePixels: (): void => host.imageResidency().flushDeferredReadingImagePixels(),
      clearCapsuleFreeze: (): void => host.turnRuntime().input.clearCapsule(),
      flushCapsuleMeasurement: (): void => host.auxiliarySession().flushCapsuleMeasurement(),
    },
  };
}

export function buildChapterPresentationAdapters(
  host: ReadingExperiencePortHost,
  extras: ReadingExperienceSceneExtras,
): ChapterPresentationAdaptersBundle {
  return {
    lifetime: {
      scope: (): ReaderReadingChapterPresentationScope => ({
        lifecycleToken: host.mountHost().lifecycleToken, selectionToken: host.chapterSelectionToken(),
      }),
      selectionActive: (lifecycle: number, selection: number): boolean => host.mountHost().isSelectionActive(lifecycle, selection),
      mounted: (): boolean => host.sessionStatus().mounted,
      exiting: (): boolean => host.sessionStatus().exitRequested,
    },
    view: {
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
    },
    speech: {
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
    },
    ready: {
      current: (page: PhysicalReadingPage, chapter: ReadingSessionChapter, selection: number, lifecycle: number): boolean =>
        host.sessionStatus().phase === 'ready' && host.routeSelection().isStableVisiblePageOwner(page, chapter, selection, lifecycle),
      resolveImages: (chapter: ReadingSessionChapter, page: PhysicalReadingPage): void =>
        host.imageResidency().resolvePageImagePixels(chapter, page.fragments),
      traceReady: (lifecycle: number): void => host.traceInitialReadingPhase('ready-deliver', lifecycle),
      scheduleCatalog: (): void => host.mountHost().hydration.scheduleCatalog(),
      settlePresentationRecovery: (): void => host.recovery().settle('presentation'),
      onReadingReady: (chapter: number): void => extras.onReadingReady(chapter),
      observePrefetch: (): void => host.playback().reportPrefetch(),
      prepareCatalogNearEnd: (): void => host.mountHost().prepareRemoteCatalogNearEnd(),
      clearTtsPositioning: (): void => host.playback().clearTtsPositioning(),
      scheduleTtsFollowResume: (): void => host.playback().scheduleTtsFollow(),
      scheduleTtsWarmup: (): void => host.speech().scheduleTtsPresentationWarmup(),
    },
  };
}

export function buildViewportAdapters(
  host: ReadingExperiencePortHost,
  extras: ReadingExperienceSceneExtras,
): ViewportAdaptersBundle {
  return {
    view: {
      scope: (): ReaderReadingViewportScope => ({ sourceId: host.sourceId(), bookId: host.bookId() }),
      chrome: (): ReadingChromeRenderSnapshot => host.chromeState(),
      projection: (): ReadingPageTurnRenderSnapshot => host.pageTurnProjection(),
      phase: (): ReadingPhase => host.sessionStatus().phase,
      lifecycle: (): number => host.mountHost().lifecycleToken,
      expanded: (): boolean => host.expandedLayout(),
      paneWidth: (): number => extras.paneWidthHint(),
      paneHeight: (): number => extras.paneHeightHint(),
      bookTitle: (): string => host.bookTitle(),
      context: (): UIContext => host.uiContext(),
      observeWindowMetrics: (): void => { host.readerWindowMetricsRevision(); },
      paginationSignature: (): string => host.documentIndex().paginationLayoutSignature(),
      hasCurrentChapter: (): boolean => host.routeSelection().hasCurrentMaterializedChapter(),
    },
    effects: {
      measured: (): ReaderMeasuredPagePublication => host.measuredPage(),
      runtime: (): ReaderPageTurnRuntimeHost => host.turnRuntime(),
      surface: (): ReaderReadingSurfaceHost => host.surface(),
      preferences: (): ReaderReadingPreferencesHost => host.preferences(),
      auxiliary: (): ReaderAuxiliarySessionHost => host.auxiliarySession(),
      publishChrome: (update: ReadingChromeRenderUpdate): void => host.publishChromeState(update),
      publishTurn: (update: ReadingPageTurnRenderUpdate): void => host.publishPageTurnProjection(update),
    },
  };
}

export function buildImageAdapters(host: ReadingExperiencePortHost): ImageAdaptersBundle {
  return {
    owners: {
      measured: host.measuredPage(), mount: host.mountHost(), surface: host.surface(), window: host.chapterWindow(),
      turn: host.turnRuntime().settlement, turnPresentation: host.turnRuntime().presentation,
      directory: host.directoryOps(), recovery: host.recovery(),
    },
    view: {
      scope: (): ReaderReadingImageScope => ({ sourceId: host.sourceId(), bookId: host.bookId(), selection: host.chapterSelectionToken() }),
      continuous: (): boolean => host.chromeState().readerSettingsSnapshot.navigationMode === 'continuous',
      turnIdle: (): boolean => host.turnRuntime().inputPhase() === 'idle',
      chromeFrozen: (): boolean => host.pageChrome().frozen(),
      visibleFragments: (): ReadingSurfacePageFragment[] => host.pageTurnProjection().visibleFragments,
      readyPage: (): PhysicalReadingPage | undefined => host.chapterPresentation().readyPage,
      retainedChapter: (): ReadingSessionChapter | undefined => host.chapterPresentation().retainedChapterFrame()?.context.chapter,
      retainWindow: (): void => host.documentIndex().retainCurrentChapterWindow(),
      publishVisibleFragments: (fragments: ReadingSurfacePageFragment[]): void => host.publishPageTurnProjection({ visibleFragments: fragments }),
      publishContinuousRevision: (): void =>
        host.publishPageTurnProjection({ continuousRenderRevision: host.pageTurnProjection().continuousRenderRevision + 1 }),
      publishPageTurnRevision: (): void =>
        host.publishPageTurnProjection({ pageTurnRenderRevision: host.pageTurnProjection().pageTurnRenderRevision + 1 }),
    },
  };
}

export function buildInputDeviceAdapters(
  host: ReadingExperiencePortHost,
  extras: ReadingExperienceSceneExtras,
): InputDeviceAdaptersBundle {
  return {
    actors: {
      sourceSwitch: host.sourceSwitchOverlay(), chapterPresentation: host.chapterPresentation(),
      geometry: host.controlGeometry(), recovery: host.recovery(), selection: extras.textSelectionActivity(),
      progress: host.readingProgress(), turn: host.turnRuntime(), control: host.controlDirectory(), directory: host.directoryOps(),
      mount: host.mountHost(), playback: host.playback(), surface: host.surface(),
    },
    view: {
      session: (): ReadingSessionRenderSnapshot => host.sessionStatus(),
      overlay: (): ReadingOverlayRenderSnapshot => host.overlayState(),
      projection: (): ReadingPageTurnRenderSnapshot => host.pageTurnProjection(),
      chrome: (): ReadingChromeRenderSnapshot => host.chromeState(),
      foreground: (): boolean => host.appForeground(),
      settings: (): ReaderSmartGestureSettings => extras.smartGestureSettings(),
      windowActive: (): boolean => host.windowChromeActive(),
      windowOverlay: (): boolean => host.windowChromeOverlayActive(),
      identityCurrent: (): boolean => host.isReaderIdentityCurrent(),
      context: (): UIContext => host.uiContext(),
      readerInputCurrent: (): boolean => host.controlInteraction().readerInputIsCurrent(),
      pageInputCurrent: (): boolean => host.controlInteraction().isReaderPageInteractionEnabled(),
      controlVisible: (): boolean => host.controlInteraction().controlVisible(),
      controlObscured: (): boolean => host.controlObscured(),
      interactionBlocked: (): boolean => host.interactionBlocked(),
      sourceSwitchVisible: (): boolean => extras.sourceSwitchPresentationVisible(),
      sourceSwitchFailure: (): string => host.sourceSwitchFailureMessage(),
      sourceSwitchRollingBack: (): boolean => extras.sourceSwitchRollbackInFlight(),
      openControl: (shortcut?: 'search' | 'directory'): void => host.controlInteraction().openReaderControl(undefined, shortcut),
    },
  };
}

export function buildDocumentAndRouteAdapters(
  host: ReadingExperiencePortHost,
): DocumentAndRouteAdaptersBundle {
  return {
    documentIndexView: {
      identity: (): ReaderReadingDocumentIdentity => ({ sourceId: host.sourceId(), bookId: host.bookId() }),
      appearance: (): ReaderAppearanceSnapshot => host.chromeState().appearanceSnapshot,
      toc: (): LocalReadingTocEntry[] => host.chromeState().tocEntries,
    },
    routeActors: {
      mount: (): ReaderReadingMountHost => host.mountHost(),
      directory: (): ReaderControlDirectoryOperationsHost => host.directoryOps(),
      chapter: (): ReaderReadingChapterPresentationHost => host.chapterPresentation(),
      acquisition: (): ReaderReadingChapterAcquisitionHost => host.acquisition(),
      measured: (): ReaderMeasuredPagePublication => host.measuredPage(),
      firstPage: (): ReaderReadingMeasurementAdmissionHost => host.firstPageAdmission(),
      turn: (): ReaderPageTurnRuntimeHost => host.turnRuntime(),
      control: (): ReaderReadingControlInteractionHost => host.controlInteraction(),
      speech: (): ReaderReadingSpeechHost => host.speech(),
      playback: (): ReaderReadingPlaybackFlowHost => host.playback(),
      surface: (): ReaderReadingSurfaceHost => host.surface(),
      progress: (): ReaderReadingProgressHost => host.readingProgress(),
    },
    routeView: {
      mounted: (): boolean => host.sessionStatus().mounted,
      exiting: (): boolean => host.sessionStatus().exitRequested,
      failed: (): boolean => host.sessionStatus().phase === 'failed',
      selection: (): number => host.chapterSelectionToken(),
      advanceSelection: (): void => { host.advanceChapterSelectionToken(); },
      settlementActive: (): boolean => host.pageTurnProjection().pageTurnSettlementActive,
      controlOpenRevision: (): number => host.chromeState().controlOpenRevision,
      publishLoadingChapter: (chapter: number): void => host.publishSessionStatus({ loadingChapterIndex: { value: chapter } }),
      publishVisibleFragments: (fragments: ReadingSurfacePageFragment[]): void => host.publishPageTurnProjection({ visibleFragments: fragments }),
      publishChapterTitle: (title: string): void => host.publishChromeState({ chapterTitle: title }),
      publishShowChapterTitle: (show: boolean): void => host.publishChromeState({ showChapterTitle: show }),
      publishReady: (): void => host.publishPresentationPhase('ready'),
    },
  };
}

export function buildMountAndMountedSceneAdapters(
  host: ReadingExperiencePortHost,
  extras: ReadingExperienceSceneExtras,
): MountAndMountedSceneAdaptersBundle {
  const readingStageActors: ReaderReadingStageActors = {
    surface: host.surface(), bookmark: host.readerBookmark(), input: host.turnRuntime().input, turn: host.turnRuntime().presentation,
    preparation: (): ReaderPageTurnPreparationHost => host.turnRuntime().preparation,
    releaseDeferredPointer: (): void => host.turnRuntime().pageTurn.releaseDeferredPointer(),
    framePresented: (revision: number): void => {
      host.turnRuntime().presentation.onFrameScheduled(revision);
      host.sourceSwitchOverlay().pagePresented(revision);
    },
    openControl: (origin: 'continuous-tap' | 'paged-tap'): void => host.controlInteraction().openReaderControl(origin),
    manualInteraction: (): void => host.playback().manualInteraction(),
    gestureDecision: (decision: ReaderPageGestureDecision): ReaderPageGestureDecision => extras.onReaderPageGestureDecision(decision),
    interactionEnabled: (): boolean => host.controlInteraction().isReaderPageInteractionEnabled(),
    textSelectionEnabled: (): boolean => extras.inputDevices().textSelectionEnabled(),
    inputRevision: (): number => host.pageTurnProjection().pageTurnInputRevision,
    tapOnly: (): boolean => host.turnRuntime().tapOnlyInput(),
    currentPage: (): ReaderPageTurnRenderPage => host.pageChrome().currentPage(),
    neighbourPage: (direction: ReaderPageTurnDirection): ReaderPageTurnRenderPage | undefined => host.pageChrome().preparedPage(direction),
    selectionActivity: (owner: string, active: boolean): void =>
      host.surface().admitTextSelectionActivity(extras.textSelectionActivity(), owner, active),
    quoteCard: extras.quoteCardAction(),
  };
  return {
    nativeMountActors: {
      preferences: host.preferences(), controlDirectory: host.controlDirectory(), controlVerification: host.controlVerification(),
      controlGeometry: host.controlGeometry(), directory: host.directoryOps(), turn: host.turnRuntime().presentation,
      settlement: host.turnRuntime().settlement, preparation: host.turnRuntime().preparation, measured: host.measuredPage(),
      surface: host.surface(), pageChrome: host.pageChrome(), chapterPresentation: host.chapterPresentation(),
      acquisition: host.acquisition(), speech: host.speech(), recovery: host.recovery(), bookmark: host.readerBookmark(),
      autoPage: host.playback().auto, auxiliary: host.auxiliarySession(), contentMutation: host.contentMutation(),
      producers: host.progressProducers(), record: host.readingRecordHost(), images: host.imageResidency(),
      smartGesture: extras.inputDevices().native, sourceSwitch: host.sourceSwitchOverlay(),
      brightness: extras.brightnessSession(), search: host.quickSearchPublication(), replace: host.replacePanel(),
    },
    nativeMountView: {
      registerExit: (): (() => void) | undefined => extras.registerExit(),
      admitInitialWindowGeometry: (): void => host.readingViewport().admitInitialWindowGeometry(),
      controlInputBoundaryChanged: (): void => extras.onControlInputBoundaryChanged(),
      publishBookTurnCapability: (): void => host.publishPageTurnProjection({ bookTurnRuntimeFailed: false }),
      hideNativeTurnSurface: (): void => host.publishPageTurnProjection({ bookTurnSurfaceOpacity: 0 }),
      bindScreenLockObservation: (): void => {
        extras.setScreenLockObserver((locked: boolean): void => {
          extras.setReadingPrefetchScreenLocked(locked);
          host.playback().reportPrefetch();
        });
      },
      invalidatePageTurnRuntime: (disposeTextures: boolean): void => host.turnRuntime().invalidate(disposeTextures),
      windowLayout: (): ReadingWindowLayoutInput => host.readingViewport().windowMetricsLayoutInput(),
      clearExitRequest: (): void => host.publishSessionStatus({ exitRequested: false }),
      windowChromeActive: (): boolean => host.windowChromeActive(),
      clearLoadingChapter: (): void => host.publishSessionStatus({ loadingChapterIndex: { value: undefined } }),
      retirePrefetch: (): void => host.playback().reportPrefetch(false, false, true),
    },
    readingStageActors,
    mountedSceneActors: {
      stage: readingStageActors, surface: host.surface(), viewport: host.readingViewport(), input: extras.inputDevices(),
      controls: host.controlInteraction(), controlDirectory: host.controlDirectory(), controlGeometry: host.controlGeometry(),
      playback: host.playback(), chapterPresentation: host.chapterPresentation(), pageChrome: host.pageChrome(),
      sourceSwitch: host.sourceSwitchOverlay(), bookmark: host.readerBookmark(), turn: host.turnRuntime(), recovery: host.recovery(),
      capsule: host.auxiliarySession(), preferences: host.preferences(), speech: host.speech(), mount: host.mountHost(),
      progress: host.readingProgress(), measured: host.measuredPage(),
    },
    mountedSceneView: {
      bookTurnSurfaceId: extras.bookTurnComponentId,
      controlFrame: (): ReaderNativeControlFrameInput => extras.controlFrameInput(),
      controlIntent: (): ReaderControlIntentHandler => extras.controlPanelIntent(),
      sessionLaunchMaterial: (): ReaderCustomSurfacePaint => extras.sessionLaunchMaterial(),
      preferenceModule: (): string => host.readerPreferenceModule(),
      loadingTitle: (): string => extras.loadingChapterTitle(),
      scheme: (): string => host.readerAppScheme(),
      reduceMotion: (): boolean => host.reduceMotion(),
      windowChromeActive: (): boolean => host.windowChromeActive(),
      sourceSwitchFailure: (): string => host.sourceSwitchFailureMessage(),
      sourceSwitchScope: (): number => extras.sourceSwitchScopeId(),
      sourceSwitchVisible: (): boolean => extras.sourceSwitchPresentationVisible(),
      sourceSwitchRollingBack: (): boolean => extras.sourceSwitchRollbackInFlight(),
      sourceSwitchTransaction: (): string | undefined => host.sourceSwitchTransactionId(),
      dismissSourceSwitchFailure: (scope: number): void => extras.onDismissSourceSwitchFailure(scope),
      retrySourceSwitch: (scope: number): void => extras.onRetryFailedSourceSwitch(scope),
      switchSource: (focus?: string): void => extras.onSwitchSource(focus),
      selection: (): number => host.chapterSelectionToken(),
      windowMetricsRevision: (): number => host.readerWindowMetricsRevision(),
      bookmarkRecovery: (): ReadingDirectoryRecovery => host.bookmarkRecovery(),
      smartGesturesEnabled: (): boolean => extras.smartGestureSettings().enabled,
      controlObscured: (): boolean => host.controlObscured(),
      expanded: (): boolean => host.expandedLayout(),
      foreground: (): boolean => host.appForeground(),
      sourceName: (): string => extras.sourceName(),
      sourceId: (): string => host.sourceId(),
      bookId: (): string => host.bookId(),
    },
  };
}
