import { batteryInfo } from '@kit.BasicServicesKit';
import { createReaderTtsState, READER_TTS_TIMER_DEFAULT_MINUTES, type ReaderTtsState, type ReaderTtsTimerMode } from '../application/ReaderTtsState';
import type { ReaderTtsVoiceOption } from '../../../common/tts/ReaderTtsPreferencesState';
import { createDefaultReaderAppearanceSnapshot, type ReaderAppearanceSnapshot } from '../application/ReaderAppearanceState';
import { createDefaultReaderSettingsSnapshot, type ReaderSettingsSnapshot, type ReaderPageTurnStyle } from '../../../common/reading/ReaderSettingsState';
import type { ReadingPhase, ReadingOptionalRenderValue } from '../application/ReadingExperienceRenderSnapshots';
import type { ReaderControlLaunchSource } from './ReaderControlPanelNativeContract';
import { type LocalReadingContentMetrics, type LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { ReaderChineseConversionMode } from '../../../common/reading/ReaderChineseConversionTypes';
import type { ReaderHttpTtsConfig } from '../../../common/tts/ReaderHttpTtsTypes';
import { ReadingSurfacePageFragment } from './ReadingSurface';
import { type ReaderPageTurnDirection } from './ReaderPageGestureState';
import { type ReaderPageTurnSlot } from './ReaderPageTurnStage';
import { ReaderBookmarkRibbonFrame } from '../presentation/ReaderPageBookmarkModel';
import { type ReaderControlNavigationIntent } from './ReaderControlPresentationCoordinator';
import { type ReaderControlPresentationReceipt } from './ReaderControlMinimumMeasurement';
import { formatReaderPageClock } from '../application/ReaderPageClock';
import { createReaderControlReplaceState, type ReaderControlReplaceState } from '../presentation/ReaderControlReplaceState';
import { type ReaderBookmarkHintTone, type ReaderBookmarkRenderProjection } from './ReaderBookmarkInteractionHost';
import { createReaderControlSessionState, type ReaderControlSessionState, type ReaderControlTemporaryInputKind } from './ReaderControlSessionState';
import { readingFailureHint } from '../presentation/ReadingFailurePresentation';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import { type ReadingCapsuleMeasurement } from '../application/ReadingAuxiliaryFlowBridge';
import { type ReaderSessionLaunchTransaction } from './ReaderSessionLaunchController';

function readBatteryPercentSafe(): number {
  try {
    return Number.isFinite(batteryInfo.batterySOC) && batteryInfo.batterySOC >= 0 ?
      Math.max(0, Math.min(100, Math.round(batteryInfo.batterySOC))) : -1;
  } catch (_error) {
    return -1;
  }
}

export interface ReadingChromeRenderUpdate {
  readonly controlSession?: ReaderControlSessionState;
  readonly chapterTitle?: string;
  readonly showChapterTitle?: boolean;
  readonly continuousChromeProgressText?: string;
  readonly viewportWidth?: number;
  readonly viewportHeight?: number;
  readonly controlBookmarkLoadFailed?: boolean;
  readonly controlOpenRevision?: number;
  readonly controlTemporaryLayerPresented?: ReaderControlTemporaryInputKind;
  readonly dismissControlTemporaryRevision?: number;
  readonly retireControlTemporaryRevision?: number;
  readonly quickSearchQuery?: string;
  readonly quickSearchRevision?: number;
  readonly brightnessPercent?: number;
  readonly brightnessAutomatic?: boolean;
  readonly brightnessRevision?: number;
  readonly controlReplaceState?: ReaderControlReplaceState;
  readonly appearanceSnapshot?: ReaderAppearanceSnapshot;
  readonly chineseConversionMode?: ReaderChineseConversionMode;
  readonly chineseConversionOperationId?: string;
  readonly readerSettingsSnapshot?: ReaderSettingsSnapshot;
  readonly pageChromeClockText?: string;
  readonly pageChromeBatteryPercent?: number;
  readonly sessionCapsuleMeasurement?: ReadingOptionalRenderValue<ReadingCapsuleMeasurement>;
  readonly sessionControlClosing?: boolean;
  readonly windowControlsPresented?: boolean;
  readonly controlMinimumRevision?: number;
  readonly controlDirectoryEntriesRevision?: number;
  readonly controlMinimumReady?: boolean;
  readonly controlPresentationReceipt?: ReadingOptionalRenderValue<ReaderControlPresentationReceipt>;
  readonly controlNavigationIntent?: ReadingOptionalRenderValue<ReaderControlNavigationIntent>;
  readonly readerWindowPolicyPending?: boolean;
  readonly tocEntries?: LocalReadingTocEntry[];
}

/** Visible chrome geometry and accepted reader preferences. */
@Observed
export class ReadingChromeRenderSnapshot {
  @Track readonly controlSession: ReaderControlSessionState;
  @Track readonly chapterTitle: string;
  @Track readonly showChapterTitle: boolean;
  @Track readonly continuousChromeProgressText: string;
  @Track readonly viewportWidth: number;
  @Track readonly viewportHeight: number;
  @Track readonly controlBookmarkLoadFailed: boolean;
  @Track readonly controlOpenRevision: number;
  @Track readonly controlTemporaryLayerPresented: ReaderControlTemporaryInputKind;
  @Track readonly dismissControlTemporaryRevision: number;
  @Track readonly retireControlTemporaryRevision: number;
  @Track readonly quickSearchQuery: string;
  @Track readonly quickSearchRevision: number;
  @Track readonly brightnessPercent: number;
  @Track readonly brightnessAutomatic: boolean;
  @Track readonly brightnessRevision: number;
  @Track readonly controlReplaceState: ReaderControlReplaceState;
  @Track readonly appearanceSnapshot: ReaderAppearanceSnapshot;
  @Track readonly chineseConversionMode: ReaderChineseConversionMode;
  @Track readonly chineseConversionOperationId: string;
  @Track readonly readerSettingsSnapshot: ReaderSettingsSnapshot;
  @Track readonly pageChromeClockText: string;
  @Track readonly pageChromeBatteryPercent: number;
  @Track readonly sessionCapsuleMeasurement: ReadingCapsuleMeasurement | undefined;
  @Track readonly sessionControlClosing: boolean;
  @Track readonly windowControlsPresented: boolean;
  @Track readonly controlMinimumRevision: number;
  @Track readonly controlDirectoryEntriesRevision: number;
  @Track readonly controlMinimumReady: boolean;
  @Track readonly controlPresentationReceipt: ReaderControlPresentationReceipt | undefined;
  @Track readonly controlNavigationIntent: ReaderControlNavigationIntent | undefined;
  @Track readonly readerWindowPolicyPending: boolean;
  @Track readonly tocEntries: LocalReadingTocEntry[];

  constructor(previous?: ReadingChromeRenderSnapshot, update?: ReadingChromeRenderUpdate) {
    this.controlSession = update?.controlSession ?? previous?.controlSession ?? createReaderControlSessionState();
    this.chapterTitle = update?.chapterTitle ?? previous?.chapterTitle ?? '';
    this.showChapterTitle = update?.showChapterTitle ?? previous?.showChapterTitle ?? false;
    this.continuousChromeProgressText = update?.continuousChromeProgressText ?? previous?.continuousChromeProgressText ?? '';
    this.viewportWidth = update?.viewportWidth ?? previous?.viewportWidth ?? 0;
    this.viewportHeight = update?.viewportHeight ?? previous?.viewportHeight ?? 0;
    this.controlBookmarkLoadFailed = update?.controlBookmarkLoadFailed ?? previous?.controlBookmarkLoadFailed ?? false;
    this.controlOpenRevision = update?.controlOpenRevision ?? previous?.controlOpenRevision ?? 0;
    this.controlTemporaryLayerPresented = update?.controlTemporaryLayerPresented ?? previous?.controlTemporaryLayerPresented ?? '';
    this.dismissControlTemporaryRevision = update?.dismissControlTemporaryRevision ?? previous?.dismissControlTemporaryRevision ?? 0;
    this.retireControlTemporaryRevision = update?.retireControlTemporaryRevision ?? previous?.retireControlTemporaryRevision ?? 0;
    this.quickSearchQuery = update?.quickSearchQuery ?? previous?.quickSearchQuery ?? '';
    this.quickSearchRevision = update?.quickSearchRevision ?? previous?.quickSearchRevision ?? 0;
    this.brightnessPercent = update?.brightnessPercent ?? previous?.brightnessPercent ?? 50;
    this.brightnessAutomatic = update?.brightnessAutomatic ?? previous?.brightnessAutomatic ?? true;
    this.brightnessRevision = update?.brightnessRevision ?? previous?.brightnessRevision ?? 0;
    this.controlReplaceState = update?.controlReplaceState ?? previous?.controlReplaceState ?? createReaderControlReplaceState();
    this.appearanceSnapshot = update?.appearanceSnapshot ?? previous?.appearanceSnapshot ?? createDefaultReaderAppearanceSnapshot();
    this.chineseConversionMode = update?.chineseConversionMode ?? previous?.chineseConversionMode ?? 'none';
    this.chineseConversionOperationId = update?.chineseConversionOperationId ?? previous?.chineseConversionOperationId ?? '';
    this.readerSettingsSnapshot = update?.readerSettingsSnapshot ?? previous?.readerSettingsSnapshot ?? createDefaultReaderSettingsSnapshot();
    this.pageChromeClockText = update?.pageChromeClockText ?? previous?.pageChromeClockText ?? formatReaderPageClock(Date.now());
    this.pageChromeBatteryPercent = update?.pageChromeBatteryPercent ?? previous?.pageChromeBatteryPercent ?? readBatteryPercentSafe();
    this.sessionCapsuleMeasurement = update?.sessionCapsuleMeasurement === undefined ? previous?.sessionCapsuleMeasurement : update.sessionCapsuleMeasurement.value;
    this.sessionControlClosing = update?.sessionControlClosing ?? previous?.sessionControlClosing ?? false;
    this.windowControlsPresented = update?.windowControlsPresented ?? previous?.windowControlsPresented ?? false;
    this.controlMinimumRevision = update?.controlMinimumRevision ?? previous?.controlMinimumRevision ?? 0;
    this.controlDirectoryEntriesRevision = update?.controlDirectoryEntriesRevision ?? previous?.controlDirectoryEntriesRevision ?? 0;
    this.controlMinimumReady = update?.controlMinimumReady ?? previous?.controlMinimumReady ?? false;
    this.controlPresentationReceipt = update?.controlPresentationReceipt === undefined ? previous?.controlPresentationReceipt : update.controlPresentationReceipt.value;
    this.controlNavigationIntent = update?.controlNavigationIntent === undefined ? previous?.controlNavigationIntent : update.controlNavigationIntent.value;
    this.readerWindowPolicyPending = update?.readerWindowPolicyPending ?? previous?.readerWindowPolicyPending ?? false;
    this.tocEntries = update?.tocEntries ?? previous?.tocEntries ?? [];
  }
}

export interface ReadingPageTurnRenderUpdate {
  readonly visibleFragments?: ReadingSurfacePageFragment[];
  readonly continuousRenderRevision?: number;
  readonly pageTurnOffsetX?: number;
  readonly pageTurnPresentationWidth?: number;
  readonly pageTurnDirection?: ReadingOptionalRenderValue<ReaderPageTurnDirection>;
  readonly pageTurnCurrentSlot?: ReaderPageTurnSlot;
  readonly pageTurnSettlementActive?: boolean;
  readonly bookmarkPageOffsetY?: number;
  readonly bookmarkPullMounted?: boolean;
  readonly bookmarkRibbonFrame?: ReadingOptionalRenderValue<ReaderBookmarkRibbonFrame>;
  readonly bookmarkRibbonLatchScale?: number;
  readonly bookmarkPullHintOpacity?: number;
  readonly bookmarkPullHintText?: string;
  readonly bookmarkPullHintTone?: ReaderBookmarkHintTone;
  readonly bookmarkPendingTarget?: string;
  readonly bookmarkPreviewChanged?: boolean;
  readonly bookmarkPresentationRevision?: number;
  readonly bookTurnSurfaceOpacity?: number;
  readonly pageTurnInputOwned?: boolean;
  readonly textSelectionActive?: boolean;
  readonly pageTurnInputRevision?: number;
  readonly pageTurnReadinessRevision?: number;
  readonly pageTurnRenderRevision?: number;
  readonly measurementEpoch?: number;
  readonly bookTurnRuntimeFailed?: boolean;
  readonly pageTurnSessionCapsuleFrozen?: boolean;
  readonly chapterPresentationRevision?: number;
}

/** Mounted page, document revisions and the in-flight turn surface. */
@Observed
export class ReadingPageTurnRenderSnapshot implements ReaderBookmarkRenderProjection {
  @Track readonly visibleFragments: ReadingSurfacePageFragment[];
  @Track readonly continuousRenderRevision: number;
  @Track readonly pageTurnOffsetX: number;
  @Track readonly pageTurnPresentationWidth: number;
  @Track readonly pageTurnDirection: ReaderPageTurnDirection | undefined;
  @Track readonly pageTurnCurrentSlot: ReaderPageTurnSlot;
  @Track readonly pageTurnSettlementActive: boolean;
  @Track readonly bookmarkPageOffsetY: number;
  @Track readonly bookmarkPullMounted: boolean;
  @Track readonly bookmarkRibbonFrame: ReaderBookmarkRibbonFrame | undefined;
  @Track readonly bookmarkRibbonLatchScale: number;
  @Track readonly bookmarkPullHintOpacity: number;
  @Track readonly bookmarkPullHintText: string;
  @Track readonly bookmarkPullHintTone: ReaderBookmarkHintTone;
  @Track readonly bookmarkPendingTarget: string;
  @Track readonly bookmarkPreviewChanged: boolean;
  @Track readonly bookmarkPresentationRevision: number;
  @Track readonly bookTurnSurfaceOpacity: number;
  @Track readonly pageTurnInputOwned: boolean;
  @Track readonly textSelectionActive: boolean;
  @Track readonly pageTurnInputRevision: number;
  @Track readonly pageTurnReadinessRevision: number;
  @Track readonly pageTurnRenderRevision: number;
  @Track readonly measurementEpoch: number;
  @Track readonly bookTurnRuntimeFailed: boolean;
  @Track readonly pageTurnSessionCapsuleFrozen: boolean;
  @Track readonly chapterPresentationRevision: number;

  constructor(previous?: ReadingPageTurnRenderSnapshot, update?: ReadingPageTurnRenderUpdate) {
    this.visibleFragments = update?.visibleFragments ?? previous?.visibleFragments ?? [];
    this.continuousRenderRevision = update?.continuousRenderRevision ?? previous?.continuousRenderRevision ?? 0;
    this.pageTurnOffsetX = update?.pageTurnOffsetX ?? previous?.pageTurnOffsetX ?? 0;
    this.pageTurnPresentationWidth = update?.pageTurnPresentationWidth ?? previous?.pageTurnPresentationWidth ?? 0;
    this.pageTurnDirection = update?.pageTurnDirection === undefined ? previous?.pageTurnDirection : update.pageTurnDirection.value;
    this.pageTurnCurrentSlot = update?.pageTurnCurrentSlot ?? previous?.pageTurnCurrentSlot ?? 'a';
    this.pageTurnSettlementActive = update?.pageTurnSettlementActive ?? previous?.pageTurnSettlementActive ?? false;
    this.bookmarkPageOffsetY = update?.bookmarkPageOffsetY ?? previous?.bookmarkPageOffsetY ?? 0;
    this.bookmarkPullMounted = update?.bookmarkPullMounted ?? previous?.bookmarkPullMounted ?? false;
    this.bookmarkRibbonFrame = update?.bookmarkRibbonFrame === undefined ? previous?.bookmarkRibbonFrame : update.bookmarkRibbonFrame.value;
    this.bookmarkRibbonLatchScale = update?.bookmarkRibbonLatchScale ?? previous?.bookmarkRibbonLatchScale ?? 1;
    this.bookmarkPullHintOpacity = update?.bookmarkPullHintOpacity ?? previous?.bookmarkPullHintOpacity ?? 0;
    this.bookmarkPullHintText = update?.bookmarkPullHintText ?? previous?.bookmarkPullHintText ?? '';
    this.bookmarkPullHintTone = update?.bookmarkPullHintTone ?? previous?.bookmarkPullHintTone ?? 'meta';
    this.bookmarkPendingTarget = update?.bookmarkPendingTarget ?? previous?.bookmarkPendingTarget ?? '';
    this.bookmarkPreviewChanged = update?.bookmarkPreviewChanged ?? previous?.bookmarkPreviewChanged ?? false;
    this.bookmarkPresentationRevision = update?.bookmarkPresentationRevision ?? previous?.bookmarkPresentationRevision ?? 0;
    this.bookTurnSurfaceOpacity = update?.bookTurnSurfaceOpacity ?? previous?.bookTurnSurfaceOpacity ?? 1;
    this.pageTurnInputOwned = update?.pageTurnInputOwned ?? previous?.pageTurnInputOwned ?? false;
    this.textSelectionActive = update?.textSelectionActive ?? previous?.textSelectionActive ?? false;
    this.pageTurnInputRevision = update?.pageTurnInputRevision ?? previous?.pageTurnInputRevision ?? 0;
    this.pageTurnReadinessRevision = update?.pageTurnReadinessRevision ?? previous?.pageTurnReadinessRevision ?? 0;
    this.pageTurnRenderRevision = update?.pageTurnRenderRevision ?? previous?.pageTurnRenderRevision ?? 0;
    this.measurementEpoch = update?.measurementEpoch ?? previous?.measurementEpoch ?? 0;
    this.bookTurnRuntimeFailed = update?.bookTurnRuntimeFailed ?? previous?.bookTurnRuntimeFailed ?? false;
    this.pageTurnSessionCapsuleFrozen = update?.pageTurnSessionCapsuleFrozen ?? previous?.pageTurnSessionCapsuleFrozen ?? false;
    this.chapterPresentationRevision = update?.chapterPresentationRevision ?? previous?.chapterPresentationRevision ?? 0;
  }
}

export interface ReadingOverlayRenderUpdate {
  readonly sourceSwitchRevealOpacity?: number;
  readonly sourceSwitchVisualSelectionToken?: number;
  readonly bookmarkUnavailableMessage?: string;
  readonly failureCode?: string;
  readonly failureHint?: string;
  readonly readerRecoveryRequested?: boolean;
  readonly readerRecoveryView?: ReaderRecoveryView;
  readonly readerRecoveryActionLabel?: string;
  readonly readerSettingsRecovery?: ReaderRecoveryView;
  readonly ttsPreferencesRecovery?: ReaderRecoveryView;
  readonly readerSettingsRecoveryBusy?: boolean;
  readonly appearanceSaveRecovery?: ReaderRecoveryView;
  readonly appearanceSaveRecoveryBusy?: boolean;
  readonly ttsPreferencesRecoveryBusy?: boolean;
  readonly ttsConfigurationLoading?: boolean;
  readonly ttsConfigurationLoadFailed?: boolean;
  readonly ttsConfigurationRecovery?: ReaderRecoveryView;
  readonly replaceRecovery?: ReaderRecoveryView;
  readonly sessionLaunch?: ReadingOptionalRenderValue<ReaderSessionLaunchTransaction>;
  readonly sessionLaunchControlSource?: ReadingOptionalRenderValue<ReaderControlLaunchSource>;
  readonly sessionLaunchStageOpacity?: number;
  readonly sessionLaunchFooterExiting?: boolean;
  readonly sessionLaunchFooterOffset?: number;
  readonly sessionLaunchFooterExitProgress?: number;
  readonly sessionLaunchFooterOpacity?: number;
}

/** Recovery, source-switch and session-launch effects above the paper. */
@Observed
export class ReadingOverlayRenderSnapshot {
  @Track readonly sourceSwitchRevealOpacity: number;
  @Track readonly sourceSwitchVisualSelectionToken: number;
  @Track readonly bookmarkUnavailableMessage: string;
  @Track readonly failureCode: string;
  @Track readonly failureHint: string;
  @Track readonly readerRecoveryRequested: boolean;
  @Track readonly readerRecoveryView: ReaderRecoveryView;
  @Track readonly readerRecoveryActionLabel: string;
  @Track readonly readerSettingsRecovery: ReaderRecoveryView;
  @Track readonly ttsPreferencesRecovery: ReaderRecoveryView;
  @Track readonly readerSettingsRecoveryBusy: boolean;
  @Track readonly appearanceSaveRecovery: ReaderRecoveryView;
  @Track readonly appearanceSaveRecoveryBusy: boolean;
  @Track readonly ttsPreferencesRecoveryBusy: boolean;
  @Track readonly ttsConfigurationLoading: boolean;
  @Track readonly ttsConfigurationLoadFailed: boolean;
  @Track readonly ttsConfigurationRecovery: ReaderRecoveryView;
  @Track readonly replaceRecovery: ReaderRecoveryView;
  @Track readonly sessionLaunch: ReaderSessionLaunchTransaction | undefined;
  @Track readonly sessionLaunchControlSource: ReaderControlLaunchSource | undefined;
  @Track readonly sessionLaunchStageOpacity: number;
  @Track readonly sessionLaunchFooterExiting: boolean;
  @Track readonly sessionLaunchFooterOffset: number;
  @Track readonly sessionLaunchFooterExitProgress: number;
  @Track readonly sessionLaunchFooterOpacity: number;

  constructor(previous?: ReadingOverlayRenderSnapshot, update?: ReadingOverlayRenderUpdate) {
    this.sourceSwitchRevealOpacity = update?.sourceSwitchRevealOpacity ?? previous?.sourceSwitchRevealOpacity ?? 0;
    this.sourceSwitchVisualSelectionToken = update?.sourceSwitchVisualSelectionToken ?? previous?.sourceSwitchVisualSelectionToken ?? -1;
    this.bookmarkUnavailableMessage = update?.bookmarkUnavailableMessage ?? previous?.bookmarkUnavailableMessage ?? '';
    this.failureCode = update?.failureCode ?? previous?.failureCode ?? '';
    this.failureHint = update?.failureHint ?? previous?.failureHint ?? readingFailureHint('');
    this.readerRecoveryRequested = update?.readerRecoveryRequested ?? previous?.readerRecoveryRequested ?? false;
    this.readerRecoveryView = update?.readerRecoveryView ?? previous?.readerRecoveryView ?? { message: '', visible: false, canRetry: false, generation: 0 };
    this.readerRecoveryActionLabel = update?.readerRecoveryActionLabel ?? previous?.readerRecoveryActionLabel ?? '重试';
    this.readerSettingsRecovery = update?.readerSettingsRecovery ?? previous?.readerSettingsRecovery ?? { message: '', visible: false, canRetry: false, generation: 0 };
    this.ttsPreferencesRecovery = update?.ttsPreferencesRecovery ?? previous?.ttsPreferencesRecovery ?? { message: '', visible: false, canRetry: false, generation: 0 };
    this.readerSettingsRecoveryBusy = update?.readerSettingsRecoveryBusy ?? previous?.readerSettingsRecoveryBusy ?? false;
    this.appearanceSaveRecovery = update?.appearanceSaveRecovery ?? previous?.appearanceSaveRecovery ?? { message: '', visible: false, canRetry: false, generation: 0 };
    this.appearanceSaveRecoveryBusy = update?.appearanceSaveRecoveryBusy ?? previous?.appearanceSaveRecoveryBusy ?? false;
    this.ttsPreferencesRecoveryBusy = update?.ttsPreferencesRecoveryBusy ?? previous?.ttsPreferencesRecoveryBusy ?? false;
    this.ttsConfigurationLoading = update?.ttsConfigurationLoading ?? previous?.ttsConfigurationLoading ?? false;
    this.ttsConfigurationLoadFailed = update?.ttsConfigurationLoadFailed ?? previous?.ttsConfigurationLoadFailed ?? false;
    this.ttsConfigurationRecovery = update?.ttsConfigurationRecovery ?? previous?.ttsConfigurationRecovery ?? { message: '', visible: false, canRetry: false, generation: 0 };
    this.replaceRecovery = update?.replaceRecovery ?? previous?.replaceRecovery ?? { message: '', visible: false, canRetry: false, generation: 0 };
    this.sessionLaunch = update?.sessionLaunch === undefined ? previous?.sessionLaunch : update.sessionLaunch.value;
    this.sessionLaunchControlSource = update?.sessionLaunchControlSource === undefined ?
      previous?.sessionLaunchControlSource : update.sessionLaunchControlSource.value;
    this.sessionLaunchStageOpacity = update?.sessionLaunchStageOpacity ?? previous?.sessionLaunchStageOpacity ?? 1;
    this.sessionLaunchFooterExiting = update?.sessionLaunchFooterExiting ?? previous?.sessionLaunchFooterExiting ?? false;
    this.sessionLaunchFooterOffset = update?.sessionLaunchFooterOffset ?? previous?.sessionLaunchFooterOffset ?? 0;
    this.sessionLaunchFooterExitProgress = update?.sessionLaunchFooterExitProgress ?? previous?.sessionLaunchFooterExitProgress ?? 0;
    this.sessionLaunchFooterOpacity = update?.sessionLaunchFooterOpacity ?? previous?.sessionLaunchFooterOpacity ?? 1;
  }
}

export interface ReadingSessionRenderUpdate {
  readonly phase?: ReadingPhase;
  readonly autoPageRevision?: number;
  readonly ttsState?: ReaderTtsState;
  readonly ttsTimerMode?: ReaderTtsTimerMode;
  readonly ttsTimerMinutes?: number;
  readonly ttsTimerSeconds?: number;
  readonly ttsFollowHighlight?: boolean;
  readonly ttsPauseOnInterruption?: boolean;
  readonly ttsAllowMixing?: boolean;
  readonly ttsBackgroundPlayback?: boolean;
  readonly ttsKeepScreenOn?: boolean;
  readonly ttsFailurePolicy?: 'skip' | 'stop';
  readonly ttsEngine?: string;
  readonly ttsHttpEngines?: ReaderHttpTtsConfig[];
  readonly ttsVoiceOptions?: ReaderTtsVoiceOption[];
  readonly ttsLanguage?: string;
  readonly ttsPerson?: number;
  readonly entryCatalogLoading?: boolean;
  readonly entryCatalogLoadFailed?: boolean;
  readonly contentMetrics?: ReadingOptionalRenderValue<LocalReadingContentMetrics>;
  readonly loadingChapterIndex?: ReadingOptionalRenderValue<number>;
  readonly mounted?: boolean;
  readonly exitRequested?: boolean;
}

/** Mounted route, body readiness and playback facts. */
@Observed
export class ReadingSessionRenderSnapshot {
  @Track readonly phase: ReadingPhase;
  @Track readonly autoPageRevision: number;
  @Track readonly ttsState: ReaderTtsState;
  @Track readonly ttsTimerMode: ReaderTtsTimerMode;
  @Track readonly ttsTimerMinutes: number;
  @Track readonly ttsTimerSeconds: number;
  @Track readonly ttsFollowHighlight: boolean;
  @Track readonly ttsPauseOnInterruption: boolean;
  @Track readonly ttsAllowMixing: boolean;
  @Track readonly ttsBackgroundPlayback: boolean;
  @Track readonly ttsKeepScreenOn: boolean;
  @Track readonly ttsFailurePolicy: 'skip' | 'stop';
  @Track readonly ttsEngine: string;
  @Track readonly ttsHttpEngines: ReaderHttpTtsConfig[];
  @Track readonly ttsVoiceOptions: ReaderTtsVoiceOption[];
  @Track readonly ttsLanguage: string;
  @Track readonly ttsPerson: number;
  @Track readonly entryCatalogLoading: boolean;
  @Track readonly entryCatalogLoadFailed: boolean;
  @Track readonly contentMetrics: LocalReadingContentMetrics | undefined;
  @Track readonly loadingChapterIndex: number | undefined;
  @Track readonly mounted: boolean;
  @Track readonly exitRequested: boolean;

  constructor(previous?: ReadingSessionRenderSnapshot, update?: ReadingSessionRenderUpdate) {
    this.phase = update?.phase ?? previous?.phase ?? 'loading';
    this.autoPageRevision = update?.autoPageRevision ?? previous?.autoPageRevision ?? 0;
    this.ttsState = update?.ttsState ?? previous?.ttsState ?? createReaderTtsState(false);
    this.ttsTimerMode = update?.ttsTimerMode ?? previous?.ttsTimerMode ?? 'duration';
    this.ttsTimerMinutes = update?.ttsTimerMinutes ?? previous?.ttsTimerMinutes ?? READER_TTS_TIMER_DEFAULT_MINUTES;
    this.ttsTimerSeconds = update?.ttsTimerSeconds ?? previous?.ttsTimerSeconds ?? 0;
    this.ttsFollowHighlight = update?.ttsFollowHighlight ?? previous?.ttsFollowHighlight ?? true;
    this.ttsPauseOnInterruption = update?.ttsPauseOnInterruption ?? previous?.ttsPauseOnInterruption ?? true;
    this.ttsAllowMixing = update?.ttsAllowMixing ?? previous?.ttsAllowMixing ?? false;
    this.ttsBackgroundPlayback = update?.ttsBackgroundPlayback ?? previous?.ttsBackgroundPlayback ?? true;
    this.ttsKeepScreenOn = update?.ttsKeepScreenOn ?? previous?.ttsKeepScreenOn ?? false;
    this.ttsFailurePolicy = update?.ttsFailurePolicy ?? previous?.ttsFailurePolicy ?? 'stop';
    this.ttsEngine = update?.ttsEngine ?? previous?.ttsEngine ?? 'system';
    this.ttsHttpEngines = update?.ttsHttpEngines ?? previous?.ttsHttpEngines ?? [];
    this.ttsVoiceOptions = update?.ttsVoiceOptions ?? previous?.ttsVoiceOptions ?? [];
    this.ttsLanguage = update?.ttsLanguage ?? previous?.ttsLanguage ?? 'zh-CN';
    this.ttsPerson = update?.ttsPerson ?? previous?.ttsPerson ?? 0;
    this.entryCatalogLoading = update?.entryCatalogLoading ?? previous?.entryCatalogLoading ?? false;
    this.entryCatalogLoadFailed = update?.entryCatalogLoadFailed ?? previous?.entryCatalogLoadFailed ?? false;
    this.contentMetrics = update?.contentMetrics === undefined ? previous?.contentMetrics : update.contentMetrics.value;
    this.loadingChapterIndex = update?.loadingChapterIndex === undefined ? previous?.loadingChapterIndex : update.loadingChapterIndex.value;
    this.mounted = update?.mounted ?? previous?.mounted ?? false;
    this.exitRequested = update?.exitRequested ?? previous?.exitRequested ?? false;
  }
}
