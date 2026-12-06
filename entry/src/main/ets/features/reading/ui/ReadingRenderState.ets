import { batteryInfo } from '@kit.BasicServicesKit';
import type { LocalReadingContentMetrics, LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { ReaderChineseConversionMode } from '../../../common/reading/ReaderChineseConversionTypes';
import { createDefaultReaderSettingsSnapshot, type ReaderSettingsSnapshot } from '../../../common/reading/ReaderSettingsState';
import type { ReaderHttpTtsConfig } from '../../../common/tts/ReaderHttpTtsTypes';
import type { ReaderTtsVoiceOption } from '../../../common/tts/ReaderTtsPreferencesState';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import { createDefaultReaderAppearanceSnapshot, type ReaderAppearanceSnapshot } from '../application/ReaderAppearanceState';
import { formatReaderPageClock } from '../application/ReaderPageClock';
import { createReaderTtsState, READER_TTS_TIMER_DEFAULT_MINUTES, type ReaderTtsState, type ReaderTtsTimerMode } from '../application/ReaderTtsState';
import type { ReadingCapsuleMeasurement } from '../application/ReadingAuxiliaryFlowBridge';
import type { ReadingPhase } from '../application/ReadingExperienceRenderSnapshots';
import type { ReadingSessionChapter } from '../application/ReadingChapterWindow';
import { ParagraphRange } from '../application/ReadingMeasurementFacts';
import type { ReadingPaginationPrefix } from '../application/ReadingPaginationIndex';
import type { ReadingSurfaceLayoutMap } from '../application/ReadingSurfaceLayoutMap';
import { createReaderControlReplaceState, type ReaderControlReplaceState } from '../presentation/ReaderControlReplaceState';
import type { ReaderBookmarkRibbonFrame } from '../presentation/ReaderBookmarkProjection';
import { ReaderMaterializedChapterContext } from '../presentation/ReaderPagePresentationModels';
import type { PhysicalReadingPage } from '../presentation/ReadingPhysicalPageModels';
import { readingFailureHint } from '../presentation/ReadingFailurePresentation';
import type { ReaderAutoPageStatus } from './ReaderAutoPageState';
import {
  createReaderControlSessionState, type ReaderControlLaunchSource,
  type ReaderControlSessionState, type ReaderControlTemporaryInputKind,
} from './ReaderControlState';
import type { ReaderPageTurnDirection } from './ReaderPageGestureState';
import type { ReaderPageTurnSlot } from './ReaderPageTurnStage';
import type { ReaderSessionLaunchTransaction } from './ReaderSessionLaunchController';
import type { ReadingSurfacePageFragment } from './ReadingSurface';

export type ReaderBookmarkHintTone = 'meta' | 'primary' | 'accent';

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
  @Track pageTurnInputRevision: number = 0;
  @Track pageTurnReadinessRevision: number = 0;
  @Track pageTurnRenderRevision: number = 0;
  @Track measurementEpoch: number = 0;
  @Track bookTurnRuntimeFailed: boolean = false;
  @Track pageTurnSessionCapsuleFrozen: boolean = false;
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
  @Track ttsConfigurationRecovery: ReaderRecoveryView = { message: '', visible: false, canRetry: false, generation: 0 };
  @Track replaceRecovery: ReaderRecoveryView = { message: '', visible: false, canRetry: false, generation: 0 };
  @Track sessionLaunch: ReaderSessionLaunchTransaction | undefined = undefined;
  @Track sessionLaunchControlSource: ReaderControlLaunchSource | undefined = undefined;
  @Track sessionLaunchStageOpacity: number = 1;
  @Track sessionLaunchFooterExiting: boolean = false;
  @Track sessionLaunchFooterOffset: number = 0;
  @Track sessionLaunchFooterExitProgress: number = 0;
  @Track sessionLaunchFooterOpacity: number = 1;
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
}

/** Non-reactive published lifecycle & pagination snapshot shared across reading coordinators without cross-controller hops. */
export class ReadingPublishedSessionFacts {
  mounted: boolean = false;
  exiting: boolean = false;
  ready: boolean = false;
  lifecycleGeneration: number = 0;
  currentChapter: ReadingSessionChapter | undefined = undefined;
  currentPage: PhysicalReadingPage | undefined = undefined;
  currentLayoutMap: ReadingSurfaceLayoutMap | undefined = undefined;
  currentContentVersion: string = '';
  currentParagraphRanges: ParagraphRange[] = [];
  paginationDraft: ReadingPaginationPrefix | undefined = undefined;
  activeProgress: number = 0;
  activeRequestedAnchor: number = 0;
  preparationGeneration: number = 0;
  continuousRenderContent: boolean = false;
  screenLocked: boolean = false;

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
    return new ReaderMaterializedChapterContext(
      this.currentChapter,
      this.currentLayoutMap,
      this.currentContentVersion,
      this.currentParagraphRanges.map((range: ParagraphRange): ParagraphRange =>
        new ParagraphRange(range.id, range.startUtf16, range.endUtf16, range.startScalar, range.endScalar)),
      this.paginationDraft,
      this.currentPage?.startScalar ?? 0,
      this.activeProgress,
      this.activeRequestedAnchor,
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
