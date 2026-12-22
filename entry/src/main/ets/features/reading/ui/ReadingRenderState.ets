import { batteryInfo } from '@kit.BasicServicesKit';
import type { LocalReadingBookmark, LocalReadingContentMetrics, LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { ReaderChineseConversionMode } from '../../../common/reading/ReaderChineseConversionTypes';
import { createDefaultReaderSettingsSnapshot, readerPageTurnStyle, type ReaderPageTurnStyle, type ReaderSettingsSnapshot } from '../../../common/reading/ReaderSettingsState';
import type { ReaderHttpTtsConfig } from '../../../common/tts/ReaderHttpTtsTypes';
import type { ReaderTtsVoiceOption } from '../../../common/tts/ReaderTtsPreferencesState';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import { createDefaultReaderAppearanceSnapshot, type ReaderAppearanceSnapshot } from '../application/ReaderAppearanceState';
import { wholeBookProgressPercent } from '../application/LocalReadingWholeBookProgress';
import { formatReaderPageClock } from '../application/ReaderPageClock';
import { createReaderTtsState, READER_TTS_TIMER_DEFAULT_MINUTES, type ReaderTtsState, type ReaderTtsTimerMode } from '../application/ReaderTtsState';
import { ReaderPreparedPageDestination } from '../application/ReaderPreparedPageSettlement';
import { ReaderPageTurnInput } from '../application/ReadingPageTurnCoordinator';
import { ReaderChapterPresentationGate } from '../presentation/ReaderChapterPresentationGate';
import { readerMotionNowMs } from '../../../ui/foundation/ReaderMotionClock';
import type { ReaderPageGesturePhase } from './ReaderPageGestureState';
import type { ReaderBookKeyRoute } from './ReaderPageGeometryHost';
import type { ReaderBookmarkRoute, ReaderInputRoute, ReaderPageBookmarkRoute, ReaderRetainedChapterFrame } from './ReadingSessionContext';
import type { ReadingCapsuleMeasurement } from '../application/ReadingAuxiliaryFlowBridge';
import type { ReaderSessionCapsuleType } from './ReaderSessionCapsuleModel';
import type { ReadingPhase } from '../application/ReadingExperienceRenderSnapshots';
import type { ReadingEntryNavigation, ReadingEntryNavigationItem } from '../application/ReadingEntrySnapshot';
import type { ReadingSessionChapter } from '../application/ReadingChapterWindow';
import { ParagraphRange } from '../application/ReadingMeasurementFacts';
import type { ReadingPaginationKey, ReadingPaginationPrefix } from '../application/ReadingPaginationIndex';
import { readingChapterLayoutMap, type ReadingSurfaceLayoutMap } from '../application/ReadingSurfaceLayoutMap';
import { createReaderControlReplaceState, type ReaderControlReplaceState } from '../presentation/ReaderControlReplaceState';
import {
  readerBookmarkMatchesChapterVersion,
  readerBookmarkPageStatus,
  resolveReaderPageBookmarkDecision,
  type ReaderBookmarkRibbonFrame,
  type ReaderBookmarkStatus,
  type ReaderPageBookmarkDecision,
} from '../presentation/ReaderBookmarkProjection';
import {
  ReaderMaterializedChapterContext, type PreparedReaderPageTurn, type PreviousChapterMeasurement,
  type ReaderPageTurnPreparation, type ReaderPageTurnTarget,
} from '../presentation/ReaderPagePresentationModels';
import type { ReaderTtsFollowLease } from '../presentation/ReaderReadingFollowTypes';
import { ReaderContinuousReadingProjection } from './ReaderContinuousReadingProjection';
import { readerPageOpensChapter, ReaderPhysicalPaginationOwner } from './ReaderPhysicalPaginationOwner';
import { readerTtsFollowActive } from './ReaderTtsPageFollow';
import type { PhysicalReadingPage } from '../presentation/ReadingPhysicalPageModels';
import { readingFailureHint } from '../presentation/ReadingFailurePresentation';
import { READER_CONTROL_PROGRESS_MAX, READER_CONTROL_PROGRESS_MIN } from './ReaderControlLayout';
import type { ReaderAutoPageStatus } from './ReaderAutoPageState';
import {
  createReaderControlSessionState, readerControlHostInputEnabled, readerControlHostVisible, type ReaderControlLaunchSource,
  type ReaderControlSessionState, type ReaderControlTemporaryInputKind,
} from '../presentation/ReaderControlState';
import { readerRenderStageKind, type ReaderPageTurnDirection } from './ReaderPageGestureState';
import type { ReaderPageTurnSlot } from './ReaderPageTurnStage';
import type { ReaderSessionLaunchTransaction } from './ReaderSessionLaunchController';
import type { ReadingSurfacePageFragment } from './ReadingSurface';

export type ReaderBookmarkHintTone = 'meta' | 'primary' | 'accent';

export interface ReaderBookmarkViewportRange {
  chapterIndex: number;
  startScalar: number;
  endScalar: number;
  continuous: boolean;
  anchorToken: string;
}

export function readBatteryPercentSafe(): number {
  try {
    return Number.isFinite(batteryInfo.batterySOC) && batteryInfo.batterySOC >= 0 ?
      Math.max(0, Math.min(100, Math.round(batteryInfo.batterySOC))) : -1;
  } catch (_error) {
    return -1;
  }
}

/** Visible chrome geometry, clock/battery chrome and accepted reader preferences. */
@Observed
export class ReadingChromeState {
  @Track controlSession: ReaderControlSessionState = createReaderControlSessionState();
  @Track chapterTitle: string = '';
  @Track showChapterTitle: boolean = false;
  @Track continuousChromeProgressText: string = '';
  @Track viewportWidth: number = 0;
  @Track viewportHeight: number = 0;
  @Track controlBookmarkLoadFailed: boolean = false;
  @Track controlOpenRevision: number = 0;
  @Track controlTemporaryLayerPresented: ReaderControlTemporaryInputKind = '';
  @Track dismissControlTemporaryRevision: number = 0;
  @Track retireControlTemporaryRevision: number = 0;
  @Track quickSearchQuery: string = '';
  @Track quickSearchRevision: number = 0;
  @Track brightnessPercent: number = 50;
  @Track brightnessAutomatic: boolean = true;
  @Track brightnessRevision: number = 0;
  @Track controlReplaceState: ReaderControlReplaceState = createReaderControlReplaceState();
  @Track appearanceSnapshot: ReaderAppearanceSnapshot = createDefaultReaderAppearanceSnapshot();
  @Track chineseConversionMode: ReaderChineseConversionMode = 'none';
  @Track chineseConversionOperationId: string = '';
  @Track readerSettingsSnapshot: ReaderSettingsSnapshot = createDefaultReaderSettingsSnapshot();
  @Track pageChromeClockText: string = formatReaderPageClock(Date.now());
  @Track pageChromeBatteryPercent: number = readBatteryPercentSafe();
  @Track sessionCapsuleMeasurement: ReadingCapsuleMeasurement | undefined = undefined;
  @Track sessionControlClosing: boolean = false;
  @Track windowControlsPresented: boolean = false;
  @Track controlDirectoryEntriesRevision: number = 0;
  @Track readerWindowPolicyPending: boolean = false;
  @Track tocEntries: LocalReadingTocEntry[] = [];
}

/** Mounted page fragments, document revisions and the in-flight turn surface. */
@Observed
export class ReadingPageTurnState {
  @Track renderStageVisible: boolean = true;
  @Track visibleFragments: ReadingSurfacePageFragment[] = [];
  @Track continuousRenderRevision: number = 0;
  @Track pageTurnOffsetX: number = 0;
  @Track pageTurnPresentationWidth: number = 0;
  @Track pageTurnDirection: ReaderPageTurnDirection | undefined = undefined;
  @Track pageTurnCurrentSlot: ReaderPageTurnSlot = 'a';
  @Track pageTurnSettlementActive: boolean = false;
  @Track bookmarkPageOffsetY: number = 0;
  @Track bookmarkPullMounted: boolean = false;
  @Track bookmarkRibbonFrame: ReaderBookmarkRibbonFrame | undefined = undefined;
  @Track bookmarkRibbonLatchScale: number = 1;
  @Track bookmarkPullHintOpacity: number = 0;
  @Track bookmarkPullHintText: string = '';
  @Track bookmarkPullHintTone: ReaderBookmarkHintTone = 'meta';
  @Track bookmarkPendingTarget: string = '';
  @Track bookmarkPreviewChanged: boolean = false;
  @Track bookmarkPresentationRevision: number = 0;
  @Track bookTurnSurfaceOpacity: number = 0;
  @Track pageTurnInputOwned: boolean = false;
  @Track textSelectionActive: boolean = false;
  @Track clearTextSelectionRevision: number = 0;
  @Track pageTurnInputRevision: number = 0;
  @Track pageTurnReadinessRevision: number = 0;
  @Track pageTurnRenderRevision: number = 0;
  @Track measurementEpoch: number = 0;
  @Track bookTurnRuntimeFailed: boolean = false;
  @Track chapterPresentationRevision: number = 0;

  promotePageTurnSlot(): void {
    this.pageTurnCurrentSlot = this.pageTurnCurrentSlot === 'a' ? 'b' : 'a';
  }
}

/** Recovery, source-switch and session-launch effects above the paper. */
@Observed
export class ReadingOverlayState {
  @Track sourceSwitchRevealOpacity: number = 0;
  @Track sourceSwitchVisualSelectionToken: number = -1;
  @Track bookmarkUnavailableMessage: string = '';
  @Track failureCode: string = '';
  @Track failureHint: string = readingFailureHint('');
  @Track readerRecoveryRequested: boolean = false;
  @Track readerRecoveryView: ReaderRecoveryView = { message: '', visible: false, canRetry: false, generation: 0 };
  @Track readerRecoveryActionLabel: string = '重试';
  @Track readerSettingsRecovery: ReaderRecoveryView = { message: '', visible: false, canRetry: false, generation: 0 };
  @Track ttsPreferencesRecovery: ReaderRecoveryView = { message: '', visible: false, canRetry: false, generation: 0 };
  @Track readerSettingsRecoveryBusy: boolean = false;
  @Track appearanceSaveRecovery: ReaderRecoveryView = { message: '', visible: false, canRetry: false, generation: 0 };
  @Track appearanceSaveRecoveryBusy: boolean = false;
  @Track ttsPreferencesRecoveryBusy: boolean = false;
  @Track ttsConfigurationLoading: boolean = false;
  @Track ttsConfigurationLoadFailed: boolean = false;
  @Track ttsConfigurationNotice: string = '';
  @Track ttsConfigurationRecovery: ReaderRecoveryView = { message: '', visible: false, canRetry: false, generation: 0 };
  @Track replaceRecovery: ReaderRecoveryView = { message: '', visible: false, canRetry: false, generation: 0 };
  @Track sessionLaunch: ReaderSessionLaunchTransaction | undefined = undefined;
  @Track sessionLaunchControlSource: ReaderControlLaunchSource | undefined = undefined;
  @Track sessionLaunchStageOpacity: number = 1;
  @Track sessionLaunchFooterExiting: boolean = false;
  @Track sessionLaunchFooterOffset: number = 0;
  @Track sessionLaunchFooterExitProgress: number = 0;
  @Track sessionLaunchFooterOpacity: number = 1;
  @Track sessionLaunchFooterCapsuleWidth: number = 0;
  @Track sessionLaunchFooterCapsuleHeight: number = 0;

  launchRenderWorkBlocked(): boolean {
    const launch = this.sessionLaunch;
    return launch !== undefined && launch.ownership === 'stage' && !launch.sample.finished;
  }

  launchFlightActive(): boolean {
    return this.launchRenderWorkBlocked();
  }

  launchControlsBlocking(): boolean {
    const launch = this.sessionLaunch;
    if (launch === undefined) return false;
    if (launch.ownership === 'handoffPending') return true;
    return launch.ownership === 'stage' && (launch.sourceTransfer !== 'presenting' || !launch.sample.finished);
  }

  launchChromeOverlayActive(): boolean {
    const launch = this.sessionLaunch;
    return (launch !== undefined && !launch.sample.finished) || this.sessionLaunchFooterExiting;
  }
}

export interface ReaderActiveSessionCapsuleFootprint {
  readonly visible: boolean;
  readonly width: number;
  readonly height: number;
}

/** Mounted route, body readiness and playback facts. */
@Observed
export class ReadingSessionState {
  @Track phase: ReadingPhase = 'loading';
  @Track autoPageRevision: number = 0;
  @Track autoPageStatus: ReaderAutoPageStatus = 'stopped';
  @Track autoPageRemainingSeconds: number = 0;
  @Track ttsState: ReaderTtsState = createReaderTtsState(false);
  @Track ttsTimerMode: ReaderTtsTimerMode = 'duration';
  @Track ttsTimerMinutes: number = READER_TTS_TIMER_DEFAULT_MINUTES;
  @Track ttsTimerSeconds: number = 0;
  @Track ttsFollowHighlight: boolean = true;
  @Track ttsFollowDetached: boolean = false;
  @Track ttsPauseOnInterruption: boolean = true;
  @Track ttsAllowMixing: boolean = false;
  @Track ttsBackgroundPlayback: boolean = true;
  @Track ttsKeepScreenOn: boolean = false;
  @Track ttsFailurePolicy: 'skip' | 'stop' = 'stop';
  @Track ttsEngine: string = 'system';
  @Track ttsHttpEngines: ReaderHttpTtsConfig[] = [];
  @Track ttsVoiceOptions: ReaderTtsVoiceOption[] = [];
  @Track ttsLanguage: string = 'zh-CN';
  @Track ttsPerson: number = 0;
  @Track entryCatalogLoading: boolean = false;
  @Track entryCatalogLoadFailed: boolean = false;
  @Track contentMetrics: LocalReadingContentMetrics | undefined = undefined;
  @Track loadingChapterIndex: number | undefined = undefined;
  @Track mounted: boolean = false;
  @Track exitRequested: boolean = false;

  playbackCapsuleActive(): boolean {
    const autoStatus = this.autoPageStatus;
    const autoVisible = autoStatus === 'running' || autoStatus === 'paused';
    const ttsStatus = this.ttsState.status;
    return autoVisible || ttsStatus === 'playing' || ttsStatus === 'paused' ||
      ttsStatus === 'preparing' || ttsStatus === 'resuming' || ttsStatus === 'interrupted';
  }
}

interface PendingAdjacentPrepareJob {
  readonly target: ReaderPageTurnTarget;
  readonly direction: ReaderPageTurnDirection;
  readonly preparation: ReaderPageTurnPreparation;
  readonly selectionToken: number;
  readonly lifecycleToken: number;
  readonly canonicalEndWalk?: boolean;
  readonly onReady: (prepared: PreparedReaderPageTurn) => void;
  readonly onError: (error: Error) => void;
}

export class ReaderPaginationWork {
  activeChapter: ReadingSessionChapter | undefined;
  progress: number = 0;
  requestedAnchor: number = 0;
  pendingAdjacentJob: PendingAdjacentPrepareJob | undefined;
  previousChapterMeasurement: PreviousChapterMeasurement | undefined;

  get busy(): boolean {
    return this.activeChapter !== undefined || this.pendingAdjacentJob !== undefined || this.previousChapterMeasurement !== undefined;
  }
}

/** Non-reactive published lifecycle & pagination snapshot shared across reading coordinators without cross-controller hops. */
export class ReadingPublishedSessionFacts {
  mounted: boolean = false;
  exiting: boolean = false;
  ready: boolean = false;
  lifecycleGeneration: number = 0;
  catalogPending: boolean = false;
  catalogNavigation: ReadingEntryNavigation | undefined = undefined;
  activeChapterIndex: number = -1;
  chapterBookmarks: LocalReadingBookmark[] = [];
  bookmarkPendingAnchor: string = '';
  currentChapter: ReadingSessionChapter | undefined = undefined;
  currentPage: PhysicalReadingPage | undefined = undefined;
  currentLayoutMap: ReadingSurfaceLayoutMap | undefined = undefined;
  currentContentVersion: string = '';
  currentParagraphRanges: ParagraphRange[] = [];
  paginationDraft: ReadingPaginationPrefix | undefined = undefined;
  activeProgress: number = 0;
  activeRequestedAnchor: number = 0;
  preparationGeneration: number = 0;
  continuousVisibleScalar: number = 0;
  suppressInitialUnverifiedPersist: boolean = false;
  activeTtsFollowLease: ReaderTtsFollowLease | undefined;
  renderedBookId: string = '';
  renderedChapterIndex: number = -1;
  renderedPageStartScalar: number = 0;
  publishedSelectionToken: number = -1;
  materializedSelectionToken: number = -1;
  retainedChapterFrame: ReaderRetainedChapterFrame | undefined;
  readonly chapterKeys: Map<number, ReadingPaginationKey> = new Map();
  readonly physicalPagination: ReaderPhysicalPaginationOwner<ReadingSurfacePageFragment> =
    new ReaderPhysicalPaginationOwner<ReadingSurfacePageFragment>();
  readonly continuousProjection: ReaderContinuousReadingProjection<ReadingSurfacePageFragment> =
    new ReaderContinuousReadingProjection<ReadingSurfacePageFragment>();
  readonly paginationWork: ReaderPaginationWork = new ReaderPaginationWork();
  readonly pageTurnInput: ReaderPageTurnInput = new ReaderPageTurnInput();
  readonly pageTurnDestination: ReaderPreparedPageDestination<PreparedReaderPageTurn> =
    new ReaderPreparedPageDestination<PreparedReaderPageTurn>();
  readonly chapterPresentation: ReaderChapterPresentationGate<ReaderRetainedChapterFrame> =
    new ReaderChapterPresentationGate<ReaderRetainedChapterFrame>();
  screenLocked: boolean = false;

  get continuousRenderContent(): boolean {
    return this.continuousProjection.fragments.length > 0;
  }

  selectionPublished(selection: number): boolean {
    return this.publishedSelectionToken === selection && this.materializedSelectionToken === selection;
  }

  ownsChapterPage(page: PhysicalReadingPage, chapter: ReadingSessionChapter): boolean {
    return this.currentPage === page && this.currentChapter?.chapterIndex === chapter.chapterIndex;
  }

  chapterStartsAt(startScalar: number): boolean {
    return readerPageOpensChapter(
      startScalar,
      this.currentLayoutMap?.residentStart(),
      this.currentParagraphRanges[0]?.startScalar,
    );
  }

  requireCurrentPage(): PhysicalReadingPage {
    if (this.currentPage === undefined) {
      throw new Error('READER_NO_CURRENT_PAGE');
    }
    return this.currentPage;
  }

  requireCurrentChapter(): ReadingSessionChapter {
    if (this.currentChapter === undefined) {
      throw new Error('READER_NO_CURRENT_CHAPTER');
    }
    return this.currentChapter;
  }

  materializedContext(): ReaderMaterializedChapterContext | undefined {
    if (this.currentChapter === undefined || this.currentLayoutMap === undefined) {
      return undefined;
    }
    return this.buildMaterializedContext(this.currentChapter, this.currentLayoutMap, this.paginationDraft,
      this.activeProgress, this.activeRequestedAnchor);
  }

  // The working draft can belong to an in-flight measurement. Capture it only for callers
  // that previously sampled active pagination; preparation and promotion use the published draft.
  captureMaterializedChapterContext(): ReaderMaterializedChapterContext {
    const chapter = this.requireCurrentChapter();
    return this.buildMaterializedContext(chapter, this.currentLayoutMap ?? readingChapterLayoutMap(chapter),
      this.physicalPagination.draft, this.paginationWork.progress, this.paginationWork.requestedAnchor);
  }

  private buildMaterializedContext(chapter: ReadingSessionChapter, layout: ReadingSurfaceLayoutMap,
    draft: ReadingPaginationPrefix | undefined, progress: number, anchor: number): ReaderMaterializedChapterContext {
    return new ReaderMaterializedChapterContext(
      chapter,
      layout,
      this.currentContentVersion,
      this.currentParagraphRanges.map((range: ParagraphRange): ParagraphRange =>
        new ParagraphRange(range.id, range.startUtf16, range.endUtf16, range.startScalar, range.endScalar)),
      draft,
      this.currentPage?.startScalar ?? 0,
      progress,
      anchor,
    );
  }
}

/** Shared mutable reactive state holder for one mounted reading session.
 * The component owns each @State sub-container so @Track reads stay reactive. */
export class ReadingRenderState {
  readonly chrome: ReadingChromeState;
  readonly pageTurn: ReadingPageTurnState;
  readonly overlay: ReadingOverlayState;
  readonly session: ReadingSessionState;
  readonly published: ReadingPublishedSessionFacts = new ReadingPublishedSessionFacts();

  effectivePageTurnStyle(reduceMotion: boolean): ReaderPageTurnStyle {
    const style = readerPageTurnStyle(this.chrome.readerSettingsSnapshot);
    return reduceMotion || (style === 'simulation' && this.pageTurn.bookTurnRuntimeFailed) ? 'none' : style;
  }

  noAnimationPageTurn(reduceMotion: boolean): boolean {
    return this.effectivePageTurnStyle(reduceMotion) === 'none';
  }

  ttsFollowActive(): boolean { return readerTtsFollowActive(this.session.ttsState); }

  isTtsFollowCurrent(lease: ReaderTtsFollowLease): boolean {
    return this.published.activeTtsFollowLease === lease && this.ttsFollowActive() &&
      lease.sessionGeneration === this.session.ttsState.sessionGeneration &&
      lease.positionGeneration === (this.session.ttsState.positionGeneration ?? 0);
  }

  pageTurnInputPhase(): ReaderPageGesturePhase {
    return this.pageTurn.pageTurnSettlementActive || this.published.pageTurnDestination.value !== undefined ?
      'settling' : this.published.pageTurnInput.gesture.phase;
  }

  pageTurnInputBusy(): boolean { return this.pageTurnInputPhase() !== 'idle'; }

  controlInputEnabled(route: ReaderInputRoute): boolean {
    return readerControlHostInputEnabled({
      mounted: this.session.mounted,
      exitRequested: this.session.exitRequested,
      appForeground: route.appForeground(),
      windowChromeActive: route.windowChromeActive(),
      interactionBlocked: route.interactionBlocked(),
      controlObscured: route.controlObscured(),
    }) && route.externalInputCurrent();
  }

  sessionLaunchAllowsControlInput(): boolean {
    const ownership = this.overlay.sessionLaunch?.ownership;
    return ownership !== 'stage' && ownership !== 'handoffPending';
  }

  /** Single precedence rule shared by the launch host and page chrome footer. */
  activePlaybackCapsuleKind(): ReaderSessionCapsuleType | undefined {
    const autoStatus = this.session.autoPageStatus;
    if (autoStatus === 'running' || autoStatus === 'paused') {
      return 'autoPage';
    }
    const ttsStatus = this.session.ttsState.status;
    if (ttsStatus === 'playing' || ttsStatus === 'paused' ||
      ttsStatus === 'preparing' || ttsStatus === 'resuming' || ttsStatus === 'interrupted') {
      return 'tts';
    }
    const launch = this.overlay.sessionLaunch;
    if (launch !== undefined && launch.ownership === 'stage') {
      return launch.geometry.type;
    }
    return undefined;
  }

  /** Resolves the footer reservation owned by whichever capsule is currently displayed. */
  activeSessionCapsuleFootprint(): ReaderActiveSessionCapsuleFootprint {
    const launch = this.overlay.sessionLaunch;
    if (launch !== undefined && (launch.ownership === 'stage' || launch.ownership === 'handoffPending' ||
      (launch.ownership === 'exitPending' && !launch.sample.finished))) {
      const width = launch.geometry.capsuleWidth > 0
        ? launch.geometry.capsuleWidth
        : this.overlay.sessionLaunchFooterCapsuleWidth;
      const height = launch.geometry.capsuleHeight > 0
        ? launch.geometry.capsuleHeight
        : this.overlay.sessionLaunchFooterCapsuleHeight;
      if (width > 0 && height > 0) {
        return { visible: true, width, height };
      }
    }
    if (this.overlay.sessionLaunchFooterExiting) {
      const width = this.overlay.sessionLaunchFooterCapsuleWidth;
      const height = this.overlay.sessionLaunchFooterCapsuleHeight;
      if (width > 0 && height > 0) {
        return { visible: true, width, height };
      }
    }
    if (this.session.playbackCapsuleActive()) {
      const activeKind = this.activePlaybackCapsuleKind();
      const measured = this.chrome.sessionCapsuleMeasurement;
      if (measured !== undefined && activeKind !== undefined && measured.kind === activeKind &&
        measured.width > 0 && measured.height > 0) {
        return { visible: true, width: measured.width, height: measured.height };
      }
    }
    return { visible: false, width: 0, height: 0 };
  }

  recoveryRequestCurrent(): boolean {
    // Only the explicit presentation request opens the recovery overlay.
    // Business eligibility stays in readerRecoveryView.visible/canRetry.
    return this.overlay.readerRecoveryRequested;
  }

  canRefreshCurrentChapter(): boolean {
    return this.published.mounted && !this.pageTurn.pageTurnSettlementActive;
  }

  pageInteractionEnabled(route: ReaderInputRoute): boolean {
    return this.controlInputEnabled(route) && !this.recoveryRequestCurrent() && !readerControlHostVisible(this.chrome.controlSession);
  }

  showChapterLoading(selection: number): boolean {
    void this.pageTurn.chapterPresentationRevision;
    if (this.session.loadingChapterIndex === undefined) return false;
    const gate = this.published.chapterPresentation;
    const lease = gate.current(this.published.lifecycleGeneration, selection);
    return lease === undefined ? this.session.phase === 'loading' : gate.shouldShowLoading(lease, readerMotionNowMs());
  }

  continuousActive(): boolean {
    return readerRenderStageKind(this.chrome.readerSettingsSnapshot.navigationMode,
      this.published.continuousRenderContent) === 'continuous';
  }

  controlProgress(): number {
    const chapter = this.published.currentChapter;
    const navigation = this.published.catalogNavigation;
    const chapterIndex = chapter !== undefined ? chapter.chapterIndex : navigation?.current?.index;
    if (chapterIndex === undefined) return READER_CONTROL_PROGRESS_MIN;
    const scalar = this.continuousActive()
      ? this.published.continuousVisibleScalar
      : (this.published.currentPage?.startScalar ?? 0);
    const map = this.published.currentLayoutMap;
    const total = Math.max(1, map?.scalarCount() ?? 1);
    const ratio = this.progressAt(chapterIndex, scalar, total);
    return Math.max(READER_CONTROL_PROGRESS_MIN, Math.min(READER_CONTROL_PROGRESS_MAX, ratio * 100));
  }

  progressAt(chapterIndex: number, pageStartScalar: number, chapterScalarCount: number): number {
    const metrics = this.session.contentMetrics;
    if (metrics !== undefined) {
      return wholeBookProgressPercent(metrics, chapterIndex, pageStartScalar) / 100;
    }
    const ratio = chapterScalarCount <= 0 ? 0 : Math.max(0, Math.min(1, pageStartScalar / chapterScalarCount));
    const navigation = this.published.catalogNavigation;
    const toc = this.chrome.tocEntries;
    if (navigation !== undefined) {
      const item = this.catalogNavigationItem(navigation, chapterIndex);
      if (item !== undefined) {
        if (navigation.chapterCount > 0 && item.position >= 0 && item.position < navigation.chapterCount) {
          return Math.max(0, Math.min(1, (item.position + ratio) / navigation.chapterCount));
        }
        if (navigation.readableChapterCount > 0 && item.readablePosition !== undefined &&
          item.readablePosition >= 0 && item.readablePosition < navigation.readableChapterCount) {
          return Math.max(0, Math.min(1, (item.readablePosition + ratio) / navigation.readableChapterCount));
        }
      }
      // Only a directory already matching the full catalog may supply a
      // denominator; the first-frame window must never stand in for it.
      if (toc.length > 0 && toc.length === navigation.chapterCount) {
        const idx = toc.findIndex((entry: LocalReadingTocEntry): boolean => entry.index === chapterIndex);
        if (idx >= 0) {
          return Math.max(0, Math.min(1, (idx + ratio) / toc.length));
        }
      }
      return ratio;
    }
    if (toc.length > 0) {
      const idx = toc.findIndex((entry: LocalReadingTocEntry): boolean => entry.index === chapterIndex);
      if (idx >= 0) {
        return Math.max(0, Math.min(1, (idx + ratio) / toc.length));
      }
    }
    return ratio;
  }

  private catalogNavigationItem(navigation: ReadingEntryNavigation, chapterIndex: number):
    ReadingEntryNavigationItem | undefined {
    if (navigation.current !== undefined && navigation.current.index === chapterIndex) return navigation.current;
    if (navigation.before !== undefined) {
      for (const item of navigation.before) {
        if (item.index === chapterIndex) return item;
      }
    }
    if (navigation.after !== undefined) {
      for (const item of navigation.after) {
        if (item.index === chapterIndex) return item;
      }
    }
    return undefined;
  }

  private matchesBookmarkChapter(mark: LocalReadingBookmark, route: ReaderBookmarkRoute): boolean {
    const chapter = this.published.currentChapter;
    if (chapter === undefined || mark.chapterIndex !== chapter.chapterIndex) return false;
    const identity = route.bookmarkIdentity();
    if (identity === undefined) return false;
    if (identity.sourceId !== chapter.sourceId || identity.bookId !== chapter.bookId) return false;
    return readerBookmarkMatchesChapterVersion(mark, chapter);
  }

  bookmarkViewportRange(): ReaderBookmarkViewportRange | undefined {
    const chapter = this.published.currentChapter;
    if (chapter === undefined) return undefined;
    if (this.continuousActive()) {
      const projection = this.published.continuousProjection;
      if (projection.fragments.length === 0 || projection.chapterIndex !== chapter.chapterIndex) {
        return undefined;
      }
      const rawScalar = this.published.continuousVisibleScalar;
      const startScalar = Number.isFinite(rawScalar) ? Math.max(0, Math.round(rawScalar)) : 0;
      const endIdx = Math.min(projection.fragments.length - 1, Math.max(0, projection.visibleEnd));
      const endScalar = Math.max(startScalar + 1, projection.fragments[endIdx]?.endScalar ?? startScalar + 1);
      return {
        chapterIndex: chapter.chapterIndex,
        startScalar,
        endScalar,
        continuous: true,
        anchorToken: `c:${startScalar}:${endScalar}`,
      };
    }
    const page = this.published.currentPage;
    if (page === undefined) return undefined;
    return {
      chapterIndex: chapter.chapterIndex,
      startScalar: page.startScalar,
      endScalar: page.endScalar,
      continuous: false,
      anchorToken: `${page.startScalar}:${page.endScalar}`,
    };
  }

  pageBookmarkDecision(route: ReaderPageBookmarkRoute): ReaderPageBookmarkDecision {
    const range = this.bookmarkViewportRange();
    const anchor = this.bookmarkFeedbackAnchor(route);
    const identity = route.bookmarkIdentity();
    const recovery = route.bookmarkRecovery?.();
    const recoveryPending = recovery?.bookmarks.visible === true;
    const writeEnabled = recovery === undefined || recovery.presentationId.length === 0 ?
      true : recovery.bookmarkWriteEnabled !== false;
    return resolveReaderPageBookmarkDecision({
      marks: this.published.chapterBookmarks,
      startScalar: range?.startScalar ?? 0,
      endScalar: range?.endScalar ?? 0,
      hasValidLocation: range !== undefined && anchor.length > 0 && identity !== undefined,
      writeEnabled,
      recoveryPending,
      submitting: this.bookmarkPendingAt(anchor),
      matches: (mark: LocalReadingBookmark): boolean => this.matchesBookmarkChapter(mark, route),
    });
  }

  pageBookmarkEnabled(route: ReaderPageBookmarkRoute): boolean {
    return this.pageBookmarkDecision(route).canToggleSingle;
  }

  pageBookmarkStatus(route: ReaderBookmarkRoute): ReaderBookmarkStatus {
    const range = this.bookmarkViewportRange();
    if (range === undefined) return 'unknown';
    return readerBookmarkPageStatus(
      this.published.chapterBookmarks,
      range.startScalar,
      range.endScalar,
      (mark: LocalReadingBookmark): boolean => this.matchesBookmarkChapter(mark, route),
    );
  }

  bookmarkFeedbackAnchor(route: ReaderBookKeyRoute): string {
    const range = this.bookmarkViewportRange();
    if (range === undefined) return '';
    return `${route.sourceId()}:${route.bookId()}:${range.chapterIndex}:${range.anchorToken}`;
  }

  bookmarkPendingAt(anchor: string): boolean {
    return anchor.length > 0 && this.published.bookmarkPendingAnchor === anchor &&
      this.pageTurn.bookmarkPendingTarget.length > 0;
  }

  constructor(
    chrome: ReadingChromeState = new ReadingChromeState(),
    pageTurn: ReadingPageTurnState = new ReadingPageTurnState(),
    overlay: ReadingOverlayState = new ReadingOverlayState(),
    session: ReadingSessionState = new ReadingSessionState(),
  ) {
    this.chrome = chrome;
    this.pageTurn = pageTurn;
    this.overlay = overlay;
    this.session = session;
  }
}
