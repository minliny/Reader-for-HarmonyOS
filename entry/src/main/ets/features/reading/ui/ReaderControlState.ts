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
import type { ReaderTtsState, ReaderTtsTimerMode } from '../application/ReaderTtsState';
import type { ReadingContentSearchResult } from '../application/ReadingSessionContracts';
import type { ReaderBookIdentity } from '../presentation/ReaderBookmarkProjection';
import type { ReaderContentSearchPublication } from '../presentation/ReaderContentSearchPublication';
import type { ReaderControlReplaceState } from '../presentation/ReaderControlReplaceState';
import type { ReaderDirectoryChapterStartBookmarkRequest } from '../presentation/ReaderDirectoryMarkerState';
import type { ReadingDirectoryRecovery } from '../presentation/ReadingDirectoryRecovery';
import type { ReaderAutoPageStatus } from './ReaderAutoPageState';
import type { ReaderControlBackdropRect, ReaderControlThemeStyle } from './ReaderControlLayout';
import type { ReaderControlLayoutSnapshot } from './ReaderLayoutGeometry';
import type { ReaderSessionLaunchSample } from './ReaderSessionLaunchPresentation';
import type { ReaderSessionMorphSourceKind, ReaderSessionMorphSourceMeasurement } from './ReaderSessionMorphState';

export type ReaderControlTemporaryInputKind = '' | 'inlineEditor' | 'modal' | 'moreMenu';
export type ReaderControlMoreSheetMode = '' | 'tts' | 'autoPage';
export type ReaderControlLevel = 'hidden' | 'home' | 'secondary';
export type ReaderControlForm = 'quick' | 'full';
export type ReaderControlModule = 'directory' | 'tts' | 'appearance' | 'settings' | 'search' | 'autoPage' | 'replace';
export type ReaderControlDirectoryTab = 'directory' | 'bookmarks';
export type ReaderControlTransitionKind = 'open' | 'navigate' | 'morph' | 'dismiss';
export type ReaderControlTransitionIntent = 'forward' | 'back' | 'dismiss';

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

export interface ReaderControlTransitionSnapshot {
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

export interface ReaderControlTransition extends ReaderControlTransitionSnapshot {
  interruptedOperation?: ReaderControlTransitionSnapshot;
}

export interface ReaderControlSessionState {
  location: ReaderControlLocation;
  transition: ReaderControlTransition | undefined;
  heldPointerId: number;
  epoch: number;
  closeRevision: number;
}

export interface ReaderControlBackResult {
  state: ReaderControlSessionState;
  consumed: boolean;
}

export interface ReaderControlPanelBackResult {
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

export interface ReaderControlHostInputContext {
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
  readonly current: () => boolean;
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
  readonly totalChapters: number;
  readonly readableChapterPosition: number;
  readonly chapterIndex: number;
  readonly bookmarks: {
    readonly allowChapterStart: boolean;
    readonly loadFailed: boolean;
    readonly message: string;
    readonly recovery: ReadingDirectoryRecovery;
    readonly book: ReaderBookIdentity | undefined;
    readonly pageStatus: 'unknown' | 'empty' | 'bookmarked';
    readonly pageEnabled: boolean;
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
  readonly voiceOptions: ReaderTtsVoiceOption[];
  readonly language: string;
  readonly person: number;
}

export interface ReaderControlPlaybackSnapshot {
  readonly automatic: {
    readonly status: ReaderAutoPageStatus;
    readonly speedSeconds: number;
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
  | { readonly kind: 'launchSourceReady'; readonly generation: number }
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
  | { readonly kind: 'exitReading' }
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
    const priorGeometry = previous.geometry;
    const geometry: {
      directSheet: boolean;
      fixedIsland: boolean;
      allowsTextSelection: boolean;
      fontScale: number;
      theme: ReaderControlThemeStyle;
      layout: ReaderControlLayoutSnapshot;
      reduceMotion: boolean;
      inputEnabled: boolean;
      obscured: boolean;
      openRevision: number;
      temporary: { dismissRevision: number; retireRevision: number; layer: ReaderControlTemporaryInputKind };
    } = {
      directSheet: priorGeometry.directSheet,
      fixedIsland: priorGeometry.fixedIsland,
      allowsTextSelection: priorGeometry.allowsTextSelection,
      fontScale: priorGeometry.fontScale,
      theme: priorGeometry.theme,
      layout: priorGeometry.layout,
      reduceMotion: priorGeometry.reduceMotion,
      inputEnabled: priorGeometry.inputEnabled,
      obscured: priorGeometry.obscured,
      openRevision: priorGeometry.openRevision,
      temporary: {
        dismissRevision: priorGeometry.temporary.dismissRevision,
        retireRevision: priorGeometry.temporary.retireRevision,
        layer: priorGeometry.temporary.layer,
      },
    };
    const priorLaunch = previous.launch;
    const launch: {
      sample: ReaderSessionLaunchSample | undefined;
      generation: number;
      sourceKind: ReaderSessionMorphSourceKind;
      ownsControls: boolean;
      topBarOffsetY: number;
      dockOffsetY: number;
      recovering: boolean;
    } = {
      sample: priorLaunch.sample,
      generation: priorLaunch.generation,
      sourceKind: priorLaunch.sourceKind,
      ownsControls: priorLaunch.ownsControls,
      topBarOffsetY: priorLaunch.topBarOffsetY,
      dockOffsetY: priorLaunch.dockOffsetY,
      recovering: priorLaunch.recovering,
    };
    const priorDocument = previous.document;
    const document: ReaderControlDocumentSnapshot = {
      bookTitle: priorDocument.bookTitle,
      chapterTitle: priorDocument.chapterTitle,
      progressPercent: priorDocument.progressPercent,
      inBookshelf: priorDocument.inBookshelf,
      chapterSelectionPending: priorDocument.chapterSelectionPending,
      totalChapters: priorDocument.totalChapters,
      readableChapterPosition: priorDocument.readableChapterPosition,
      chapterIndex: priorDocument.chapterIndex,
      source: {
        id: priorDocument.source.id,
        bookId: priorDocument.source.bookId,
        name: priorDocument.source.name,
      },
      bookmarks: {
        allowChapterStart: priorDocument.bookmarks.allowChapterStart,
        loadFailed: priorDocument.bookmarks.loadFailed,
        message: priorDocument.bookmarks.message,
        recovery: priorDocument.bookmarks.recovery,
        book: priorDocument.bookmarks.book,
        pageStatus: priorDocument.bookmarks.pageStatus,
        pageEnabled: priorDocument.bookmarks.pageEnabled,
      },
      catalog: {
        publication: priorDocument.catalog.publication,
        revision: priorDocument.catalog.revision,
        complete: priorDocument.catalog.complete,
        loading: priorDocument.catalog.loading,
        loadFailed: priorDocument.catalog.loadFailed,
        chapterCount: priorDocument.catalog.chapterCount,
        position: priorDocument.catalog.position,
        defaultEntries: priorDocument.catalog.defaultEntries,
        contentMetrics: priorDocument.catalog.contentMetrics,
      },
      search: {
        query: priorDocument.search.query,
        revision: priorDocument.search.revision,
        publication: priorDocument.search.publication,
        manga: priorDocument.search.manga,
      },
      replace: priorDocument.replace,
      recovery: {
        available: priorDocument.recovery.available,
        identity: priorDocument.recovery.identity,
      },
      download: {
        chapterEnabled: priorDocument.download.chapterEnabled,
        bookEnabled: priorDocument.download.bookEnabled,
        bookActive: priorDocument.download.bookActive,
      },
      allowChapterRefresh: priorDocument.allowChapterRefresh,
    };
    const priorPreferences = previous.preferences;
    const preferences: ReaderControlPreferencesSnapshot = {
      brightness: {
        percent: priorPreferences.brightness.percent,
        automatic: priorPreferences.brightness.automatic,
        revision: priorPreferences.brightness.revision,
      },
      conversion: {
        identity: priorPreferences.conversion.identity,
        mode: priorPreferences.conversion.mode,
      },
      appearance: priorPreferences.appearance,
      settings: priorPreferences.settings,
      widePageLayout: priorPreferences.widePageLayout,
      pageTurnSimulationAvailable: priorPreferences.pageTurnSimulationAvailable,
    };
    const current: ReaderControlPanelFacts = {
      geometry,
      launch,
      document,
      preferences,
      playback: previous.playback,
    };
    const outer = this.staged;
    this.staged = current;
    try {
      if (geometry.allowsTextSelection !== next.geometry.allowsTextSelection) {
        geometry.allowsTextSelection = next.geometry.allowsTextSelection;
        watch('placement');
      }
      geometry.fontScale = next.geometry.fontScale;
      if (launch.sample !== next.launch.sample) {
        launch.sample = next.launch.sample;
        watch('launch');
      }
      if (launch.generation !== next.launch.generation) {
        launch.generation = next.launch.generation;
        watch('launch');
      }
      if (launch.sourceKind !== next.launch.sourceKind) {
        launch.sourceKind = next.launch.sourceKind;
        watch('launch');
      }
      launch.ownsControls = next.launch.ownsControls;
      launch.topBarOffsetY = next.launch.topBarOffsetY;
      launch.dockOffsetY = next.launch.dockOffsetY;
      if (launch.recovering !== next.launch.recovering) {
        launch.recovering = next.launch.recovering;
        watch('runtimeInput');
      }
      geometry.theme = next.geometry.theme;
      if (geometry.inputEnabled !== next.geometry.inputEnabled) {
        geometry.inputEnabled = next.geometry.inputEnabled;
        watch('runtimeInput');
      }
      if (geometry.obscured !== next.geometry.obscured) {
        geometry.obscured = next.geometry.obscured;
        watch('runtimeInput');
      }
      if (geometry.openRevision !== next.geometry.openRevision) {
        geometry.openRevision = next.geometry.openRevision;
        watch('openRevision');
      }
      geometry.temporary.dismissRevision = next.geometry.temporary.dismissRevision;
      geometry.temporary.retireRevision = next.geometry.temporary.retireRevision;
      if (geometry.temporary.layer !== next.geometry.temporary.layer) {
        geometry.temporary.layer = next.geometry.temporary.layer;
        watch('temporaryLayer');
      }
      let layoutChanged = false;
      if (geometry.directSheet !== next.geometry.directSheet) {
        geometry.directSheet = next.geometry.directSheet;
        layoutChanged = true;
      }
      if (geometry.fixedIsland !== next.geometry.fixedIsland) {
        geometry.fixedIsland = next.geometry.fixedIsland;
        layoutChanged = true;
      }
      if (geometry.layout !== next.geometry.layout) {
        geometry.layout = next.geometry.layout;
        layoutChanged = true;
      }
      if (geometry.reduceMotion !== next.geometry.reduceMotion) {
        geometry.reduceMotion = next.geometry.reduceMotion;
        layoutChanged = true;
      }
      if (layoutChanged) {
        this.staged = {
          geometry,
          launch,
          document: {
            bookTitle: next.document.bookTitle,
            chapterTitle: next.document.chapterTitle,
            source: next.document.source,
            progressPercent: next.document.progressPercent,
            inBookshelf: next.document.inBookshelf,
            chapterSelectionPending: next.document.chapterSelectionPending,
            totalChapters: next.document.totalChapters,
            readableChapterPosition: next.document.readableChapterPosition,
            chapterIndex: next.document.chapterIndex,
            bookmarks: priorDocument.bookmarks,
            catalog: next.document.catalog,
            search: next.document.search,
            replace: next.document.replace,
            recovery: next.document.recovery,
            download: next.document.download,
            allowChapterRefresh: next.document.allowChapterRefresh,
          },
          preferences: next.preferences,
          playback: next.playback,
        };
        watch('layout');
      }
      const nextCurrent: ReaderControlPanelFacts = {
        geometry,
        launch,
        document: next.document,
        preferences: next.preferences,
        playback: next.playback,
      };
      this.staged = nextCurrent;
      if (
        priorDocument.bookmarks.pageStatus !== next.document.bookmarks.pageStatus ||
        priorDocument.bookmarks.pageEnabled !== next.document.bookmarks.pageEnabled
      ) {
        watch('bookmark');
      }
      if (
        priorPreferences.brightness.revision !== next.preferences.brightness.revision ||
        priorPreferences.brightness.percent !== next.preferences.brightness.percent ||
        priorPreferences.brightness.automatic !== next.preferences.brightness.automatic
      ) {
        watch('brightness');
      }
      if (
        priorDocument.recovery.identity !== next.document.recovery.identity ||
        priorDocument.recovery.available !== next.document.recovery.available
      ) {
        watch('recovery');
      }
    } finally {
      this.staged = outer;
    }
  }
}

export function createReaderControlFactDelivery(): ReaderControlFactDelivery {
  return new ReaderControlFactDelivery();
}

export type ReaderControlNativeFactDelivery = ReaderControlFactDelivery;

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

export function copyReaderControlLocation(location: ReaderControlLocation): ReaderControlLocation {
  return {
    level: location.level,
    module: location.module,
    directoryTab: location.directoryTab,
    form: location.level === 'secondary' ? location.form : 'quick',
  };
}

function defaultLocation(level: ReaderControlLevel): ReaderControlLocation {
  return { level, module: 'directory', directoryTab: 'directory', form: 'quick' };
}

function copyFrame(frame: ReaderControlVisualFrame): ReaderControlVisualFrame {
  return { expansionProgress: frame.expansionProgress, visibilityProgress: frame.visibilityProgress };
}

function endpointFrame(location: ReaderControlLocation): ReaderControlVisualFrame {
  return {
    expansionProgress: location.level === 'secondary' && location.form === 'full' ? 1 : 0,
    visibilityProgress: location.level === 'hidden' ? 0 : 1,
  };
}

function copyTransitionSnapshot(value: ReaderControlTransitionSnapshot): ReaderControlTransition {
  return {
    kind: value.kind,
    intent: value.intent,
    fromLocation: copyReaderControlLocation(value.fromLocation),
    toLocation: copyReaderControlLocation(value.toLocation),
    from: copyFrame(value.from),
    to: copyFrame(value.to),
    progress: value.progress,
    targetProgress: value.targetProgress,
    startProgress: value.startProgress,
    elapsedMs: value.elapsedMs,
    durationMs: value.durationMs,
  };
}

function copyTransition(value: ReaderControlTransition): ReaderControlTransition {
  const next: ReaderControlTransition = copyTransitionSnapshot(value);
  if (value.interruptedOperation !== undefined) {
    next.interruptedOperation = copyTransitionSnapshot(value.interruptedOperation);
  }
  return next;
}

export function copyReaderControlSessionState(state: ReaderControlSessionState): ReaderControlSessionState {
  return {
    location: copyReaderControlLocation(state.location),
    transition: state.transition === undefined ? undefined : copyTransition(state.transition),
    heldPointerId: state.heldPointerId,
    epoch: state.epoch,
    closeRevision: state.closeRevision,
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

function finishIfReached(state: ReaderControlSessionState): ReaderControlSessionState {
  const transition = state.transition;
  if (transition === undefined || transition.progress !== transition.targetProgress) return state;
  const next = copyReaderControlSessionState(state);
  const target = readerControlTargetLocation(state);
  if (target.level === 'hidden') {
    next.location = defaultLocation('hidden');
    next.transition = undefined;
    next.closeRevision += 1;
    return next;
  }
  next.location = target;
  next.transition = undefined;
  return next;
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
  if (state.transition !== undefined && state.transition.kind === 'dismiss') {
    const next = copyReaderControlSessionState(state);
    next.epoch += 1;
    if (next.transition !== undefined) {
      next.transition.targetProgress = 0;
      next.transition.startProgress = next.transition.progress;
      next.transition.elapsedMs = 0;
      next.transition.durationMs = duration(durationMs);
      if (durationMs <= 0) next.transition.progress = 0;
    }
    return finishIfReached(next);
  }
  if (state.location.level !== 'hidden' || state.transition !== undefined) return state;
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

export function expandReaderControlSession(state: ReaderControlSessionState, durationMs: number): ReaderControlSessionState {
  const target = readerControlContentLocation(state);
  if (target.level !== 'secondary') return state;
  target.form = 'full';
  return startTransition(state, target, 'morph', 'forward', durationMs);
}

export function collapseReaderControlSession(state: ReaderControlSessionState, durationMs: number): ReaderControlSessionState {
  const target = readerControlContentLocation(state);
  if (target.level !== 'secondary') return state;
  target.form = 'quick';
  return startTransition(state, target, 'morph', 'back', durationMs);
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
  const alreadyAtTarget = frame.expansionProgress === destination.expansionProgress &&
    frame.visibilityProgress === destination.visibilityProgress;
  return startTransition(
    state,
    target,
    kind,
    intent,
    alreadyAtTarget && sameLocation(readerControlContentLocation(state), target) ? 0 : durationMs,
  );
}

export function backReaderControlSession(state: ReaderControlSessionState, durationMs: number): ReaderControlBackResult {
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
  if (full) return expandReaderControlSession(next, timing.morphDurationMs);
  if (sameModule && location.form === 'full') {
    return collapseReaderControlSession(next, timing.morphDurationMs);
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
  target: 'tts' | 'autoPage',
): ReaderControlMoreSheetMode {
  if (!readerControlHostVisible(session)) return '';
  const content = readerControlContentLocation(session);
  return content.level === 'secondary' && content.module === target ? target : '';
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

/** Quantize slider float rate to tenths so IEEE-754 drift never sticks ratePreview. */
export function normalizeTtsRatePreview(rate: number): number {
  if (!Number.isFinite(rate)) return -1;
  return Math.round(rate * 10) / 10;
}

/** Clear ratePreview once committed state catches up within floating-point tolerance. */
export function shouldClearTtsRatePreview(ratePreview: number, stateRate: number): boolean {
  return ratePreview >= 0 && Number.isFinite(stateRate) && Math.abs(ratePreview - stateRate) < 1e-4;
}

export interface ReaderReplaceDraftIntParseResult {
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
