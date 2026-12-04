import type { PhysicalReadingPage } from '../presentation/ReadingPhysicalPageModels';
import type { UIContext } from '@ohos.arkui.UIContext';
import type { ReadingPhase } from '../application/ReadingExperienceRenderSnapshots';
import type { ReaderAuxiliarySessionHost } from './ReaderAuxiliarySessionHost';
import type { ReaderControlDirectoryOperationsHost } from './ReaderControlDirectoryOperationsHost';
import type { ReaderMeasuredPagePublication } from './ReaderMeasuredPagePublication';
import type { ReaderPageTurnRuntimeHost } from './ReaderPageTurnRuntimeHost';
import type { ReaderReadingChapterAcquisitionHost } from './ReaderReadingChapterAcquisitionHost';
import type { ReaderReadingChapterPresentationHost } from './ReaderReadingChapterPresentationHost';
import type { ReaderReadingControlInteractionHost } from './ReaderReadingControlInteractionHost';
import type { ReaderReadingNavigationHost } from './ReaderReadingNavigationHost';
import type { ReaderReadingMeasurementAdmissionHost } from './ReaderReadingMeasurementAdmissionHost';
import type { ReaderReadingMountHost } from './ReaderReadingMountHost';
import type { ReaderReadingPlaybackFlowHost } from './ReaderReadingPlaybackFlowHost';
import type { ReaderReadingPreferencesHost } from './ReaderReadingPreferencesHost';
import type { ReaderReadingProgressHost } from './ReaderReadingProgressHost';
import type { ReaderReadingSpeechHost } from './ReaderReadingSpeechHost';
import type { ReaderReadingSurfaceHost } from './ReaderReadingSurfaceHost';
import type {
  ReadingChromeRenderSnapshot, ReadingChromeRenderUpdate, ReadingPageTurnRenderSnapshot,
  ReadingPageTurnRenderUpdate, ReadingSessionRenderSnapshot, ReadingSessionRenderUpdate,
} from './ReadingRenderSnapshots';
import type { ReadingSessionChapter, ReadingSessionImage } from '../application/ReadingChapterWindow';
import type { ReadingEntryHydrationCoordinator } from '../application/ReadingEntryHydrationCoordinator';
import type { ReadingEntryNavigation } from '../application/ReadingEntrySnapshot';
import type { ReaderPageChromeSnapshot } from '../presentation/ReaderPageChromeModel';
import type { ReaderMaterializedChapterContext } from '../presentation/ReaderPagePresentationModels';
import type { ReaderContinuousReadingProjection, ReaderContinuousHighlight } from './ReaderContinuousReadingProjection';
import type { ReaderContinuousRenderFrame } from './ReaderContinuousReadingStage';
import type { ReaderControlSessionState } from './ReaderControlSessionState';
import type { ReaderNativeParagraphRecipe } from './ReaderNativeParagraph';
import type { ReaderPageTurnDirection, ReaderPageTurnOutcome } from './ReaderPageGestureState';
import type { ReaderPageTurnRenderPage } from './ReaderPageTurnStage';
import type { ReadingSurfacePageFragment } from './ReadingSurface';

export interface ReaderRetainedChapterFrame {
  readonly renderPage: ReaderPageTurnRenderPage;
  readonly page: PhysicalReadingPage;
  readonly context: ReaderMaterializedChapterContext;
  readonly continuousChrome?: ReaderPageChromeSnapshot;
}

export interface ReaderControlDirectorySessionPort {
  visualSession(): ReaderControlSessionState;
  request(session: ReaderControlSessionState): void;
  copyVisual(session: ReaderControlSessionState): void;
}

export interface ReaderPageTurnInputHostPort {
  readonly pointerEpoch: number;
  drain(): void;
}

export interface ReaderReadingGatewayContract {
  resolveReadingImage(
    chapter: ReadingSessionChapter,
    image: ReadingSessionImage,
    isCurrent: () => boolean,
  ): Promise<ReadingSessionImage>;
}

export interface ReaderReadingMountHostPort<TGateway = ReaderReadingGatewayContract> {
  readonly hydration: ReadingEntryHydrationCoordinator;
  readonly lifecycleToken: number;
  readonly gateway: TGateway | undefined;
  readonly entryCatalogNavigation: ReadingEntryNavigation | undefined;
  readonly entryCatalogPending: boolean;
  isMountedToken(lifecycle: number): boolean;
  isSessionActive(lifecycle: number): boolean;
  isSelectionActive(lifecycle: number, selection: number): boolean;
  activeGateway(): TGateway;
  retainConfirmedEntryPresentation(): void;
  setCurrentReadingChapter(chapter: ReadingSessionChapter): void;
  loadInitialReading(lifecycle: number): Promise<void>;
}

export interface ReaderReadingSurfaceHostPort {
  readonly continuousProjection: ReaderContinuousReadingProjection<ReadingSurfacePageFragment>;
  continuousEntryPositionReady: boolean;
  continuousTitleRecipe: ReaderNativeParagraphRecipe | undefined;
  continuousChangedFragmentIndex: number;
  continuousProgrammaticScrollIntent: (() => void) | undefined;
  continuousScroller: Scroller | undefined;
  continuousVisibleScalar: number;
  continuousProgressRevision: number;
  continuousAnchorSampler: (() => void) | undefined;
  continuousUserInteractionActive: boolean;
  onContinuousManualInteraction(): void;
  onContinuousScrollStopped(): void;
  onContinuousReachStart(): void;
  onContinuousReachEnd(): void;
  onContinuousBoundaryDrag(direction: 'previous' | 'next'): void;
  continuousRenderFrame(): ReaderContinuousRenderFrame;
  rebuildContinuousFragments(preserveExisting?: boolean, initialScalar?: number): void;
  refreshContinuousImageFragment(image: ReadingSessionImage): boolean;
  continuousTtsHighlight(renderRevision: number): ReaderContinuousHighlight | undefined;
  performContinuousPageTurn(direction: ReaderPageTurnDirection, viewportFraction?: number): ReaderPageTurnOutcome;
}

/** Accesses published navigation state and live owners at the time of each action. */
export interface ReaderReadingNavigationPorts {
  sourceId: () => string;
  bookId: () => string;
  expandedLayout: () => boolean;
  readerWindowMetricsRevision: () => number;
  chromeState: () => ReadingChromeRenderSnapshot;
  pageTurnProjection: () => ReadingPageTurnRenderSnapshot;
  sessionStatus: () => ReadingSessionRenderSnapshot;
  publishChromeState: (update: ReadingChromeRenderUpdate) => void;
  publishPageTurnProjection: (update: ReadingPageTurnRenderUpdate) => void;
  publishSessionStatus: (update: ReadingSessionRenderUpdate) => void;
  publishPresentationPhase: (phase: ReadingPhase) => void;
  uiContext: () => UIContext;
  mountHost: () => ReaderReadingMountHost;
  turnRuntime: () => ReaderPageTurnRuntimeHost;
  measuredPage: () => ReaderMeasuredPagePublication;
  surface: () => ReaderReadingSurfaceHost;
  preferences: () => ReaderReadingPreferencesHost;
  auxiliarySession: () => ReaderAuxiliarySessionHost;
  navigation: () => ReaderReadingNavigationHost;
  chapterSelectionToken: () => number;
  advanceChapterSelectionToken: () => number;
  directoryOps: () => ReaderControlDirectoryOperationsHost;
  chapterPresentation: () => ReaderReadingChapterPresentationHost;
  acquisition: () => ReaderReadingChapterAcquisitionHost;
  firstPageAdmission: () => ReaderReadingMeasurementAdmissionHost;
  controlInteraction: () => ReaderReadingControlInteractionHost;
  speech: () => ReaderReadingSpeechHost;
  playback: () => ReaderReadingPlaybackFlowHost;
  readingProgress: () => ReaderReadingProgressHost;
  paneWidthHint: () => number;
  paneHeightHint: () => number;
}
