import type { ChapterPayDecision } from '../../../common/reading/ChapterPayActionPolicy';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { RemoteReadingBookSeed, RemoteReadingSession } from '../../../common/reading/ReadingFlowTypes';
import type { RemoteReadingPositionContext, RemoteReadingPositionScope } from '../../../common/reading/RemoteReadingPositionMigration';
import type { ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import type { SourceSwitchCompletionPresentation } from '../../../common/SourceSwitchCompletionPresentation';
import type { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import type { ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import type {
  ReaderProgressProducerHost,
  ReadingExitProgressCoordinator,
} from '../application/ReadingProgressCoordinator';
import type { ReaderReadingRecordHost } from '../application/ReaderReadingRecordHost';
import type { ReaderSmartGestureSettings } from '../application/ReaderSmartGesturePolicy';
import type { ReadingAuxiliaryFlowBridge } from '../application/ReadingAuxiliaryFlowBridge';
import type { ReaderDirectoryJumpProof } from '../application/ReaderDirectoryJumpProof';
import type { ReadingChapterWindow, ReadingSessionChapter } from '../application/ReadingChapterWindow';
import type { ReadingCommit } from '../application/ReadingCommit';
import type { ReadingPrefetchActivity } from '../application/ReadingPrefetchHost';
import type { RemoteReadingFailureKind } from '../../../common/reading/RemoteContentAdmission';
import type {
  ReaderBookIdentity,
  ReaderBookmarkAnchorRequest,
  ReaderCurrentPageBookmarkRequest,
  ReaderDirectoryChapterStartBookmarkRequest,
  ReaderPageBookmarkToggleRequest,
} from '../presentation/ReaderBookmarkProjection';
import type { ReaderContentSearchPublication } from '../presentation/ReaderContentSearchPublication';
import type { ReaderControlReplacePanel } from '../presentation/ReaderControlReplacePanel';
import type { ReaderPageChromeSnapshot } from '../presentation/ReaderPageChromeModel';
import type { ReaderMaterializedChapterContext, ReaderRetainedPresentation } from '../presentation/ReaderPagePresentationModels';
import type { ReadingDirectoryRecovery } from '../presentation/ReadingDirectoryRecovery';
import type { PhysicalReadingPage } from '../presentation/ReadingPhysicalPageModels';
import type { ReaderBrightnessSession } from './ReaderBrightnessSession';
import type { ReaderControlDirectoryOperationsHost } from './ReaderControlDirectoryOperationsHost';
import type { ReaderControlDirectorySession } from './ReaderControlDirectoryHost';
import type { ReaderControlGeometryHost } from './ReaderControlLayout';
import type { ReaderBookKeyRoute, ReaderPageGeometryHost, ReaderPageGeometryRoute, ReaderPageLayoutRoute } from './ReaderPageGeometryHost';
import type { ReaderAutoPageCoordinator } from './ReaderAutoPageCoordinator';
import type { ReaderTtsPageFollow } from './ReaderTtsPageFollow';
import type { ReaderPageTurnRenderPage } from './ReaderPageTurnStage';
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

// One session supplies these views. Callers keep the original callbacks and their live values.
interface ReaderInputObstruction {
  readonly interactionBlocked: () => boolean;
  readonly controlObscured: () => boolean;
}

export interface ReaderInputRoute extends ReaderInputObstruction {
  readonly appForeground: () => boolean;
  readonly windowChromeActive: () => boolean;
  readonly externalInputCurrent: () => boolean;
}

export interface ReaderBookmarkRoute {
  readonly bookmarkIdentity: () => ReaderBookIdentity | undefined;
}

export interface ReaderPageBookmarkRoute extends ReaderBookKeyRoute, ReaderBookmarkRoute {
  readonly bookmarkRecovery?: () => ReadingDirectoryRecovery;
}

interface ReaderChapterLayoutRoute extends ReaderPageGeometryRoute {
  readonly chapterSelectionToken: () => number;
}

interface ReaderCurrentChapterRoute extends ReaderChapterLayoutRoute {
  readonly isReaderIdentityCurrent: () => boolean;
}

interface ReaderMotionRoute {
  readonly reduceMotion: () => boolean;
}

interface ReaderPageMotionRoute extends ReaderChapterLayoutRoute, ReaderMotionRoute {
  readonly bookKind: () => string | undefined;
}

interface ReaderPageChromeRoute extends ReaderCurrentChapterRoute, ReaderInputRoute {}

interface ReaderViewportRoute extends ReaderPageChromeRoute {
  readonly windowChromeOverlayActive: () => boolean;
  readonly smartGestureSettings: () => ReaderSmartGestureSettings;
  readonly sourceSwitchFailureMessage: () => string;
  readonly sourceSwitchRollbackInFlight: () => boolean;
  readonly sourceSwitchPresentationVisible: () => boolean;
}

interface ReaderAuxiliaryRoute extends ReaderPageGeometryRoute, ReaderInputObstruction, ReaderMotionRoute {
  readonly sharedAppearanceRevision: () => number;
}

interface ReaderPaginationRoute extends ReaderCurrentChapterRoute, ReaderPageMotionRoute {}

interface ReaderBookControlRoute extends ReaderInputRoute, ReaderPageBookmarkRoute {
  readonly bookTitle: () => string;
  readonly bookmarkRecovery: () => ReadingDirectoryRecovery;
}

interface ReaderPageTurnRoute extends ReaderPageMotionRoute, ReaderBookControlRoute {
  readonly matchesReaderIdentity: (sourceId: string, bookId: string) => boolean;
  readonly onCreateCurrentPageBookmark: (request: ReaderCurrentPageBookmarkRequest) => void;
  readonly onTogglePageBookmark: (request: ReaderPageBookmarkToggleRequest) => void;
}

interface ReaderControlDirectoryRoute extends ReaderBookControlRoute, ReaderPageLayoutRoute, ReaderMotionRoute {
  readonly sourceName: () => string;
  readonly totalChapters: () => number;
  readonly readerAppScheme: () => string;
  readonly readerWindowMetricsRevision: () => number;
  readonly chapterStartBookmarkCreationEnabled: () => boolean;
  readonly bookmarkLoadMessage: () => string;
  readonly offlineBookOperationActive: () => boolean;
  readonly onOpenBookInfo: () => void;
  readonly onOpenRulesManagement?: () => void;
  readonly onDeleteBookmarks: (times: number[]) => void;
  readonly onCreateChapterStartBookmark: (request: ReaderDirectoryChapterStartBookmarkRequest) => void;
}

interface ReaderChapterSessionRoute extends ReaderPageLayoutRoute {
  readonly sourceId: () => string;
  readonly bookId: () => string;
  readonly bookKind: () => string | undefined;
  readonly appForeground: () => boolean;
  readonly windowChromeActive: () => boolean;
  readonly chapterSelectionToken: () => number;
  readonly advanceChapterSelectionToken: () => number;
  readonly isReaderIdentityCurrent: () => boolean;
  readonly matchesReaderIdentity: (sourceId: string, bookId: string) => boolean;
  readonly totalChapters: () => number;
  readonly confirmChapterPay: ChapterPayDecision;
  readonly directoryEntries: () => LocalReadingTocEntry[];
  readonly entryPresentationProvider: () => ReaderRetainedPresentation | undefined;
  readonly registerExit: () => (() => void) | undefined;
  readonly positionContextForScope: (
    scope: RemoteReadingPositionScope | undefined,
    chapterIndex: number,
    offset: number,
    proof?: ReaderDirectoryTargetProof,
  ) => RemoteReadingPositionContext | undefined;
  readonly remoteBookSeed: () => RemoteReadingBookSeed | undefined;
  readonly remoteSession: () => RemoteReadingSession | undefined;
  readonly requestedBookmarkAnchor: () => ReaderBookmarkAnchorRequest | undefined;
  readonly requestedChapterIndex: () => number | undefined;
  readonly resolveSourceSwitchTransactionId: (sourceId: string, bookId: string) => Promise<string | undefined>;
  readonly sourceSwitchTransactionId: () => string | undefined;
  readonly onChapterCommitted: (chapter: number, title: string) => void;
  readonly onDirectoryProjectionChanged: (entries: LocalReadingTocEntry[]) => void;
  readonly onExit: () => void;
  readonly onReadingCommitted: (commit: ReadingCommit) => void;
  readonly onReadingFailure: (source: string, book: string, code: string, kind: RemoteReadingFailureKind) => void;
  readonly onReadingReady: (chapter: number) => void;
  readonly onRemoteSessionReady: (session: RemoteReadingSession) => void;
}

interface ReaderPlaybackAndControlRoute extends ReaderInputRoute, ReaderPageLayoutRoute {
  readonly sourceId: () => string;
  readonly bookId: () => string;
  readonly bookTitle: () => string;
  readonly bookAuthor: () => string;
  readonly bookCoverUrl: () => string;
  readonly chapterSelectionToken: () => number;
  readonly hasPrefetchListener: () => boolean;
  readonly isReaderIdentityCurrent: () => boolean;
  readonly publishPrefetchActivity: (activity: ReadingPrefetchActivity) => void;
  readonly reduceMotion: () => boolean;
  readonly bookmarkRecovery: () => ReadingDirectoryRecovery;
  readonly onContinueBookmarks: (generation: number, presentation: string) => void;
  readonly onContinueOffline: (generation: number, presentation: string) => void;
  readonly onReconcileBookmarks: (generation: number, presentation: string) => void;
  readonly onReconcileOffline: (generation: number, presentation: string) => void;
  readonly onRollbackReaderTarget: (transactionId: string, scopeId: number) => void;
  readonly onSwitchSource: (focusId?: string) => void;
  readonly sourceSwitchCompletion: () => SourceSwitchCompletionPresentation | undefined;
  readonly sourceSwitchCompletionVisible: () => boolean;
  readonly sourceSwitchPresentationVisible: () => boolean;
  readonly sourceSwitchRollbackInFlight: () => boolean;
  readonly readerSwitchPresentationOwns?: () => boolean;
  readonly sourceSwitchTransactionId: () => string | undefined;
  readonly windowChromeOverlayActive: () => boolean;
}

export interface ReadingSessionRoute extends ReaderPaginationRoute, ReaderPageTurnRoute, ReaderViewportRoute,
  ReaderAuxiliaryRoute, ReaderControlDirectoryRoute {
  readonly bookAuthor: () => string;
  readonly bookCoverUrl: () => string;
  readonly remoteSession: () => RemoteReadingSession | undefined;
  readonly remoteBookSeed: () => RemoteReadingBookSeed | undefined;
  readonly sourceSwitchTransactionId: () => string | undefined;
  readonly readerSwitchPresentationOwns?: () => boolean;
  readonly sourceSwitchCompletion: () => SourceSwitchCompletionPresentation | undefined;
  readonly sourceSwitchCompletionVisible: () => boolean;
  readonly requestedChapterIndex: () => number | undefined;
  readonly requestedBookmarkAnchor: () => ReaderBookmarkAnchorRequest | undefined;
  readonly directoryEntries: () => LocalReadingTocEntry[];
  readonly advanceChapterSelectionToken: () => number;
  readonly entryPresentationProvider: () => ReaderRetainedPresentation | undefined;
  readonly registerExit: () => (() => void) | undefined;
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
  readonly onReadingReady: (chapter: number) => void;
  readonly onReadingCommitted: (commit: ReadingCommit) => void;
  readonly confirmChapterPay: ChapterPayDecision;
  readonly onReadingFailure: (source: string, book: string, code: string, kind: RemoteReadingFailureKind) => void;
  readonly hasPrefetchListener: () => boolean;
  readonly publishPrefetchActivity: (activity: ReadingPrefetchActivity) => void;
  readonly onSwitchSource: (focusId?: string) => void;
  readonly onRollbackReaderTarget: (transactionId: string, scopeId: number) => void;
  readonly onReconcileBookmarks: (generation: number, presentation: string) => void;
  readonly onContinueBookmarks: (generation: number, presentation: string) => void;
  readonly onReconcileOffline: (generation: number, presentation: string) => void;
  readonly onContinueOffline: (generation: number, presentation: string) => void;
  readonly onExit: () => void;
}

interface ReaderGeometryActors {
  readonly pageGeometry: ReaderPageGeometryHost;
}

interface ReaderPageActors extends ReaderGeometryActors {
  readonly chapterWindow: ReadingChapterWindow;
  readonly exitProgress: ReadingExitProgressCoordinator;
}

interface ReaderPaginationActors extends ReaderPageActors {
  readonly directoryJumpProof: ReaderDirectoryJumpProof;
  readonly directoryOps: ReaderControlDirectoryOperationsHost;
  readonly progressProducers: ReaderProgressProducerHost;
}

interface ReaderPageChromeActors extends ReaderPageActors {
  readonly autoPage: ReaderAutoPageCoordinator;
}

interface ReaderAuxiliaryActors extends ReaderGeometryActors {
  readonly controlDirectory: ReaderControlDirectorySession;
}

interface ReaderFeedbackActors {
  readonly transientFeedback: ReaderTransientFeedback;
}

interface ReaderViewportActors extends ReaderAuxiliaryActors, ReaderFeedbackActors {
  readonly brightnessSession: ReaderBrightnessSession;
  readonly replaceRuntime: ReaderRuntimeOwner;
}

interface ReaderPageTurnActors extends ReaderPaginationActors, ReaderPageChromeActors, ReaderFeedbackActors {}

interface ReaderControlDirectoryActors extends ReaderAuxiliaryActors {
  readonly directoryOps: ReaderControlDirectoryOperationsHost;
  readonly autoPage: ReaderAutoPageCoordinator;
  readonly brightnessSession: ReaderBrightnessSession;
  readonly quickSearchPublication: ReaderContentSearchPublication;
  readonly replacePanel: ReaderControlReplacePanel;
  readonly controlGeometry: ReaderControlGeometryHost;
}

interface ReaderChapterSessionActors extends ReaderPageActors {
  readonly autoPage: ReaderAutoPageCoordinator;
  readonly directoryJumpProof: ReaderDirectoryJumpProof;
  readonly directoryOps: ReaderControlDirectoryOperationsHost;
  readonly progressProducers: ReaderProgressProducerHost;
  readonly readingRecordHost: ReaderReadingRecordHost;
  readonly replaceRuntime: ReaderRuntimeOwner;
}

interface ReaderPlaybackAndControlActors extends ReaderGeometryActors {
  readonly autoPage: ReaderAutoPageCoordinator;
  readonly auxiliaryFlows: ReadingAuxiliaryFlowBridge;
  readonly chapterWindow: ReadingChapterWindow;
  readonly controlDirectory: ReaderControlDirectorySession;
  readonly controlGeometry: ReaderControlGeometryHost;
  readonly directoryJumpProof: ReaderDirectoryJumpProof;
  readonly directoryOps: ReaderControlDirectoryOperationsHost;
  readonly exitProgress: ReadingExitProgressCoordinator;
  readonly quickSearchPublication: ReaderContentSearchPublication;
  readonly replacePanel: ReaderControlReplacePanel;
  readonly replaceRuntime: ReaderRuntimeOwner;
  readonly transientFeedback: ReaderTransientFeedback;
  readonly ttsFollow: ReaderTtsPageFollow;
}

export interface ReadingSessionSharedActors extends ReaderPageTurnActors, ReaderViewportActors, ReaderControlDirectoryActors {
  readonly ttsFollow: ReaderTtsPageFollow;
  readonly auxiliaryFlows: ReadingAuxiliaryFlowBridge;
  readonly readingRecordHost: ReaderReadingRecordHost;
}

interface ReaderSessionInputs<Route, Actors> {
  readonly renderState: ReadingRenderState;
  readonly route: Route;
  readonly shared: Actors;
}

interface ReaderPageTurnIds {
  readonly localSourceId: string;
  readonly bookTurnComponentId: string;
}

export interface ReaderPaginationInputs extends ReaderSessionInputs<ReaderPaginationRoute, ReaderPaginationActors> {}
export interface ReaderPageChromeInputs extends ReaderSessionInputs<ReaderPageChromeRoute, ReaderPageChromeActors> {}
export interface ReaderViewportInputs extends ReaderSessionInputs<ReaderViewportRoute, ReaderViewportActors> {}
export interface ReaderAuxiliaryInputs extends ReaderSessionInputs<ReaderAuxiliaryRoute, ReaderAuxiliaryActors> {}
export interface ReaderPageTurnInputs extends ReaderSessionInputs<ReaderPageTurnRoute, ReaderPageTurnActors>, ReaderPageTurnIds {}
export interface ReaderControlDirectoryInputs extends ReaderSessionInputs<ReaderControlDirectoryRoute, ReaderControlDirectoryActors> {
  readonly localSourceId: string;
}
export interface ReaderChapterSessionInputs extends ReaderSessionInputs<ReaderChapterSessionRoute, ReaderChapterSessionActors> {
  readonly localSourceId: string;
}
export interface ReaderPlaybackAndControlInputs extends ReaderSessionInputs<ReaderPlaybackAndControlRoute, ReaderPlaybackAndControlActors> {
  readonly localSourceId: string;
}
// The mounted reading surface reads renderState and hands its resources to the control directory session frame.
// ArkTS requires the full session to explicitly implement each controller's input.
export interface ReadingSessionResources extends ReaderPaginationInputs, ReaderPageChromeInputs,
  ReaderViewportInputs, ReaderAuxiliaryInputs, ReaderPageTurnInputs, ReaderControlDirectoryInputs,
  ReaderChapterSessionInputs, ReaderPlaybackAndControlInputs {
  readonly route: ReadingSessionRoute;
  readonly shared: ReadingSessionSharedActors;
}
