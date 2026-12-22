import type { LocalReadingContentMetrics, LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { ReaderChineseConversionMode } from '../../../common/reading/ReaderChineseConversionTypes';
import type { ReaderDirectoryDataPublication } from '../../../common/reading/ReaderDirectoryDataSnapshot';
import type { ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import type {
  ReaderPageTurnStyle,
  ReaderScreenDirection,
  ReaderScreenTimeout,
  ReaderSettingsSnapshot,
  ReaderSettingsToggleKey,
  ReaderWidePageLayout,
} from '../../../common/reading/ReaderSettingsState';
import type { RemoteReadingPositionScope } from '../../../common/reading/RemoteReadingPositionMigration';
import type { ReaderHttpTtsConfig } from '../../../common/tts/ReaderHttpTtsTypes';
import type { ReaderTtsVoiceOption } from '../../../common/tts/ReaderTtsPreferencesState';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import type {
  ReaderAppearanceAlignment,
  ReaderAppearanceFont,
  ReaderAppearanceFontSlot,
  ReaderAppearanceIndent,
  ReaderAppearanceMetric,
  ReaderAppearanceSnapshot,
  ReaderAppearanceStepDirection,
  ReaderAppearanceTheme,
} from '../application/ReaderAppearanceState';
import type { ReaderReplacePreview } from '../application/ReaderReplaceContracts';
import type { ReaderControlReplaceDraft, ReaderReplaceRule } from '../application/ReaderReplaceQuickState';
import type { ReaderTtsConfigurationDraft } from '../application/ReaderTtsConfigurationHost';
import { READER_TTS_RATE_STEP_SCALE, type ReaderTtsState, type ReaderTtsTimerMode } from '../application/ReaderTtsState';
import type { ReadingContentSearchResult } from '../application/ReadingSessionContracts';
import type {
  ReaderBookIdentity,
  ReaderDirectoryChapterStartBookmarkRequest,
  ReaderPageBookmarkStateKind,
} from './ReaderBookmarkProjection';
import type { ReaderContentSearchPublication } from './ReaderContentSearchPublication';
import type { ReaderControlReplaceState } from './ReaderControlReplaceState';
import type { ReadingDirectoryRecovery } from './ReadingDirectoryRecovery';
import type { ReaderAutoPageStatus } from '../ui/ReaderAutoPageState';
import type { ReaderControlBackdropRect, ReaderControlThemeStyle } from '../ui/ReaderControlLayout';
import type { ReaderControlLayoutSnapshot } from '../ui/ReaderLayoutGeometry';
import type { ReaderSessionLaunchSample } from '../ui/ReaderSessionLaunchPresentation';
import type { ReaderSessionMorphSourceKind, ReaderSessionMorphSourceMeasurement } from '../ui/ReaderSessionMorphState';

export type ReaderControlTemporaryInputKind = '' | 'inlineEditor' | 'modal' | 'moreMenu';
export type ReaderControlMoreSheetMode = '' | 'tts' | 'autoPage' | 'appearance' | 'settings';
type ReaderControlLevel = 'hidden' | 'home' | 'secondary';
export type ReaderControlForm = 'quick' | 'full';
export type ReaderControlModule = 'directory' | 'tts' | 'appearance' | 'settings' | 'search' | 'autoPage' | 'replace';
type ReaderControlDirectoryTab = 'directory' | 'bookmarks';
type ReaderControlTransitionKind = 'open' | 'navigate' | 'morph' | 'dismiss';
type ReaderControlTransitionIntent = 'forward' | 'back' | 'dismiss';

export type ReaderControlPage =
  | 'home'
  | 'quickSearch'
  | 'quickAutoPage'
  | 'quickReplace'
  | 'moduleDirectory'
  | 'moduleTts'
  | 'moduleAppearance'
  | 'moduleSettings'
  | 'fullSearch'
  | 'fullAutoPage'
  | 'fullTts'
  | 'fullAppearance'
  | 'fullSettings';

export interface ReaderControlLocation {
  level: ReaderControlLevel;
  module: ReaderControlModule;
  directoryTab: ReaderControlDirectoryTab;
  form: ReaderControlForm;
}

export interface ReaderControlVisualFrame {
  expansionProgress: number;
  visibilityProgress: number;
}

interface ReaderControlTransition {
  kind: ReaderControlTransitionKind;
  intent: ReaderControlTransitionIntent;
  fromLocation: ReaderControlLocation;
  toLocation: ReaderControlLocation;
  from: ReaderControlVisualFrame;
  to: ReaderControlVisualFrame;
  progress: number;
  targetProgress: number;
  startProgress: number;
  elapsedMs: number;
  durationMs: number;
}

export interface ReaderControlSessionState {
  location: ReaderControlLocation;
  transition: ReaderControlTransition | undefined;
  heldPointerId: number;
  epoch: number;
  closeRevision: number;
}

interface ReaderControlBackResult {
  state: ReaderControlSessionState;
  consumed: boolean;
}

interface ReaderControlPanelBackResult {
  state: ReaderControlSessionState;
  moreSheetMode: ReaderControlMoreSheetMode;
  consumed: boolean;
}

export interface ReaderControlHostTiming {
  showDurationMs: number;
  dismissDurationMs: number;
  morphDurationMs: number;
  navigateDurationMs: number;
  layerDurationMs?: number;
  directSheetDurationMs?: number;
  directSheetCloseDurationMs?: number;
  fixedIsland?: boolean;
}

interface ReaderControlHostInputContext {
  mounted: boolean;
  exitRequested: boolean;
  appForeground: boolean;
  windowChromeActive: boolean;
  interactionBlocked: boolean;
  controlObscured: boolean;
}

export interface ReaderControlFontOrderPresentation {
  displayed: Promise<boolean>;
  current: () => boolean;
  retire: () => void;
}

export interface ReaderControlGeometrySnapshot {
  readonly directSheet: boolean;
  readonly fixedIsland: boolean;
  readonly allowsTextSelection: boolean;
  readonly fontScale: number;
  readonly theme: ReaderControlThemeStyle;
  readonly layout: ReaderControlLayoutSnapshot;
  readonly reduceMotion: boolean;
  readonly inputEnabled: boolean;
  readonly obscured: boolean;
  readonly openRevision: number;
  readonly temporary: {
    readonly dismissRevision: number;
    readonly retireRevision: number;
    readonly layer: ReaderControlTemporaryInputKind;
  };
}

export interface ReaderControlLaunchSnapshot {
  readonly sample: ReaderSessionLaunchSample | undefined;
  readonly generation: number;
  readonly sourceKind: ReaderSessionMorphSourceKind;
  readonly ownsControls: boolean;
  readonly topBarOffsetY: number;
  readonly dockOffsetY: number;
  readonly recovering: boolean;
}

export interface ReaderControlLaunchSource {
  readonly generation: number;
  readonly kind: ReaderSessionMorphSourceKind;
  readonly motionProgress: number;
  readonly width: number;
  readonly height: number;
  readonly fullHeight: number;
  readonly canPrevious: boolean;
  readonly canNext: boolean;
}

export interface ReaderControlDocumentSnapshot {
  readonly bookTitle: string;
  readonly chapterTitle: string;
  readonly source: {
    readonly id: string;
    readonly bookId: string;
    readonly name: string;
  };
  readonly progressPercent: number;
  readonly inBookshelf?: boolean;
  readonly chapterSelectionPending: boolean;
  readonly pendingChapterIndex: number;
  readonly totalChapters: number;
  readonly readableChapterPosition: number;
  readonly chapterIndex: number;
  readonly chapterOffsetScalar: number;
  readonly bookmarks: {
    readonly allowChapterStart: boolean;
    readonly loadFailed: boolean;
    readonly message: string;
    readonly recovery: ReadingDirectoryRecovery;
    readonly book: ReaderBookIdentity | undefined;
    readonly pageStatus: 'unknown' | 'empty' | 'bookmarked';
    readonly pageEnabled: boolean;
    readonly pageState?: ReaderPageBookmarkStateKind;
    readonly pageCount?: number;
  };
  readonly catalog: {
    readonly publication: ReaderDirectoryDataPublication | undefined;
    readonly revision: number;
    readonly complete: boolean;
    readonly loading: boolean;
    readonly loadFailed: boolean;
    readonly chapterCount: number;
    readonly position: number;
    readonly defaultEntries: LocalReadingTocEntry[];
    readonly contentMetrics?: LocalReadingContentMetrics;
  };
  readonly search: {
    readonly query: string;
    readonly revision: number;
    readonly publication: ReaderContentSearchPublication;
    readonly manga: boolean;
  };
  readonly replace: ReaderControlReplaceState;
  readonly recovery: {
    readonly available: boolean;
    readonly identity: string;
  };
  readonly download: {
    readonly chapterEnabled: boolean;
    readonly bookEnabled: boolean;
    readonly bookActive: boolean;
  };
  readonly allowChapterRefresh: boolean;
}

export interface ReaderControlPreferencesSnapshot {
  readonly brightness: {
    readonly percent: number;
    readonly automatic: boolean;
    readonly revision: number;
  };
  readonly appearance: ReaderAppearanceSnapshot;
  readonly conversion: {
    readonly identity: string;
    readonly mode: ReaderChineseConversionMode;
  };
  readonly settings: ReaderSettingsSnapshot;
  readonly widePageLayout: ReaderWidePageLayout;
  readonly pageTurnSimulationAvailable: boolean;
}

export interface ReaderControlSpeechSnapshot {
  readonly state: ReaderTtsState;
  readonly timerMode: ReaderTtsTimerMode;
  readonly timerMinutes: number;
  readonly timerSeconds: number;
  readonly followHighlight: boolean;
  readonly pauseOnInterruption: boolean;
  readonly allowMixing: boolean;
  readonly backgroundPlayback: boolean;
  readonly keepScreenOn: boolean;
  readonly failurePolicy: 'skip' | 'stop';
  readonly engine: string;
  readonly httpEngines: ReaderHttpTtsConfig[];
  readonly configurationRecovery: ReaderRecoveryView;
  readonly configurationLoading: boolean;
  readonly configurationLoadFailed: boolean;
  readonly configurationNotice?: string;
  readonly voiceOptions: ReaderTtsVoiceOption[];
  readonly language: string;
  readonly person: number;
}

export interface ReaderControlPlaybackSnapshot {
  readonly automatic: {
    readonly status: ReaderAutoPageStatus;
    readonly speedSeconds: number;
    readonly remainingSeconds?: number;
    readonly awaitingPageCommit?: boolean;
    readonly timerMinutes: number;
    readonly timerSeconds: number;
    readonly timerSummary: string;
    readonly followHighlight: boolean;
  };
  readonly speech: ReaderControlSpeechSnapshot;
}

export interface ReaderControlPanelFacts {
  readonly geometry: ReaderControlGeometrySnapshot;
  readonly launch: ReaderControlLaunchSnapshot;
  readonly document: ReaderControlDocumentSnapshot;
  readonly preferences: ReaderControlPreferencesSnapshot;
  readonly playback: ReaderControlPlaybackSnapshot;
}

export type ReaderControlIntent =
  | { readonly kind: 'launchSourceReady'; readonly generation: number; readonly actorId: string }
  | { readonly kind: 'launchSourceRetired'; readonly generation: number; readonly actorId: string }
  | { readonly kind: 'launchSource'; readonly source: ReaderControlLaunchSource }
  | { readonly kind: 'sessionLaunchShellMeasured'; readonly topExit: number; readonly dockExit: number }
  | { readonly kind: 'inputCurrent' }
  | { readonly kind: 'sessionRequest'; readonly next: ReaderControlSessionState; readonly origin?: string }
  | { readonly kind: 'temporaryLayerChange'; readonly active: boolean; readonly layer?: ReaderControlTemporaryInputKind }
  | { readonly kind: 'visualSessionChange'; readonly state: ReaderControlSessionState }
  | { readonly kind: 'inputActivity' }
  | { readonly kind: 'backdropRegionsChange'; readonly regions: ReaderControlBackdropRect[]; readonly ready: boolean }
  | { readonly kind: 'requireCompleteCatalog' }
  | { readonly kind: 'retryBookmarkLoad' }
  | { readonly kind: 'togglePageBookmark' }
  | { readonly kind: 'createCurrentPageBookmark' }
  | { readonly kind: 'exitReading' }
  | { readonly kind: 'requestBack' }
  | { readonly kind: 'dismiss' }
  | { readonly kind: 'sourceSwitch'; readonly focusId?: string }
  | { readonly kind: 'openRecovery'; readonly identity: string }
  | { readonly kind: 'refreshChapter' }
  | { readonly kind: 'openBookInfo' }
  | { readonly kind: 'downloadBook' }
  | { readonly kind: 'openDownloads' }
  | { readonly kind: 'toggleShelf' }
  | { readonly kind: 'openGroup'; readonly focusId: string }
  | { readonly kind: 'pageChange'; readonly page: ReaderControlPage; readonly origin?: string }
  | { readonly kind: 'moduleSelect'; readonly module: string }
  | { readonly kind: 'selectChapter'; readonly chapterIndex: number }
  | { readonly kind: 'selectNavigationTarget'; readonly chapterIndex: number; readonly chapterOffsetScalar: number; readonly positionScope?: RemoteReadingPositionScope; readonly directoryTargetProof?: ReaderDirectoryTargetProof }
  | { readonly kind: 'selectBookmark'; readonly bookmarkId: string; readonly chapterIndex: number; readonly chapterOffset: number; readonly positionScope?: RemoteReadingPositionScope }
  | { readonly kind: 'downloadChapter'; readonly chapterIndex: number }
  | { readonly kind: 'deleteBookmarks'; readonly bookmarkTimes: number[] }
  | { readonly kind: 'createChapterStartBookmark'; readonly request: ReaderDirectoryChapterStartBookmarkRequest }
  | { readonly kind: 'previousChapter' }
  | { readonly kind: 'nextChapter' }
  | { readonly kind: 'progressChange'; readonly percent: number }
  | { readonly kind: 'brightnessCancel' }
  | { readonly kind: 'brightnessChange'; readonly percent: number }
  | { readonly kind: 'brightnessAuto' }
  | { readonly kind: 'searchQueryChange'; readonly query: string }
  | { readonly kind: 'search' }
  | { readonly kind: 'searchCancel' }
  | { readonly kind: 'searchLoadMore' }
  | { readonly kind: 'searchNeedMore' }
  | { readonly kind: 'searchResultSelect'; readonly result: ReadingContentSearchResult; readonly scope: number; readonly ordinal: number }
  | { readonly kind: 'autoPageToggle' }
  | { readonly kind: 'autoPageStop' }
  | { readonly kind: 'autoPageSlowDown' }
  | { readonly kind: 'autoPageSpeedUp' }
  | { readonly kind: 'autoPageFullTimerChange'; readonly minutes: number; readonly seconds: number }
  | { readonly kind: 'autoPageFullSpeedChange'; readonly seconds: number; readonly onDeclined?: () => void }
  | { readonly kind: 'autoPageFollowHighlightChange'; readonly enabled: boolean }
  | { readonly kind: 'openReplace' }
  | { readonly kind: 'openRulesManagement' }
  | { readonly kind: 'reloadControlReplace'; readonly operationId?: string }
  | { readonly kind: 'saveControlReplace'; readonly draft: ReaderControlReplaceDraft }
  | { readonly kind: 'toggleControlReplace'; readonly rule: ReaderReplaceRule; readonly value: boolean }
  | { readonly kind: 'deleteControlReplace'; readonly rule: ReaderReplaceRule }
  | { readonly kind: 'previewControlReplace' }
  | { readonly kind: 'importControlReplace' }
  | { readonly kind: 'exportControlReplace' }
  | { readonly kind: 'appearanceThemeChange'; readonly theme: ReaderAppearanceTheme }
  | { readonly kind: 'appearanceDayThemeChange'; readonly theme: ReaderAppearanceTheme }
  | { readonly kind: 'appearanceNightThemeChange'; readonly theme: ReaderAppearanceTheme }
  | { readonly kind: 'appearanceFontChange'; readonly font: ReaderAppearanceFont }
  | { readonly kind: 'appearanceFontOrderChange'; readonly fontOrder: ReaderAppearanceFontSlot[] }
  | { readonly kind: 'appearanceFontReorderActivityChange'; readonly active: boolean }
  | { readonly kind: 'appearanceMotionActivityChange'; readonly active: boolean }
  | { readonly kind: 'appearanceCustomFontImport' }
  | { readonly kind: 'appearanceIndentRequest'; readonly indent: ReaderAppearanceIndent }
  | { readonly kind: 'appearanceAlignmentRequest'; readonly current: ReaderAppearanceAlignment }
  | { readonly kind: 'appearanceMetricStep'; readonly metric: ReaderAppearanceMetric; readonly direction: ReaderAppearanceStepDirection }
  | { readonly kind: 'chineseConversionChange'; readonly mode: ReaderChineseConversionMode; readonly identity?: string }
  | { readonly kind: 'settingsToggleChange'; readonly key: ReaderSettingsToggleKey; readonly value: boolean }
  | { readonly kind: 'widePageLayoutChange'; readonly value: ReaderWidePageLayout }
  | { readonly kind: 'screenDirectionChange'; readonly direction: ReaderScreenDirection }
  | { readonly kind: 'screenTimeoutChange'; readonly timeout: ReaderScreenTimeout }
  | { readonly kind: 'pageTurnStyleChange'; readonly style: ReaderPageTurnStyle }
  | { readonly kind: 'ttsToggle' }
  | { readonly kind: 'ttsStop' }
  | { readonly kind: 'ttsPrevious' }
  | { readonly kind: 'ttsNext' }
  | { readonly kind: 'ttsSeek'; readonly sliceIndex: number }
  | { readonly kind: 'ttsRateChange'; readonly rate: number; readonly onDeclined?: () => void }
  | { readonly kind: 'ttsTimerChange'; readonly minutes: number; readonly seconds: number; readonly mode?: ReaderTtsTimerMode }
  | { readonly kind: 'ttsFollowHighlightChange'; readonly enabled: boolean }
  | { readonly kind: 'ttsPauseOnInterruptionChange'; readonly enabled: boolean }
  | { readonly kind: 'ttsAllowMixingChange'; readonly enabled: boolean }
  | { readonly kind: 'ttsBackgroundPlaybackChange'; readonly enabled: boolean }
  | { readonly kind: 'ttsKeepScreenOnChange'; readonly enabled: boolean }
  | { readonly kind: 'ttsFailurePolicyChange'; readonly policy: 'skip' | 'stop' }
  | { readonly kind: 'ttsVoiceAudition'; readonly language: string; readonly person: number }
  | { readonly kind: 'ttsAuditionStop' }
  | { readonly kind: 'ttsVoiceChange'; readonly language: string; readonly person: number }
  | { readonly kind: 'ttsConfigurationOpen' }
  | { readonly kind: 'ttsEngineChange'; readonly engine: string }
  | { readonly kind: 'ttsHttpEnginePut'; readonly config: ReaderTtsConfigurationDraft }
  | { readonly kind: 'ttsHttpEngineDelete'; readonly id: number }
  | { readonly kind: 'sessionMorphSourceMeasured'; readonly measurement: ReaderSessionMorphSourceMeasurement };

export type ReaderControlIntentResult =
  | void
  | boolean
  | Promise<void>
  | Promise<ReaderReplacePreview>
  | ReaderControlFontOrderPresentation;

export type ReaderControlIntentHandler = (intent: ReaderControlIntent) => ReaderControlIntentResult;

export function defaultReaderControlIntent(intent: ReaderControlIntent): ReaderControlIntentResult {
  switch (intent.kind) {
    case 'autoPageFullSpeedChange': intent.onDeclined?.(); return;
    case 'reloadControlReplace': return Promise.resolve();
    case 'saveControlReplace': return Promise.resolve();
    case 'toggleControlReplace': return Promise.resolve();
    case 'deleteControlReplace': return Promise.resolve();
    case 'previewControlReplace': return Promise.reject<ReaderReplacePreview>(new Error('当前章节预览尚未就绪'));
    case 'importControlReplace': return Promise.resolve();
    case 'exportControlReplace': return Promise.resolve();
    case 'appearanceFontOrderChange':
      return { displayed: Promise.resolve(false), retire: (): void => {}, current: (): boolean => false };
    case 'ttsRateChange': intent.onDeclined?.(); return;
    case 'ttsVoiceAudition': return Promise.resolve();
    case 'ttsEngineChange': return Promise.resolve();
    case 'ttsHttpEnginePut': return Promise.resolve();
    case 'ttsHttpEngineDelete': return Promise.resolve();
    default: return;
  }
}

export function readerControlAutoPageTimerEditable(status: ReaderAutoPageStatus, canInteract: boolean): boolean {
  return canInteract && status === 'stopped';
}

export type ReaderControlFactWatch =
  | 'placement'
  | 'launch'
  | 'runtimeInput'
  | 'openRevision'
  | 'temporaryLayer'
  | 'layout'
  | 'bookmark'
  | 'brightness'
  | 'recovery';

export class ReaderControlFactDelivery {
  private staged: ReaderControlPanelFacts | undefined = undefined;

  active(): ReaderControlPanelFacts | undefined {
    return this.staged;
  }

  deliver(
    previous: ReaderControlPanelFacts,
    next: ReaderControlPanelFacts,
    watch: (event: ReaderControlFactWatch) => void,
  ): void {
    const geometry = { ...previous.geometry, temporary: { ...previous.geometry.temporary } };
    const launch = { ...previous.launch };
    const priorDocument = previous.document;
    const priorPreferences = previous.preferences;
    const document: ReaderControlDocumentSnapshot = {
      ...priorDocument,
      inBookshelf: priorDocument.inBookshelf,
      source: { ...priorDocument.source },
      bookmarks: { ...priorDocument.bookmarks },
      catalog: { ...priorDocument.catalog, contentMetrics: priorDocument.catalog.contentMetrics },
      search: { ...priorDocument.search },
      recovery: { ...priorDocument.recovery },
      download: { ...priorDocument.download },
    };
    const preferences: ReaderControlPreferencesSnapshot = {
      ...priorPreferences,
      brightness: { ...priorPreferences.brightness },
      conversion: { ...priorPreferences.conversion },
    };
    // Watches can synchronously read the stage or enter another delivery.
    // Publish each revised witness before its watch, in dependency order.
    function update<T>(before: T, after: T, write: (value: T) => void, event: ReaderControlFactWatch): void {
      if (before === after) return;
      write(after);
      watch(event);
    }
    const outer = this.staged;
    this.staged = { geometry, launch, document, preferences, playback: previous.playback };
    try {
      const nextGeometry = next.geometry;
      const nextLaunch = next.launch;
      update(geometry.allowsTextSelection, nextGeometry.allowsTextSelection,
        value => geometry.allowsTextSelection = value, 'placement');
      geometry.fontScale = nextGeometry.fontScale;
      const launchChanged = launch.sample !== nextLaunch.sample ||
        launch.generation !== nextLaunch.generation ||
        launch.sourceKind !== nextLaunch.sourceKind ||
        launch.ownsControls !== nextLaunch.ownsControls ||
        launch.topBarOffsetY !== nextLaunch.topBarOffsetY ||
        launch.dockOffsetY !== nextLaunch.dockOffsetY;
      const recoveringChanged = launch.recovering !== nextLaunch.recovering;
      if (launchChanged || recoveringChanged) {
        launch.sample = nextLaunch.sample;
        launch.generation = nextLaunch.generation;
        launch.sourceKind = nextLaunch.sourceKind;
        launch.ownsControls = nextLaunch.ownsControls;
        launch.topBarOffsetY = nextLaunch.topBarOffsetY;
        launch.dockOffsetY = nextLaunch.dockOffsetY;
        launch.recovering = nextLaunch.recovering;
        if (launchChanged) watch('launch');
        if (recoveringChanged) watch('runtimeInput');
      }
      geometry.theme = nextGeometry.theme;
      update(geometry.inputEnabled, nextGeometry.inputEnabled, value => geometry.inputEnabled = value, 'runtimeInput');
      update(geometry.obscured, nextGeometry.obscured, value => geometry.obscured = value, 'runtimeInput');
      update(geometry.openRevision, nextGeometry.openRevision, value => geometry.openRevision = value, 'openRevision');
      geometry.temporary.dismissRevision = nextGeometry.temporary.dismissRevision;
      geometry.temporary.retireRevision = nextGeometry.temporary.retireRevision;
      update(geometry.temporary.layer, nextGeometry.temporary.layer,
        value => geometry.temporary.layer = value, 'temporaryLayer');

      const incoming: ReaderControlPanelFacts = {
        geometry, launch, document: next.document, preferences: next.preferences, playback: next.playback,
      };
      if (geometry.directSheet !== nextGeometry.directSheet || geometry.fixedIsland !== nextGeometry.fixedIsland ||
        geometry.layout !== nextGeometry.layout || geometry.reduceMotion !== nextGeometry.reduceMotion) {
        geometry.directSheet = nextGeometry.directSheet;
        geometry.fixedIsland = nextGeometry.fixedIsland;
        geometry.layout = nextGeometry.layout;
        geometry.reduceMotion = nextGeometry.reduceMotion;
        // Layout can act on the incoming document while the bookmark still belongs to the prior witness.
        this.staged = {
          ...incoming,
          document: { ...incoming.document, inBookshelf: incoming.document.inBookshelf, bookmarks: priorDocument.bookmarks },
        };
        watch('layout');
      }
      this.staged = incoming;
      if (priorDocument.bookmarks.pageStatus !== incoming.document.bookmarks.pageStatus ||
        priorDocument.bookmarks.pageEnabled !== incoming.document.bookmarks.pageEnabled ||
        priorDocument.bookmarks.pageState !== incoming.document.bookmarks.pageState ||
        priorDocument.bookmarks.pageCount !== incoming.document.bookmarks.pageCount) {
        watch('bookmark');
      }
      const beforeBrightness = priorPreferences.brightness;
      const afterBrightness = incoming.preferences.brightness;
      if (beforeBrightness.revision !== afterBrightness.revision || beforeBrightness.percent !== afterBrightness.percent ||
        beforeBrightness.automatic !== afterBrightness.automatic) {
        watch('brightness');
      }
      if (priorDocument.recovery.identity !== incoming.document.recovery.identity ||
        priorDocument.recovery.available !== incoming.document.recovery.available) {
        watch('recovery');
      }
    } finally {
      this.staged = outer;
    }
  }
}

export type ReaderControlNativeMotionMode = 'visibility' | 'directSheet' | 'moduleNavigate' | 'morph' | 'frameLoop';

export function readerControlNativeMotionMode(
  transitionKind: ReaderControlTransitionKind | string,
  fixedIslandMode: boolean,
  directSheet: boolean,
  visualDirectSheet: boolean,
  heldPointerId: number,
  transitionsProbed: boolean,
): ReaderControlNativeMotionMode {
  if (transitionsProbed || heldPointerId !== -1) return 'frameLoop';
  if (transitionKind === 'open' || transitionKind === 'dismiss') return 'visibility';
  if (directSheet || visualDirectSheet) return 'directSheet';
  if (fixedIslandMode && transitionKind === 'navigate') return 'moduleNavigate';
  if (transitionKind === 'morph' || transitionKind === 'navigate') return 'morph';
  return 'frameLoop';
}

function unit(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

function duration(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function copyReaderControlLocation(location: ReaderControlLocation): ReaderControlLocation {
  return {
    ...location,
    form: location.level === 'secondary' ? location.form : 'quick',
  };
}

function defaultLocation(level: ReaderControlLevel): ReaderControlLocation {
  return { level, module: 'directory', directoryTab: 'directory', form: 'quick' };
}

function endpointFrame(location: ReaderControlLocation): ReaderControlVisualFrame {
  return {
    expansionProgress: location.level === 'secondary' && location.form === 'full' ? 1 : 0,
    visibilityProgress: location.level === 'hidden' ? 0 : 1,
  };
}

export function copyReaderControlSessionState(state: ReaderControlSessionState): ReaderControlSessionState {
  const transition = state.transition;
  return {
    ...state,
    location: copyReaderControlLocation(state.location),
    transition: transition === undefined ? undefined : {
      ...transition,
      fromLocation: copyReaderControlLocation(transition.fromLocation),
      toLocation: copyReaderControlLocation(transition.toLocation),
      from: { ...transition.from },
      to: { ...transition.to },
    },
  };
}

function sameFrame(first: ReaderControlVisualFrame, second: ReaderControlVisualFrame): boolean {
  return first.expansionProgress === second.expansionProgress && first.visibilityProgress === second.visibilityProgress;
}

function sameLocation(first: ReaderControlLocation, second: ReaderControlLocation): boolean {
  return first.level === second.level && first.form === second.form &&
    first.module === second.module && first.directoryTab === second.directoryTab;
}

function sameTransitionValue(first: ReaderControlTransition | undefined, second: ReaderControlTransition | undefined): boolean {
  if (first === second) return true;
  if (first === undefined || second === undefined) return false;
  return first.kind === second.kind && first.intent === second.intent &&
    sameLocation(first.fromLocation, second.fromLocation) && sameLocation(first.toLocation, second.toLocation) &&
    sameFrame(first.from, second.from) && sameFrame(first.to, second.to) &&
    first.progress === second.progress && first.targetProgress === second.targetProgress &&
    first.startProgress === second.startProgress && first.elapsedMs === second.elapsedMs &&
    first.durationMs === second.durationMs;
}

export function readerControlSessionStateEquals(first: ReaderControlSessionState, second: ReaderControlSessionState): boolean {
  return first.heldPointerId === second.heldPointerId && first.epoch === second.epoch &&
    first.closeRevision === second.closeRevision && sameLocation(first.location, second.location) &&
    sameTransitionValue(first.transition, second.transition);
}

export function createReaderControlSessionState(): ReaderControlSessionState {
  return { location: defaultLocation('hidden'), transition: undefined, heldPointerId: -1, epoch: 0, closeRevision: 0 };
}

export function sampleReaderControlSession(state: ReaderControlSessionState): ReaderControlVisualFrame {
  const transition = state.transition;
  if (transition === undefined) return endpointFrame(state.location);
  return {
    expansionProgress: transition.from.expansionProgress +
      (transition.to.expansionProgress - transition.from.expansionProgress) * transition.progress,
    visibilityProgress: transition.from.visibilityProgress +
      (transition.to.visibilityProgress - transition.from.visibilityProgress) * transition.progress,
  };
}

export function readerControlTargetLocation(state: ReaderControlSessionState): ReaderControlLocation {
  const transition = state.transition;
  if (transition === undefined) return copyReaderControlLocation(state.location);
  return copyReaderControlLocation(transition.targetProgress === 0 ? transition.fromLocation : transition.toLocation);
}

export function readerControlContentLocation(state: ReaderControlSessionState): ReaderControlLocation {
  const transition = state.transition;
  if (transition === undefined) return copyReaderControlLocation(state.location);
  if (transition.toLocation.level === 'hidden') return copyReaderControlLocation(transition.fromLocation);
  if (transition.fromLocation.level === 'hidden') return copyReaderControlLocation(transition.toLocation);
  return readerControlTargetLocation(state);
}

function parentLocation(location: ReaderControlLocation): ReaderControlLocation {
  if (location.level === 'secondary' && location.form === 'full') {
    const quick = copyReaderControlLocation(location);
    quick.form = 'quick';
    return quick;
  }
  return defaultLocation(location.level === 'secondary' ? 'home' : 'hidden');
}

function commitTargetLocation(next: ReaderControlSessionState): ReaderControlSessionState {
  const target = readerControlTargetLocation(next);
  next.transition = undefined;
  next.heldPointerId = -1;
  if (target.level === 'hidden') {
    next.location = defaultLocation('hidden');
    next.closeRevision += 1;
  } else {
    next.location = target;
  }
  return next;
}

function finishIfReached(next: ReaderControlSessionState): ReaderControlSessionState {
  const transition = next.transition;
  if (transition === undefined || transition.progress !== transition.targetProgress) return next;
  return commitTargetLocation(next);
}

export function settleReaderControlSession(state: ReaderControlSessionState): ReaderControlSessionState {
  const next = copyReaderControlSessionState(state);
  if (next.transition === undefined) return next;
  return commitTargetLocation(next);
}

function startTransition(
  state: ReaderControlSessionState,
  target: ReaderControlLocation,
  kind: ReaderControlTransitionKind,
  intent: ReaderControlTransitionIntent,
  durationMs: number,
): ReaderControlSessionState {
  const next = copyReaderControlSessionState(state);
  const frame = sampleReaderControlSession(state);
  if (kind === 'navigate' && durationMs <= 0 && state.transition?.kind === 'open' &&
    target.level !== 'hidden' && target.form === 'quick' && frame.expansionProgress === 0) {
    next.epoch += 1;
    if (next.transition !== undefined) next.transition.toLocation = copyReaderControlLocation(target);
    return next;
  }
  const destination = endpointFrame(target);
  if (kind === 'dismiss') destination.expansionProgress = frame.expansionProgress;
  const source = readerControlContentLocation(state);
  next.epoch += 1;
  next.heldPointerId = -1;
  next.transition = {
    kind,
    intent,
    fromLocation: source,
    toLocation: copyReaderControlLocation(target),
    from: frame,
    to: destination,
    progress: 0,
    targetProgress: 1,
    startProgress: 0,
    elapsedMs: 0,
    durationMs: duration(durationMs),
  };
  if (durationMs <= 0) {
    next.transition.progress = 1;
    return finishIfReached(next);
  }
  return next;
}

export function openReaderControlSession(state: ReaderControlSessionState, durationMs: number): ReaderControlSessionState {
  const dismissing = state.transition !== undefined && state.transition.kind === 'dismiss';
  if (!dismissing && (state.location.level !== 'hidden' || state.transition !== undefined)) return state;
  return startTransition(state, defaultLocation('home'), 'open', 'forward', durationMs);
}

export function enterReaderControlModule(
  state: ReaderControlSessionState,
  module: ReaderControlModule,
  durationMs: number,
  directoryTab: ReaderControlDirectoryTab = 'directory',
): ReaderControlSessionState {
  if (readerControlTargetLocation(state).level === 'hidden') return state;
  return startTransition(state, { level: 'secondary', module, directoryTab, form: 'quick' }, 'navigate', 'forward', durationMs);
}

export function setReaderControlDirectoryTab(state: ReaderControlSessionState, tab: ReaderControlDirectoryTab): ReaderControlSessionState {
  const content = readerControlContentLocation(state);
  if (content.module !== 'directory' || content.level !== 'secondary') return state;
  const next = copyReaderControlSessionState(state);
  next.location.directoryTab = tab;
  if (next.transition !== undefined) {
    if (next.transition.fromLocation.module === 'directory') next.transition.fromLocation.directoryTab = tab;
    if (next.transition.toLocation.module === 'directory') next.transition.toLocation.directoryTab = tab;
  }
  return next;
}

function morphReaderControlSession(
  state: ReaderControlSessionState,
  form: ReaderControlForm,
  durationMs: number,
): ReaderControlSessionState {
  const target = readerControlContentLocation(state);
  if (target.level !== 'secondary') return state;
  target.form = form;
  return startTransition(state, target, 'morph', form === 'full' ? 'forward' : 'back', durationMs);
}

export function dismissReaderControlSession(state: ReaderControlSessionState, durationMs: number): ReaderControlSessionState {
  if (state.location.level === 'hidden' && state.transition === undefined) return state;
  return startTransition(state, defaultLocation('hidden'), 'dismiss', 'dismiss', durationMs);
}

export function resumeReaderControlSessionTarget(
  state: ReaderControlSessionState,
  targetLocation: ReaderControlLocation,
  durationMs: number,
): ReaderControlSessionState {
  const target = copyReaderControlLocation(targetLocation);
  const frame = sampleReaderControlSession(state);
  let kind: ReaderControlTransitionKind = 'morph';
  let intent: ReaderControlTransitionIntent = target.form === 'full' ? 'forward' : 'back';
  if (target.level === 'secondary' && target.form === 'quick' && durationMs <= 0 &&
    state.transition?.kind === 'open' && state.transition.targetProgress === 1 && frame.expansionProgress === 0) {
    kind = 'navigate';
    intent = 'forward';
  }
  if (target.level === 'hidden') {
    kind = 'dismiss';
    intent = 'dismiss';
  } else if (target.level === 'home') {
    kind = frame.visibilityProgress < 1 ? 'open' : 'navigate';
    intent = frame.visibilityProgress < 1 ? 'forward' : 'back';
  }
  const destination = endpointFrame(target);
  if (kind === 'dismiss') destination.expansionProgress = frame.expansionProgress;
  const alreadyAtTarget = sameFrame(frame, destination);
  return startTransition(
    state,
    target,
    kind,
    intent,
    alreadyAtTarget && sameLocation(readerControlContentLocation(state), target) ? 0 : durationMs,
  );
}

function backReaderControlSession(state: ReaderControlSessionState, durationMs: number): ReaderControlBackResult {
  if (state.location.level === 'hidden' && state.transition === undefined) {
    return { state, consumed: false };
  }
  const target = state.transition !== undefined && state.transition.intent === 'forward' && state.transition.targetProgress === 1
    ? copyReaderControlLocation(state.transition.fromLocation)
    : parentLocation(readerControlTargetLocation(state));
  const kind: ReaderControlTransitionKind = target.level === 'hidden' ? 'dismiss' : target.level === 'home' ? 'navigate' : 'morph';
  return { state: startTransition(state, target, kind, target.level === 'hidden' ? 'dismiss' : 'back', durationMs), consumed: true };
}

export function advanceReaderControlSession(
  state: ReaderControlSessionState,
  deltaMs: number,
  expectedEpoch: number,
  clockCurve?: (fraction: number) => number,
): ReaderControlSessionState {
  if (expectedEpoch !== state.epoch || state.transition === undefined) return state;
  const next = copyReaderControlSessionState(state);
  const transition = next.transition;
  if (transition === undefined) return state;
  transition.elapsedMs += duration(deltaMs);
  const rawFraction = transition.durationMs === 0 ? 1 : unit(transition.elapsedMs / transition.durationMs);
  const fraction = rawFraction === 1 ? 1 : clockCurve === undefined ? rawFraction : unit(clockCurve(rawFraction));
  transition.progress = transition.startProgress + (transition.targetProgress - transition.startProgress) * fraction;
  return finishIfReached(next);
}

export function readerControlIsDirectSheet(module: ReaderControlModule): boolean {
  return module === 'directory' || module === 'search' || module === 'replace';
}

export function readerControlHostInputEnabled(context: ReaderControlHostInputContext): boolean {
  return context.mounted && !context.exitRequested && context.appForeground &&
    context.windowChromeActive && !context.interactionBlocked && !context.controlObscured;
}

export function readerControlHostVisible(session: ReaderControlSessionState): boolean {
  return readerControlContentLocation(session).level !== 'hidden';
}

export function readerControlHostClosing(session: ReaderControlSessionState): boolean {
  return readerControlHostVisible(session) && readerControlTargetLocation(session).level === 'hidden';
}

export function readerControlHostPage(session: ReaderControlSessionState): ReaderControlPage {
  const location = readerControlContentLocation(session);
  if (location.level !== 'secondary') return 'home';
  const full = location.form === 'full';
  if (location.module === 'directory') return 'moduleDirectory';
  if (location.module === 'tts') return full ? 'fullTts' : 'moduleTts';
  if (location.module === 'appearance') return full ? 'fullAppearance' : 'moduleAppearance';
  if (location.module === 'settings') return full ? 'fullSettings' : 'moduleSettings';
  if (location.module === 'search') return full ? 'fullSearch' : 'quickSearch';
  if (location.module === 'autoPage') return full ? 'fullAutoPage' : 'quickAutoPage';
  return 'quickReplace';
}

function moduleForPage(page: ReaderControlPage): ReaderControlModule {
  if (page === 'moduleTts' || page === 'fullTts') return 'tts';
  if (page === 'moduleAppearance' || page === 'fullAppearance') return 'appearance';
  if (page === 'moduleSettings' || page === 'fullSettings') return 'settings';
  if (page === 'quickSearch' || page === 'fullSearch') return 'search';
  if (page === 'quickAutoPage' || page === 'fullAutoPage') return 'autoPage';
  if (page === 'quickReplace') return 'replace';
  return 'directory';
}

export function setReaderControlHostPage(
  session: ReaderControlSessionState,
  page: ReaderControlPage,
  timing: ReaderControlHostTiming,
): ReaderControlSessionState {
  if (!readerControlHostVisible(session)) return session;
  const location = readerControlContentLocation(session);
  if (page === 'home') {
    if (location.level === 'home') return session;
    const direct = timing.directSheetDurationMs !== undefined && readerControlIsDirectSheet(location.module);
    return resumeReaderControlSessionTarget(
      session,
      { level: 'home', module: 'directory', directoryTab: 'directory', form: 'quick' },
      direct ? timing.directSheetCloseDurationMs ?? timing.morphDurationMs :
        sampleReaderControlSession(session).expansionProgress > 0 ? timing.morphDurationMs :
          timing.layerDurationMs ?? timing.navigateDurationMs,
    );
  }
  const module = moduleForPage(page);
  const sameModule = location.level === 'secondary' && location.module === module;
  if (timing.directSheetDurationMs !== undefined && readerControlIsDirectSheet(module)) {
    if (sameModule && readerControlTargetLocation(session).form === 'full') return session;
    return resumeReaderControlSessionTarget(
      session,
      { level: 'secondary', module, directoryTab: sameModule ? location.directoryTab : 'directory', form: 'full' },
      timing.directSheetDurationMs,
    );
  }
  if (timing.fixedIsland) {
    if (sameModule && readerControlTargetLocation(session).form === 'quick') return session;
    return enterReaderControlModule(
      session,
      module,
      location.level === 'home' ? timing.layerDurationMs ?? timing.navigateDurationMs : timing.navigateDurationMs,
    );
  }
  const next = sameModule ? session : enterReaderControlModule(
    session,
    module,
    location.level === 'home' ? timing.layerDurationMs ?? timing.navigateDurationMs : timing.navigateDurationMs,
  );
  const full = page === 'fullTts' || page === 'fullAppearance' || page === 'fullSettings' ||
    page === 'fullSearch' || page === 'fullAutoPage';
  if (full) return morphReaderControlSession(next, 'full', timing.morphDurationMs);
  if (sameModule && location.form === 'full') {
    return morphReaderControlSession(next, 'quick', timing.morphDurationMs);
  }
  return next;
}

export function backReaderControlHostSession(
  session: ReaderControlSessionState,
  timing: ReaderControlHostTiming,
): ReaderControlBackResult {
  const content = readerControlContentLocation(session);
  if (timing.directSheetDurationMs !== undefined && content.level === 'home' &&
    session.transition?.fromLocation.level === 'secondary' && readerControlIsDirectSheet(session.transition.fromLocation.module)) {
    return { state: session, consumed: true };
  }
  if (timing.directSheetDurationMs !== undefined && content.level === 'secondary' && readerControlIsDirectSheet(content.module)) {
    return { state: setReaderControlHostPage(session, 'home', timing), consumed: true };
  }
  if (timing.fixedIsland && content.level === 'secondary') {
    return { state: setReaderControlHostPage(session, 'home', timing), consumed: true };
  }
  const candidate = backReaderControlSession(session, timing.morphDurationMs);
  if (!candidate.consumed) return candidate;
  const target = readerControlTargetLocation(candidate.state);
  const durationMs = target.level === 'hidden' ? timing.dismissDurationMs :
    target.level === 'home' && sampleReaderControlSession(session).expansionProgress === 0 ?
      timing.layerDurationMs ?? timing.navigateDurationMs : timing.morphDurationMs;
  return backReaderControlSession(session, durationMs);
}

export function readerControlHostCloseCommitted(session: ReaderControlSessionState, observedCloseRevision: number): boolean {
  return session.closeRevision > observedCloseRevision && session.location.level === 'hidden' &&
    session.transition === undefined && session.heldPointerId < 0;
}

/** Open the secondary More detail sheet when on a matching playback island. */
export function openReaderControlMoreSheet(
  session: ReaderControlSessionState,
  target: 'tts' | 'autoPage' | 'appearance' | 'settings',
): ReaderControlMoreSheetMode {
  if (!readerControlHostVisible(session)) return '';
  const content = readerControlContentLocation(session);
  return content.level === 'secondary' && content.module === target ? target : '';
}

/** The retiring content can still deliver queued native callbacks until onClosed. */
export function readerMoreSheetIntentHandler(opening: number, activeOpening: () => number | undefined,
  dispatch: ReaderControlIntentHandler): ReaderControlIntentHandler {
  return (intent: ReaderControlIntent): ReaderControlIntentResult =>
    activeOpening() === opening ? dispatch(intent) : defaultReaderControlIntent(intent);
}

export function readerMoreDismissTarget(mode: ReaderControlMoreSheetMode, editorOpen: boolean,
  retired: boolean): 'none' | 'editor' | 'sheet' {
  if (mode === '') return 'none';
  return editorOpen && !retired ? 'editor' : 'sheet';
}

/** Close the secondary More detail sheet first on Back before popping the island. */
export function backReaderControlPanel(
  session: ReaderControlSessionState,
  timing: ReaderControlHostTiming,
  moreSheetMode: ReaderControlMoreSheetMode,
): ReaderControlPanelBackResult {
  if (moreSheetMode !== '') {
    return { state: session, moreSheetMode: '', consumed: true };
  }
  const back = backReaderControlHostSession(session, timing);
  return { state: back.state, moreSheetMode: '', consumed: back.consumed };
}

/** Quantize slider float rate to 0.05 steps so IEEE-754 drift never sticks ratePreview. */
export function normalizeTtsRatePreview(rate: number): number {
  if (!Number.isFinite(rate)) return -1;
  return Math.round(rate * READER_TTS_RATE_STEP_SCALE) / READER_TTS_RATE_STEP_SCALE;
}

/** Clear ratePreview once committed state catches up within floating-point tolerance. */
export function shouldClearTtsRatePreview(ratePreview: number, stateRate: number): boolean {
  return ratePreview >= 0 && Number.isFinite(stateRate) && Math.abs(ratePreview - stateRate) < 1e-4;
}

interface ReaderReplaceDraftIntParseResult {
  valid: boolean;
  value: number;
}

export function parseReaderReplaceDraftInt(
  raw: string,
  min?: number,
  max?: number,
): ReaderReplaceDraftIntParseResult {
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) return { valid: false, value: 0 };
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed)) return { valid: false, value: 0 };
  if (min !== undefined && parsed < min) return { valid: false, value: parsed };
  if (max !== undefined && parsed > max) return { valid: false, value: parsed };
  return { valid: true, value: parsed };
}

/** Decide whether previous/next chapter stepping is admitted from readable catalog bounds or loaded window entries. */
export function readerControlCanStepChapter(
  document: Pick<ReaderControlDocumentSnapshot, 'chapterIndex' | 'readableChapterPosition' | 'totalChapters'>,
  entries: readonly Pick<LocalReadingTocEntry, 'index' | 'navigable'>[],
  delta: number,
): boolean {
  if (delta === 0 || !Number.isInteger(delta)) return false;
  if (document.readableChapterPosition >= 0) {
    const target = document.readableChapterPosition + delta;
    return target >= 0 && target < document.totalChapters;
  }
  for (let position = 0; position < entries.length; position += 1) {
    if (entries[position].index !== document.chapterIndex) continue;
    for (let target = position + delta; target >= 0 && target < entries.length; target += delta) {
      if (entries[target].navigable !== false) return true;
    }
    return false;
  }
  return false;
}

/** Decide whether whole-book progress seeking is available from catalog bounds or navigable entries. */
export function readerControlCanSeekProgress(
  document: Pick<ReaderControlDocumentSnapshot, 'totalChapters'>,
  entries: readonly Pick<LocalReadingTocEntry, 'navigable'>[],
): boolean {
  if (Number.isFinite(document.totalChapters) && document.totalChapters > 0) return true;
  return entries.some((entry: Pick<LocalReadingTocEntry, 'navigable'>): boolean => entry.navigable !== false);
}

export interface ReaderTtsDeleteConfirmationSnapshot {
  readonly candidate: ReaderHttpTtsConfig | undefined;
  readonly busy: boolean;
  readonly message: string;
}

export interface ReaderTtsDeleteConfirmationUpdate {
  readonly candidate: ReaderHttpTtsConfig | undefined;
  readonly message: string;
}

/** Begin inline-overlay delete confirmation for an online TTS engine, clearing prior transient error text. */
export function requestTtsDeleteConfirmation(
  busy: boolean,
  accepts: boolean,
  engine: ReaderHttpTtsConfig,
): ReaderTtsDeleteConfirmationUpdate | undefined {
  if (!accepts || busy) return undefined;
  return { candidate: engine, message: '' };
}

/** Cancel TTS engine delete confirmation unless an async delete RPC is currently in flight, clearing stale error text. */
export function cancelTtsDeleteConfirmation(
  state: ReaderTtsDeleteConfirmationSnapshot,
): ReaderTtsDeleteConfirmationUpdate {
  if (state.busy) {
    return { candidate: state.candidate, message: state.message };
  }
  return { candidate: undefined, message: '' };
}

/** Clear delete confirmation if the target engine disappeared from refreshed config while idle. */
export function syncTtsDeleteCandidate(
  state: ReaderTtsDeleteConfirmationSnapshot,
  engines: readonly Pick<ReaderHttpTtsConfig, 'id'>[],
): ReaderTtsDeleteConfirmationUpdate {
  if (!state.busy && state.candidate !== undefined &&
    !engines.some((engine: Pick<ReaderHttpTtsConfig, 'id'>): boolean => engine.id === state.candidate?.id)) {
    return { candidate: undefined, message: '' };
  }
  return { candidate: state.candidate, message: state.message };
}

/** Admit confirming the current TTS delete candidate only while mounted/editable, idle, and targeted. */
export function admitTtsDeleteConfirm(
  state: ReaderTtsDeleteConfirmationSnapshot,
  accepts: boolean,
): ReaderHttpTtsConfig | undefined {
  if (!accepts || state.busy || state.candidate === undefined) return undefined;
  return state.candidate;
}

export const READER_TTS_DISABLED_OPACITY = 0.45;

/** Unified resting opacity for domain-disabled TTS controls; transient input gating must never dim controls. */
export function readerTtsControlEnabledOpacity(domainEnabled: boolean): number {
  return domainEnabled ? 1 : READER_TTS_DISABLED_OPACITY;
}

/** Unified accessibility description explaining domain disablement without hiding disabled controls. */
export function readerTtsControlAccessibilityDescription(
  domainEnabled: boolean,
  disabledReason: string = '当前不可用',
): string {
  return domainEnabled ? '' : disabledReason;
}

export function readerTtsTimerControlAccessibilityText(timerText: string, editable: boolean): string {
  return editable ? `定时停止，当前${timerText}，点击切换` : `定时停止，当前${timerText}，停止后可调整`;
}

export function readerTtsVoiceAuditionAccessibilityText(voiceLabel: string, previewing: boolean): string {
  const label = voiceLabel.trim();
  if (label.length === 0) return previewing ? '停止试听' : '试听';
  return previewing ? `停止试听 ${label}` : `试听 ${label}`;
}

/** Client-side validation for online HTTP TTS engine draft fields before dispatching Core put. */
export function validateTtsHttpEngineDraft(name: string, url: string): string {
  if (name.trim().length === 0) return '请输入服务名称';
  const trimmedUrl = url.trim();
  if (trimmedUrl.length === 0) return '请输入 HTTPS 请求地址';
  if (!/^https:\/\/[^\s]+$/i.test(trimmedUrl)) return '请求地址需以 https:// 开头';
  return '';
}
