import type { UIContext } from '@ohos.arkui.UIContext';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { RemoteReadingBookSeed, RemoteReadingSession } from '../../../common/reading/ReadingFlowTypes';
import type { RemoteReadingPositionContext, RemoteReadingPositionScope } from '../../../common/reading/RemoteReadingPositionMigration';
import type { ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import type { ReaderCustomSurfacePaint, ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import type { SourceSwitchCompletionPresentation } from '../../../common/SourceSwitchCompletionPresentation';
import type { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import type { ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import type { ReaderTextSelectionActivity } from '../application/ReaderKeyboardShortcuts';
import type {
  ReaderProgressProducerHost,
  ReadingExitProgressCoordinator,
} from '../application/ReadingProgressCoordinator';
import type { ReaderReadingRecordHost } from '../application/ReaderReadingRecordHost';
import type { ReaderQuoteCardAction } from '../application/ReaderShareActions';
import type { ReaderSmartGestureSettings } from '../application/ReaderSmartGesturePolicy';
import type { ReadingAuxiliaryFlowBridge } from '../application/ReadingAuxiliaryFlowBridge';
import type { ReaderDirectoryJumpProof } from '../application/ReaderDirectoryJumpProof';
import type { ReadingChapterWindow, ReadingSessionChapter } from '../application/ReadingChapterWindow';
import type { ReadingCommit } from '../application/ReadingCommit';
import type { ReadingInteractiveChapterPreparation } from '../application/ReadingInteractiveChapterPreparation';
import type { ReadingPrefetchActivity } from '../application/ReadingPrefetchHost';
import type { ReadingRecordGateway } from '../application/ReadingRecordGateway';
import type { RemoteReadingFailureKind } from '../../../common/reading/RemoteContentAdmission';
import type {
  ReaderBookIdentity,
  ReaderBookmarkAnchorRequest,
  ReaderDirectoryChapterStartBookmarkRequest,
  ReaderPageBookmarkToggleRequest,
} from '../presentation/ReaderBookmarkProjection';
import type { ReaderContentSearchPublication } from '../presentation/ReaderContentSearchPublication';
import type { ReaderControlReplacePanel } from '../presentation/ReaderControlReplacePanel';
import type { ReaderPageChromeSnapshot } from '../presentation/ReaderPageChromeModel';
import type { ReaderMaterializedChapterContext, ReaderRetainedPresentation } from '../presentation/ReaderPagePresentationModels';
import type { ReadingDirectoryRecovery } from '../presentation/ReadingDirectoryRecovery';
import type { PhysicalReadingPage } from '../presentation/ReadingPhysicalPageModels';
import type { ReaderAuxiliarySessionHost } from './ReaderAuxiliarySessionHost';
import type { ReaderBrightnessSession } from './ReaderBrightnessSession';
import type { ReaderChapterSessionController } from './ReaderChapterSessionController';
import type { ReaderControlDirectoryOperationsHost } from './ReaderControlDirectoryOperationsHost';
import type { ReaderControlDirectorySession } from './ReaderControlDirectoryHost';
import type { ReaderControlGeometryHost } from './ReaderControlLayout';
import type { ReaderPageChromeAndContinuousController } from './ReaderPageChromeAndContinuousController';
import type { ReaderPageGeometryHost } from './ReaderPageGeometryHost';
import type { ReaderPageTurnController } from './ReaderPageTurnController';
import type { ReaderPageTurnRenderPage } from './ReaderPageTurnStage';
import type { ReaderPaginationController } from './ReaderPaginationController';
import type { ReaderPlaybackAndControlController } from './ReaderPlaybackAndControlController';
import type { ReaderViewportAndPrefsController } from './ReaderViewportAndPrefsController';
import type { ReadingRenderState } from './ReadingRenderState';

export interface ReaderRetainedChapterFrame {
  readonly renderPage: ReaderPageTurnRenderPage;
  readonly page: PhysicalReadingPage;
  readonly context: ReaderMaterializedChapterContext;
  readonly continuousChrome?: ReaderPageChromeSnapshot;
}

export interface ReaderMeasuredFirstPage {
  readonly page: PhysicalReadingPage;
  readonly chapter: ReadingSessionChapter;
  readonly progress: number;
  readonly selectionToken: number;
  readonly lifecycleToken: number;
}

export interface ReaderBookmarkViewport {
  readonly startScalar: number;
  readonly endScalar: number;
}

export type ReaderBookmarkGestureFinish = 'stale' | 'rebound';

export interface ReadingSessionRoute {
  readonly sourceId: () => string;
  readonly bookId: () => string;
  readonly bookKind: () => string | undefined;
  readonly bookTitle: () => string;
  readonly bookAuthor: () => string;
  readonly bookCoverUrl: () => string;
  readonly sourceName: () => string;
  readonly totalChapters: () => number;
  readonly remoteSession: () => RemoteReadingSession | undefined;
  readonly remoteBookSeed: () => RemoteReadingBookSeed | undefined;
  readonly expandedLayout: () => boolean;
  readonly paneWidthHint: () => number;
  readonly paneHeightHint: () => number;
  readonly appForeground: () => boolean;
  readonly windowChromeActive: () => boolean;
  readonly windowChromeOverlayActive: () => boolean;
  readonly interactionBlocked: () => boolean;
  readonly controlObscured: () => boolean;
  readonly reduceMotion: () => boolean;
  readonly readerAppScheme: () => string;
  readonly launchNavigationPreferences: () => ReaderNavigationPreferences;
  readonly sessionLaunchMaterial: () => ReaderCustomSurfacePaint;
  readonly sharedAppearanceRevision: () => number;
  readonly readerWindowMetricsRevision: () => number;
  readonly smartGestureSettings: () => ReaderSmartGestureSettings;
  readonly sourceSwitchTransactionId: () => string | undefined;
  readonly sourceSwitchFailureMessage: () => string;
  readonly sourceSwitchScopeId: () => number;
  readonly sourceSwitchRollbackInFlight: () => boolean;
  readonly sourceSwitchCompletion: () => SourceSwitchCompletionPresentation | undefined;
  readonly readingReadyGeneration: () => number;
  readonly sourceSwitchCompletionVisible: () => boolean;
  readonly sourceSwitchPresentationVisible: () => boolean;
  readonly requestedChapterIndex: () => number | undefined;
  readonly requestedBookmarkAnchor: () => ReaderBookmarkAnchorRequest | undefined;
  readonly bookmarkIdentity: () => ReaderBookIdentity | undefined;
  readonly chapterStartBookmarkCreationEnabled: () => boolean;
  readonly bookmarkLoadMessage: () => string;
  readonly bookmarkRecovery: () => ReadingDirectoryRecovery;
  readonly directoryEntries: () => LocalReadingTocEntry[];
  readonly offlineBookOperationActive: () => boolean;
  readonly isReaderIdentityCurrent: () => boolean;
  readonly externalInputCurrent: () => boolean;
  readonly uiContext: () => UIContext;
  readonly chapterSelectionToken: () => number;
  readonly advanceChapterSelectionToken: () => number;
  readonly entryPresentationProvider: () => ReaderRetainedPresentation | undefined;
  readonly registerExit: () => (() => void) | undefined;
  readonly quoteCardAction: () => ReaderQuoteCardAction;
  readonly positionContextForScope: (
    scope: RemoteReadingPositionScope | undefined,
    chapterIndex: number,
    offset: number,
    proof?: ReaderDirectoryTargetProof,
  ) => RemoteReadingPositionContext | undefined;
  readonly resolveSourceSwitchTransactionId: (sourceId: string, bookId: string) => Promise<string | undefined>;
  readonly onRemoteSessionReady: (session: RemoteReadingSession) => void;
  readonly onDirectoryProjectionChanged: (entries: LocalReadingTocEntry[]) => void;
  readonly onChapterCommitted: (chapter: number, title: string) => void;
  readonly onLoadControlBookmarks: (sourceId: string, bookId: string, current: () => boolean) => Promise<void>;
  readonly onOpenBookInfo: () => void;
  readonly onDeleteBookmarks: (times: number[]) => void;
  readonly onCreateChapterStartBookmark: (request: ReaderDirectoryChapterStartBookmarkRequest) => void;
  readonly onTogglePageBookmark: (request: ReaderPageBookmarkToggleRequest) => void;
  readonly onDownloadBook: () => void;
  readonly onDownloadChapter: (chapter: number) => void;
  readonly onReadingReady: (chapter: number) => void;
  readonly onReadingCommitted: (commit: ReadingCommit) => void;
  readonly onReadingFailure: (source: string, book: string, code: string, kind: RemoteReadingFailureKind) => void;
  readonly hasPrefetchListener: () => boolean;
  readonly publishPrefetchActivity: (activity: ReadingPrefetchActivity) => void;
  readonly onSwitchSource: (focusId?: string) => void;
  readonly onDismissSourceSwitchFailure: (scope: number) => void;
  readonly onRetryFailedSourceSwitch: (scope: number) => void;
  readonly onRollbackReaderTarget: (transactionId: string, scopeId: number) => void;
  readonly onReconcileBookmarks: (generation: number, presentation: string) => void;
  readonly onContinueBookmarks: (generation: number, presentation: string) => void;
  readonly onReconcileOffline: (generation: number, presentation: string) => void;
  readonly onContinueOffline: (generation: number, presentation: string) => void;
  readonly onExit: () => void;
}

export interface ReadingSessionSharedActors {
  readonly transientFeedback: ReaderTransientFeedback;
  readonly auxiliaryFlows: ReadingAuxiliaryFlowBridge;
  readonly directoryJumpProof: ReaderDirectoryJumpProof;
  readonly quickSearchPublication: ReaderContentSearchPublication;
  readonly replaceRuntime: ReaderRuntimeOwner;
  readonly readingRecordGateway: ReadingRecordGateway;
  readonly progressProducers: ReaderProgressProducerHost;
  readonly exitProgress: ReadingExitProgressCoordinator;
  readonly chapterWindow: ReadingChapterWindow;
  readonly interactiveChapterPreparation: ReadingInteractiveChapterPreparation;
  readonly textSelectionActivity: ReaderTextSelectionActivity;
  readonly readingRecordHost: ReaderReadingRecordHost;
  readonly brightnessSession: ReaderBrightnessSession;
  readonly replacePanel: ReaderControlReplacePanel;
  readonly controlDirectory: ReaderControlDirectorySession;
  readonly controlGeometry: ReaderControlGeometryHost;
  readonly directoryOps: ReaderControlDirectoryOperationsHost;
  readonly pageGeometry: ReaderPageGeometryHost;
}

export interface ReadingSessionControllers {
  pageTurn: ReaderPageTurnController;
  pagination: ReaderPaginationController;
  chapterSession: ReaderChapterSessionController;
  viewportAndPrefs: ReaderViewportAndPrefsController;
  pageChromeAndContinuous: ReaderPageChromeAndContinuousController;
  playbackAndControl: ReaderPlaybackAndControlController;
  auxiliarySession: ReaderAuxiliarySessionHost;
}

/** Shared context connecting the 6 reading controllers and slimmed auxiliary session host. */
export interface ReadingSessionContext {
  readonly localSourceId: string;
  readonly bookTurnComponentId: string;
  readonly renderState: ReadingRenderState;
  readonly route: ReadingSessionRoute;
  readonly shared: ReadingSessionSharedActors;
  readonly controllers: ReadingSessionControllers;
}
