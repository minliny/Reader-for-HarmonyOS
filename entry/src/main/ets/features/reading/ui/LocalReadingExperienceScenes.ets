import type { ReadingAuxiliaryFlowBridge } from '../application/ReadingAuxiliaryFlowBridge';
import type { ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import type { PhysicalReadingPage } from '../presentation/ReadingPhysicalPageModels';
import type {
  ReaderBookmarkChrome, ReaderBookmarkGestureFinish, ReaderBookmarkInteractionPorts, ReaderBookmarkPointer,
  ReaderBookmarkProjectionUpdate, ReaderBookmarkScope, ReaderBookmarkViewport,
} from './ReaderBookmarkInteractionHost';
import type { ReaderNativeControlFrameInput } from './ReaderControlDirectoryHost';
import type {
  ReaderControlGeometryEffects, ReaderControlGeometryPublication, ReaderControlGeometryScene,
} from './ReaderControlGeometryHost';
import type { ReaderPageGeometryHost } from './ReaderPageGeometryHost';
import type { ReaderPageTurnInputHost } from './ReaderPageTurnInputHost';
import type { ReaderPageTurnPreparationHost } from './ReaderPageTurnRuntimeHost';
import type { ReaderPageTurnDeferredEffects, ReaderPageTurnSettlementHost } from './ReaderPageTurnSettlementHost';
import {
  ReaderReadingChapterPresentationHost, type ReaderReadingChapterPresentationScope,
} from './ReaderReadingChapterPresentationHost';
import type {
  ReaderReadingControlInteractionActors, ReaderReadingControlInteractionEffects,
  ReaderReadingControlInteractionScene, ReaderReadingControlInteractionView,
} from './ReaderReadingControlInteractionHost';
import {
  ReaderReadingImageResidencyHost, type ReaderReadingImageScope,
} from './ReaderReadingImageResidencyHost';
import type {
  ReaderMountedEntryScene, ReaderReadingNativeMountActors, ReaderReadingNativeMountView,
} from './ReaderReadingMountHost';
import {
  ReaderReadingPageChromeHost, type ReaderContinuousChromeCatalogWitness, type ReaderRetainedChapterFrame,
} from './ReaderReadingPageChromeHost';
import { ReaderReadingPlaybackFlowHost } from './ReaderReadingPlaybackFlowHost';
import {
  readerNativeReadingRecovery, type ReaderReadingRecoveryHost, type ReaderReadingRecoveryScope,
} from './ReaderReadingRecoveryHost';
import {
  ReaderReadingInputDevices, type ReaderMountedReadingSceneActors, type ReaderMountedReadingSceneView,
} from './ReaderReadingSurfaceHost';
import type { ReaderBookmarkAnchorRequest } from '../presentation/ReaderBookmarkAnchorRequest';
import type { ReaderDeferredChapterSelection } from '../presentation/ReaderChapterSelectionOwner';
import type { ReaderPageBookmarkToggleRequest } from '../presentation/ReaderDirectoryMarkerState';
import type { ReaderPageChromeSnapshot } from '../presentation/ReaderPageChromeModel';
import type {
  PreparedReaderPageTurn, ReaderMaterializedChapterContext, ReaderRetainedPresentation,
} from '../presentation/ReaderPagePresentationModels';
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
import type { ReaderControlLayoutSnapshot, ReaderReadingLayoutSnapshot } from './ReaderLayoutGeometry';
import type { ReaderFirstPageSurfacePublication } from './ReaderMeasuredPagePublication';
import type { ReaderPageGestureDecision } from './ReaderPageGestureState';
import type { ReaderSessionCapsuleType } from './ReaderSessionCapsuleModel';
import type { ReaderSessionLaunchTransaction } from './ReaderSessionLaunchController';
import type { ReaderTtsFollowLease, ReaderTtsFollowScope, ReaderTtsFollowTarget } from './ReaderTtsPageFollow';
import type { ReadingSurfacePageFragment } from './ReadingSurface';
import type { ReaderCustomSurfacePaint } from '../../../common/HarmonyCapabilityPolicy';
import type { LocalReadingContentMetrics, LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { ReaderAppearanceFontSlot, ReaderAppearanceSnapshot, ReaderAppearanceTheme } from '../application/ReaderAppearanceState';
import type { ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import type { ReaderTextSelectionActivity } from '../application/ReaderKeyboardShortcuts';
import type { ReaderQuoteCardAction } from '../application/ReaderShareActions';
import type { ReaderSmartGestureSettings } from '../application/ReaderSmartGesturePolicy';
import type { ReaderNavigationMode, ReaderSettingsSnapshot } from '../../../common/reading/ReaderSettingsState';
import type { ReadingChapterWindow, ReadingSessionChapter } from '../application/ReadingChapterWindow';
import type { ReadingCommit } from '../application/ReadingCommit';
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
  host: ReadingExperiencePortHost,
  extras: ReadingExperienceSceneExtras,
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
    hideControlForAutomaticCapsule: (): void => extras.hideControlForStaticSessionCapsule('autoPage'),
  }, {
    listening: extras.readingPrefetchListening,
    identityCurrent: host.isReaderIdentityCurrent,
    screenLocked: extras.readingPrefetchScreenLocked,
    committed: (): ReadingCommit | undefined => host.exitProgress().committed,
    publish: extras.publishPrefetchActivity,
  }, {
    syncSmartGesture: (): void => extras.inputDevices().sync(),
    applyWindowPolicy: (): void => host.preferences().applyWindowPolicyForChromeOwner(),
    retireSourceSwitchOverlay: (): void => host.sourceSwitchOverlay().retire(),
    controlInputBoundaryChanged: extras.onControlInputBoundaryChanged,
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
    beginDuration: host.beginReadingRecordClock,
    retireRecovery: (): void => host.recovery().retire(),
    rearmScreenAwake: (): void => host.preferences().rearmScreenAwake(),
  });
}

export function buildMountedEntryScene(
  host: ReadingExperiencePortHost,
  extras: ReadingExperienceSceneExtras,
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
    retainedEntry: extras.entryPresentationProvider,
    bookmarkPosition: (bookmark: ReaderBookmarkAnchorRequest): RemoteReadingPositionContext | undefined =>
      extras.bookmarkPositionForScope(bookmark.positionScope, bookmark.chapterIndex, bookmark.chapterOffset, bookmark.directoryTargetProof),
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
    resumePaging: extras.resumeAfterCatalogChange,
  };
}

export function createReadingRecovery(
  host: ReadingExperiencePortHost,
  extras: ReadingExperienceSceneExtras,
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
    scope: extras.readingSessionScope,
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
    reportFailure: extras.onReadingFailure,
  }, {
    current: host.bookmarkRecovery,
    reconcileBookmarks: extras.onReconcileBookmarks,
    continueBookmarks: extras.onContinueBookmarks,
    reconcileOffline: extras.onReconcileOffline,
    continueOffline: extras.onContinueOffline,
  }, {
    presentationVisible: extras.sourceSwitchPresentationVisible,
    rollbackInFlight: extras.sourceSwitchRollbackInFlight,
    scopeId: extras.sourceSwitchScopeId,
    transactionId: host.sourceSwitchTransactionId,
    rollback: extras.onRollbackReaderTarget,
  });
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
      scope: extras.controlScope,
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
  host: ReadingExperiencePortHost,
  extras: ReadingExperienceSceneExtras,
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
      brightness: extras.brightnessSession,
      replace: host.replacePanel(),
      search: host.quickSearchPublication(),
    },
    scene: {
      scope: extras.controlScope,
      mounted: (): boolean => host.sessionStatus().mounted,
      exiting: (): boolean => host.sessionStatus().exitRequested,
      foreground: host.appForeground,
      windowChromeActive: host.windowChromeActive,
      windowChromeOverlayActive: host.windowChromeOverlayActive,
      controlObscured: host.controlObscured,
      interactionBlocked: host.interactionBlocked,
      readerIdentityCurrent: host.isReaderIdentityCurrent,
      externalInputCurrent: extras.externalInputCurrent,
      reducedMotion: host.reduceMotion,
      ready: (): boolean => host.sessionStatus().phase === 'ready',
      sessionLaunchActive: (): boolean => host.overlayState().sessionLaunch !== undefined,
      bookTitle: host.bookTitle,
      currentChapter: (): ReadingSessionChapter | undefined => host.measuredPage().chapter,
      viewportStart: extras.currentReadingViewportStart,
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
      openSourcePicker: extras.onSwitchSource,
    },
    settlementDeferred: {
      controlMinimum: (): ReaderDeferredControlMinimum | undefined => host.controlGeometry().minimum.deferred,
      clearControlMinimum: (): void => host.controlGeometry().minimum.clearDeferred(),
      admitControlMinimum: (minimum: ReaderDeferredControlMinimum): void =>
        host.controlGeometry().admit(minimum.candidates, minimum.identity),
      exit: (): void => host.readingProgress().beginExit(),
      requestedChapterChanged: extras.onRequestedChapterChanged,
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
    viewport: extras.currentBookmarkViewport,
    chapter: (): ReadingSessionChapter | undefined => host.measuredPage().chapter,
    layoutMap: (): ReadingSurfaceLayoutMap | undefined => host.measuredPage().chapterLayoutMap,
    directory: (): LocalReadingTocEntry[] => host.directoryOps().entries(),
    recovery: host.bookmarkRecovery,
    dispatch: extras.onTogglePageBookmark,
    interactionEnabled: (): boolean => host.controlInteraction().isReaderPageInteractionEnabled(),
    canTurnPage: (): boolean => host.turnRuntime().canTurnPage(),
    tapOnlyInput: (): boolean => host.turnRuntime().tapOnlyInput(),
    yieldSpeculativePage: (): void => {
      if (host.measuredPage().adjacentMeasurementContext !== undefined && host.controlInteraction().isReaderPageInteractionEnabled() &&
        !host.turnRuntime().tapOnlyInput()) host.turnRuntime().preparation.suspend();
    },
    finishGesture: extras.finishBookmarkGestureInArena,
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
  host: ReadingExperiencePortHost,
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
  host: ReadingExperiencePortHost,
  extras: ReadingExperienceSceneExtras,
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
    onReadingReady: extras.onReadingReady,
    observePrefetch: (): void => host.playback().reportPrefetch(),
    prepareCatalogNearEnd: (): void => host.mountHost().prepareRemoteCatalogNearEnd(),
    clearTtsPositioning: (): void => host.playback().clearTtsPositioning(),
    scheduleTtsFollowResume: (): void => host.playback().scheduleTtsFollow(),
    scheduleTtsWarmup: (): void => host.speech().scheduleTtsPresentationWarmup(),
  });
}

export function createImageResidency(
  host: ReadingExperiencePortHost,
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
  host: ReadingExperiencePortHost,
  extras: ReadingExperienceSceneExtras,
): ReaderReadingInputDevices {
  return new ReaderReadingInputDevices({
    sourceSwitch: host.sourceSwitchOverlay(), chapterPresentation: host.chapterPresentation(),
    geometry: host.controlGeometry(), recovery: host.recovery(), selection: extras.textSelectionActivity(),
    progress: host.readingProgress(), turn: host.turnRuntime(), control: host.controlDirectory(), directory: host.directoryOps(),
    mount: host.mountHost(), playback: host.playback(), surface: host.surface(),
  }, {
    session: host.sessionStatus,
    overlay: host.overlayState,
    projection: host.pageTurnProjection,
    chrome: host.chromeState,
    foreground: host.appForeground,
    settings: extras.smartGestureSettings,
    windowActive: host.windowChromeActive,
    windowOverlay: host.windowChromeOverlayActive,
    identityCurrent: host.isReaderIdentityCurrent,
    context: host.uiContext,
    readerInputCurrent: (): boolean => host.controlInteraction().readerInputIsCurrent(),
    pageInputCurrent: (): boolean => host.controlInteraction().isReaderPageInteractionEnabled(),
    controlVisible: (): boolean => host.controlInteraction().controlVisible(),
    controlObscured: host.controlObscured,
    interactionBlocked: host.interactionBlocked,
    sourceSwitchVisible: extras.sourceSwitchPresentationVisible,
    sourceSwitchFailure: host.sourceSwitchFailureMessage,
    sourceSwitchRollingBack: extras.sourceSwitchRollbackInFlight,
    openControl: (shortcut?: 'search' | 'directory'): void => host.controlInteraction().openReaderControl(undefined, shortcut),
  });
}

export function buildMountAndMountedSceneAdapters(
  host: ReadingExperiencePortHost,
  extras: ReadingExperienceSceneExtras,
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
      smartGesture: extras.inputDevices().native, sourceSwitch: host.sourceSwitchOverlay(),
      brightness: extras.brightnessSession(), search: host.quickSearchPublication(), replace: host.replacePanel(),
    },
    nativeMountView: {
      registerExit: extras.registerExit,
      admitInitialWindowGeometry: (): void => host.readingViewport().admitInitialWindowGeometry(),
      controlInputBoundaryChanged: extras.onControlInputBoundaryChanged,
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
      windowChromeActive: host.windowChromeActive,
      clearLoadingChapter: (): void => host.publishSessionStatus({ loadingChapterIndex: { value: undefined } }),
      retirePrefetch: (): void => host.playback().reportPrefetch(false, false, true),
    },
    mountedSceneActors: {
      surface: host.surface(), viewport: host.readingViewport(), input: extras.inputDevices(),
      controls: host.controlInteraction(), controlDirectory: host.controlDirectory(), controlGeometry: host.controlGeometry(),
      playback: host.playback(), chapterPresentation: host.chapterPresentation(), pageChrome: host.pageChrome(),
      sourceSwitch: host.sourceSwitchOverlay(), bookmark: host.readerBookmark(), turn: host.turnRuntime(), recovery: host.recovery(),
      capsule: host.auxiliarySession(), preferences: host.preferences(), speech: host.speech(), mount: host.mountHost(),
      progress: host.readingProgress(), measured: host.measuredPage(),
    },
    mountedSceneView: {
      bookTurnSurfaceId: extras.bookTurnComponentId,
      inputRevision: (): number => host.pageTurnProjection().pageTurnInputRevision,
      gestureDecision: extras.onReaderPageGestureDecision,
      selectionActivity: (owner: string, active: boolean): void =>
        host.surface().admitTextSelectionActivity(extras.textSelectionActivity(), owner, active),
      quoteCard: extras.quoteCardAction(),
      controlFrame: extras.controlFrameInput,
      controlIntent: extras.controlPanelIntent,
      sessionLaunchMaterial: extras.sessionLaunchMaterial,
      preferenceModule: host.readerPreferenceModule,
      loadingTitle: extras.loadingChapterTitle,
      scheme: host.readerAppScheme,
      reduceMotion: host.reduceMotion,
      windowChromeActive: host.windowChromeActive,
      sourceSwitchFailure: host.sourceSwitchFailureMessage,
      sourceSwitchScope: extras.sourceSwitchScopeId,
      sourceSwitchVisible: extras.sourceSwitchPresentationVisible,
      sourceSwitchRollingBack: extras.sourceSwitchRollbackInFlight,
      sourceSwitchTransaction: host.sourceSwitchTransactionId,
      dismissSourceSwitchFailure: extras.onDismissSourceSwitchFailure,
      retrySourceSwitch: extras.onRetryFailedSourceSwitch,
      switchSource: extras.onSwitchSource,
      selection: host.chapterSelectionToken,
      windowMetricsRevision: host.readerWindowMetricsRevision,
      bookmarkRecovery: host.bookmarkRecovery,
      smartGesturesEnabled: (): boolean => extras.smartGestureSettings().enabled,
      controlObscured: host.controlObscured,
      expanded: host.expandedLayout,
      foreground: host.appForeground,
      sourceName: extras.sourceName,
      sourceId: host.sourceId,
      bookId: host.bookId,
    },
  };
}
