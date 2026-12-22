import type { ReaderChineseConversionMode } from '../../../common/reading/ReaderChineseConversionTypes';
import type { ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import {
  readerPageTurnStyle,
  type ReaderPageTurnStyle,
  type ReaderScreenDirection,
  type ReaderScreenTimeout,
  type ReaderSettingsToggleKey,
  type ReaderWidePageLayout,
} from '../../../common/reading/ReaderSettingsState';
import type { RemoteReadingPositionScope } from '../../../common/reading/RemoteReadingPositionMigration';
import type { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import type {
  ReaderAppearanceAlignment,
  ReaderAppearanceFont,
  ReaderAppearanceFontSlot,
  ReaderAppearanceIndent,
  ReaderAppearanceMetric,
  ReaderAppearanceStepDirection,
  ReaderAppearanceTheme,
} from '../application/ReaderAppearanceState';
import type { ReaderReplacePreview } from '../application/ReaderReplaceContracts';
import type { ReaderControlReplaceDraft, ReaderReplaceRule } from '../application/ReaderReplaceQuickState';
import type { ReadingContentSearchResult } from '../application/ReadingSessionContracts';
import {
  resolveReaderControlPageBookmarkCount,
  resolveReaderControlPageBookmarkState,
  type ReaderDirectoryChapterStartBookmarkRequest,
} from '../presentation/ReaderBookmarkProjection';
import { ReaderControlAppearanceContent } from './ReaderControlAppearanceContent';
import { ReaderControlAutoPageContent } from './ReaderControlAutoPageContent';
import { ReaderControlDirectoryContent } from './ReaderControlDirectoryContent';
import type { ReaderControlMotionFrame } from './ReaderControlLayout';
import { ReaderControlReplaceContent } from './ReaderControlReplaceContent';
import { ReaderControlSearchContent } from './ReaderControlSearchContent';
import { ReaderControlSettingsContent } from './ReaderControlSettingsContent';
import {
  defaultReaderControlIntent,
  type ReaderControlFontOrderPresentation,
  type ReaderControlIntent,
  type ReaderControlIntentHandler,
  type ReaderControlIntentResult,
  type ReaderControlLaunchSnapshot,
  type ReaderControlLocation,
  type ReaderControlPanelFacts,
  type ReaderControlTemporaryInputKind,
} from '../presentation/ReaderControlState';
import { ReaderControlTtsContent } from './ReaderControlTtsContent';
import type { ReaderSessionMorphSourceKind } from './ReaderSessionMorphState';

export interface ReaderControlPanelModuleGeometry {
  readonly location: () => ReaderControlLocation;
  readonly frame: () => ReaderControlMotionFrame;
  readonly expanded: () => boolean;
  readonly integratedDirectoryDock: () => boolean;
  readonly width: () => number;
  readonly height: () => number;
  readonly progress: () => number;
}

type ReaderControlModuleTemporaryLayer = (
  active: boolean,
  kind?: ReaderControlTemporaryInputKind,
  endEditing?: () => void | Promise<void>,
) => void;
type ReaderControlModuleBookmarkSelection = (
  bookmarkId: string,
  chapterIndex: number,
  chapterOffset: number,
  positionScope?: RemoteReadingPositionScope,
) => void;

export interface ReaderControlPanelModuleInput {
  readonly active: (module: string) => boolean;
  readonly editorCurrent: (module: 'search' | 'directory' | 'tts') => boolean;
  readonly temporaryLayer: (module: string) => ReaderControlModuleTemporaryLayer;
  readonly editingHost: () => ReaderEditingVisibility;
  readonly listSessionKey: () => string;
  readonly canStepChapter: (delta: number) => boolean;
  readonly requestHome: () => void;
  readonly directoryTab: (tab: string) => void;
  readonly expandReplace: () => void;
  readonly fontReorder: (active: boolean) => void;
  readonly mounted: () => boolean;
  readonly visualEpoch: () => number;
  readonly openMore?: (module: 'autoPage' | 'tts' | 'appearance' | 'settings') => void;
}

export interface ReaderControlPanelModuleLaunch {
  readonly visible: (kind: ReaderSessionMorphSourceKind) => void;
  readonly measured: (kind: ReaderSessionMorphSourceKind, left: number, top: number, width: number, height: number) => void;
}

export class ReaderControlPanelModuleScene {
  readonly facts: () => ReaderControlPanelFacts;
  readonly geometry: ReaderControlPanelModuleGeometry;
  readonly input: ReaderControlPanelModuleInput;
  readonly launch: ReaderControlPanelModuleLaunch;
  private readonly handler: () => ReaderControlIntentHandler;
  private readonly selectBookmark: ReaderControlModuleBookmarkSelection = (
    bookmarkId: string,
    chapterIndex: number,
    chapterOffset: number,
    positionScope?: RemoteReadingPositionScope,
  ): void => {
    this.dispatch({ kind: 'selectBookmark', bookmarkId, chapterIndex, chapterOffset, positionScope });
  };

  constructor(
    facts: () => ReaderControlPanelFacts,
    handler: () => ReaderControlIntentHandler,
    geometry: ReaderControlPanelModuleGeometry,
    input: ReaderControlPanelModuleInput,
    launch: ReaderControlPanelModuleLaunch,
  ) {
    this.facts = facts;
    this.handler = handler;
    this.geometry = geometry;
    this.input = input;
    this.launch = launch;
  }

  dispatch(intent: ReaderControlIntent): ReaderControlIntentResult {
    return this.handler()(intent);
  }

  bookmarkSelection(): ReaderControlModuleBookmarkSelection | undefined {
    return this.handler() === defaultReaderControlIntent ? undefined : this.selectBookmark;
  }
}

export interface ReaderControlPanelModuleProps {
  readonly scene: ReaderControlPanelModuleScene;
  readonly moreSheetMode?: boolean;
  readonly editorDismissRevision?: number;
}

export interface ReaderControlPlaybackModuleProps extends ReaderControlPanelModuleProps {
  readonly launch: ReaderControlLaunchSnapshot;
}

function sourceDetached(launch: ReaderControlLaunchSnapshot, module: 'tts' | 'autoPage'): boolean {
  return launch.sample?.type === module && launch.ownsControls;
}

@Builder
export function ReaderControlPanelModuleContent($$: ReaderControlPlaybackModuleProps) {
  if ($$.scene.geometry.location().module === 'directory') {
    ReaderControlModuleDirectory({ scene: $$.scene });
  } else if ($$.scene.geometry.location().module === 'search') {
    ReaderControlModuleSearch({ scene: $$.scene });
  } else if ($$.scene.geometry.location().module === 'settings') {
    ReaderControlModuleSettings({ scene: $$.scene, moreSheetMode: $$.moreSheetMode });
  } else if ($$.scene.geometry.location().module === 'tts') {
    ReaderControlModuleTts({ scene: $$.scene, launch: $$.launch, moreSheetMode: $$.moreSheetMode, editorDismissRevision: $$.editorDismissRevision });
  } else if ($$.scene.geometry.location().module === 'autoPage') {
    ReaderControlModuleAutoPage({ scene: $$.scene, launch: $$.launch, moreSheetMode: $$.moreSheetMode });
  } else if ($$.scene.geometry.location().module === 'replace') {
    ReaderControlModuleReplace({ scene: $$.scene });
  } else if ($$.scene.geometry.location().module === 'appearance') {
    ReaderControlModuleAppearance({ scene: $$.scene, moreSheetMode: $$.moreSheetMode });
  }
}

@Builder
function ReaderControlModuleDirectory($$: ReaderControlPanelModuleProps) {
  ReaderControlDirectoryContent({
    editingHost: $$.scene.input.editingHost(),
    directoryPublication: $$.scene.facts().document.catalog.publication,
    directoryEntriesRevision: $$.scene.facts().document.catalog.revision,
    currentChapterIndex: $$.scene.facts().document.chapterIndex,
    currentChapterOffsetScalar: $$.scene.facts().document.chapterOffsetScalar,
    chapterSelectionPending: $$.scene.facts().document.chapterSelectionPending,
    pendingChapterIndex: $$.scene.facts().document.pendingChapterIndex,
    catalogComplete: $$.scene.facts().document.catalog.complete,
    catalogChapterCount: $$.scene.facts().document.catalog.chapterCount,
    catalogLoading: $$.scene.facts().document.catalog.loading,
    catalogLoadFailed: $$.scene.facts().document.catalog.loadFailed,
    catalogCurrentPosition: $$.scene.facts().document.catalog.position,
    catalogReadableChapterCount: $$.scene.facts().document.totalChapters,
    catalogReadablePosition: $$.scene.facts().document.readableChapterPosition,
    onRequireCompleteCatalog: (): void => { $$.scene.dispatch({ kind: 'requireCompleteCatalog' }); },
    bookmarkLoadFailed: $$.scene.facts().document.bookmarks.loadFailed,
    bookmarkLoadMessage: $$.scene.facts().document.bookmarks.message,
    bookmarkRecovery: $$.scene.facts().document.bookmarks.recovery,
    onRetryBookmarkLoad: (): void => { $$.scene.dispatch({ kind: 'retryBookmarkLoad' }); },
    chapterDownloadEnabled: $$.scene.facts().document.download.chapterEnabled,
    mangaSearch: $$.scene.facts().document.search.manga,
    chapterStartBookmarkCreationEnabled: $$.scene.facts().document.bookmarks.allowChapterStart,
    currentPageBookmarkEnabled: $$.scene.facts().document.bookmarks.pageEnabled,
    currentPageBookmarkState: resolveReaderControlPageBookmarkState(
      $$.scene.facts().document.bookmarks.pageStatus,
      $$.scene.facts().document.bookmarks.pageState,
    ),
    currentPageBookmarkCount: resolveReaderControlPageBookmarkCount(
      $$.scene.facts().document.bookmarks.pageStatus,
      $$.scene.facts().document.bookmarks.pageCount,
    ),
    progress: $$.scene.geometry.progress(),
    interactionEnabled: $$.scene.input.active('directory'),
    inputCurrent: (): boolean => $$.scene.input.active('directory'),
    editorInputCurrent: (): boolean => $$.scene.input.editorCurrent('directory'),
    onTemporaryLayerChange: $$.scene.input.temporaryLayer('directory'),
    dismissTemporaryRevision: $$.scene.facts().geometry.temporary.dismissRevision,
    availableWidth: $$.scene.geometry.width(),
    availableHeight: $$.scene.geometry.height(),
    integratedDock: $$.scene.geometry.integratedDirectoryDock(),
    tab: $$.scene.geometry.location().directoryTab,
    sessionKey: $$.scene.input.listSessionKey(),
    bookmarkIdentity: $$.scene.facts().document.bookmarks.book,
    onTabChange: (tab: string): void => $$.scene.input.directoryTab(tab),
    onSelectChapter: (index: number): void => { $$.scene.dispatch({ kind: 'selectChapter', chapterIndex: index }); },
    onSelectNavigationTarget: (
      chapterIndex: number,
      chapterOffsetScalar: number,
      positionScope?: RemoteReadingPositionScope,
      directoryTargetProof?: ReaderDirectoryTargetProof,
    ): void => {
      $$.scene.dispatch({ kind: 'selectNavigationTarget', chapterIndex, chapterOffsetScalar, positionScope, directoryTargetProof });
    },
    onSelectBookmark: $$.scene.bookmarkSelection(),
    onDownloadChapter: (index: number): void => { $$.scene.dispatch({ kind: 'downloadChapter', chapterIndex: index }); },
    onDeleteBookmarks: (times: number[]): void => { $$.scene.dispatch({ kind: 'deleteBookmarks', bookmarkTimes: times }); },
    onCreateChapterStartBookmark: (request: ReaderDirectoryChapterStartBookmarkRequest): void => {
      $$.scene.dispatch({ kind: 'createChapterStartBookmark', request });
    },
    onCreateCurrentPageBookmark: (): void => {
      $$.scene.dispatch({ kind: 'createCurrentPageBookmark' });
    },
    onToggleCurrentPageBookmark: (): void => {
      $$.scene.dispatch({ kind: 'togglePageBookmark' });
    },
  });
}

@Builder
function ReaderControlModuleSearch($$: ReaderControlPanelModuleProps) {
  ReaderControlSearchContent({
    editingHost: $$.scene.input.editingHost(),
    fullContentHeight: $$.scene.geometry.frame().content.height,
    quickContentHeight: $$.scene.geometry.frame().content.height,
    motionProgress: $$.scene.geometry.progress(),
    availableWidth: $$.scene.geometry.width(),
    availableHeight: $$.scene.geometry.height(),
    interactionEnabled: $$.scene.input.active('search'),
    inputCurrent: (): boolean => $$.scene.input.active('search'),
    dismissTemporaryRevision: $$.scene.facts().geometry.temporary.dismissRevision,
    onTemporaryLayerChange: $$.scene.input.temporaryLayer('search'),
    editorInputCurrent: (): boolean => $$.scene.input.editorCurrent('search'),
    query: $$.scene.facts().document.search.query,
    onlineBook: $$.scene.facts().document.source.id !== 'local' && ($$.scene.facts().document.source.id?.length ?? 0) > 0,
    searchPublication: $$.scene.facts().document.search.publication,
    searchRevision: $$.scene.facts().document.search.revision,
    onBack: (): void => $$.scene.input.requestHome(),
    onQueryChange: (query: string): void => { $$.scene.dispatch({ kind: 'searchQueryChange', query }); },
    onSearch: (): void => { $$.scene.dispatch({ kind: 'search' }); },
    onCancelSearch: (): void => { $$.scene.dispatch({ kind: 'searchCancel' }); },
    onLoadMore: (): void => { $$.scene.dispatch({ kind: 'searchLoadMore' }); },
    onNeedMore: (): void => { $$.scene.dispatch({ kind: 'searchNeedMore' }); },
    onSelectResult: (result: ReadingContentSearchResult, scope: number, ordinal: number): void => {
      $$.scene.dispatch({ kind: 'searchResultSelect', result, scope, ordinal });
    },
  });
}

@Builder
function ReaderControlModuleSettings($$: ReaderControlPanelModuleProps) {
  ReaderControlSettingsContent({
    moreSheetMode: $$.moreSheetMode ?? false,
    onOpenMore: (): void => { $$.scene.input.openMore?.('settings'); },
    availableWidth: $$.scene.geometry.width(),
    availableHeight: $$.scene.geometry.height(),
    interactionEnabled: $$.scene.input.active('settings'),
    inputCurrent: (): boolean => $$.scene.input.active('settings'),
    snapshot: $$.scene.facts().preferences.settings,
    widePageLayoutAvailable: $$.scene.geometry.expanded(),
    widePageLayout: $$.scene.facts().preferences.widePageLayout,
    onWidePageLayoutChange: (value: ReaderWidePageLayout): void => {
      if ($$.scene.geometry.expanded() && $$.scene.input.active('settings')) {
        $$.scene.dispatch({ kind: 'widePageLayoutChange', value });
      }
    },
    pageTurnSimulationAvailable: $$.scene.facts().preferences.pageTurnSimulationAvailable,
    justifyText: $$.scene.facts().preferences.appearance.alignment === 'justify',
    onJustifyTextChange: (_value: boolean): void => {
      $$.scene.dispatch({ kind: 'appearanceAlignmentRequest', current: $$.scene.facts().preferences.appearance.alignment });
    },
    onPageTurnStyleChange: (style: ReaderPageTurnStyle): void => {
      $$.scene.dispatch({ kind: 'pageTurnStyleChange', style });
    },
    onScreenDirectionChange: (direction: ReaderScreenDirection): void => {
      $$.scene.dispatch({ kind: 'screenDirectionChange', direction });
    },
    onScreenTimeoutChange: (timeout: ReaderScreenTimeout): void => {
      $$.scene.dispatch({ kind: 'screenTimeoutChange', timeout });
    },
    onToggleChange: (key: ReaderSettingsToggleKey, value: boolean): void => {
      $$.scene.dispatch({ kind: 'settingsToggleChange', key, value });
    },
  });
}

@Builder
function ReaderControlModuleTts($$: ReaderControlPlaybackModuleProps) {
  ReaderControlTtsContent({
    fixedIsland: $$.scene.facts().geometry.fixedIsland,
    moreSheetMode: $$.moreSheetMode ?? false,
    chapterTitle: $$.scene.facts().document.chapterTitle,
    onOpenMore: (): void => { $$.scene.input.openMore?.('tts'); },
    sourceDetached: sourceDetached($$.launch, 'tts'),
    sourceHandoffPending: $$.launch.recovering,
    sourceTransferGeneration: $$.launch.generation,
    onMorphActorRetired: (generation: number, actorId: string): void => {
      $$.scene.dispatch({ kind: 'launchSourceRetired', generation, actorId });
    },
    reduceMotion: $$.scene.facts().geometry.reduceMotion,
    onMorphActorVisible: (kind: ReaderSessionMorphSourceKind): void => $$.scene.launch.visible(kind),
    dismissTemporaryRevision: $$.editorDismissRevision ?? $$.scene.facts().geometry.temporary.dismissRevision,
    contentHeight: $$.scene.geometry.height(),
    onTemporaryLayerChange: $$.scene.input.temporaryLayer('tts'),
    motionProgress: $$.scene.geometry.progress(),
    form: $$.scene.geometry.location().form,
    interactionEnabled: $$.scene.input.active('tts'),
    inputCurrent: (): boolean => $$.scene.input.active('tts'),
    editorInputCurrent: (): boolean => $$.scene.input.editorCurrent('tts'),
    speech: $$.scene.facts().playback.speech,
    dispatch: (intent: ReaderControlIntent): ReaderControlIntentResult => $$.scene.dispatch(intent),
    onMorphActorMeasured: (kind: ReaderSessionMorphSourceKind, left: number, top: number,
      width: number, height: number): void => $$.scene.launch.measured(kind, left, top, width, height),
  });
}

@Builder
function ReaderControlModuleAutoPage($$: ReaderControlPlaybackModuleProps) {
  ReaderControlAutoPageContent({
    fixedIsland: $$.scene.facts().geometry.fixedIsland,
    moreSheetMode: $$.moreSheetMode ?? false,
    fontScale: $$.scene.facts().geometry.fontScale,
    chapterTitle: $$.scene.facts().document.chapterTitle,
    pageTurnStyle: readerPageTurnStyle($$.scene.facts().preferences.settings),
    onOpenMore: (): void => { $$.scene.input.openMore?.('autoPage'); },
    sourceDetached: sourceDetached($$.launch, 'autoPage'),
    sourceHandoffPending: $$.launch.recovering,
    sourceTransferGeneration: $$.launch.generation,
    onMorphActorRetired: (generation: number, actorId: string): void => {
      $$.scene.dispatch({ kind: 'launchSourceRetired', generation, actorId });
    },
    onMorphActorVisible: (kind: ReaderSessionMorphSourceKind): void => $$.scene.launch.visible(kind),
    fullViewportHeight: $$.scene.geometry.frame().content.height,
    expandedLayout: $$.scene.geometry.expanded(),
    motionProgress: $$.scene.geometry.progress(),
    form: $$.scene.geometry.location().form,
    availableWidth: $$.scene.geometry.width(),
    availableHeight: $$.scene.geometry.height(),
    interactionEnabled: $$.scene.input.active('autoPage'),
    inputCurrent: (): boolean => $$.scene.input.active('autoPage'),
    canPreviousChapter: $$.scene.input.canStepChapter(-1),
    canNextChapter: $$.scene.input.canStepChapter(1),
    status: $$.scene.facts().playback.automatic.status,
    speedSeconds: $$.scene.facts().playback.automatic.speedSeconds,
    remainingSeconds: $$.scene.facts().playback.automatic.remainingSeconds ?? -1,
    awaitingPageCommit: $$.scene.facts().playback.automatic.awaitingPageCommit ?? false,
    timerMinutes: $$.scene.facts().playback.automatic.timerMinutes,
    timerSeconds: $$.scene.facts().playback.automatic.timerSeconds,
    timerSummaryText: $$.scene.facts().playback.automatic.timerSummary,
    followHighlight: $$.scene.facts().playback.automatic.followHighlight,
    onBack: (): void => $$.scene.input.requestHome(),
    onPreviousChapter: (): void => {
      $$.scene.dispatch({ kind: 'inputActivity' });
      $$.scene.dispatch({ kind: 'previousChapter' });
    },
    onToggleRunning: (): void => { $$.scene.dispatch({ kind: 'autoPageToggle' }); },
    onStop: (): void => { $$.scene.dispatch({ kind: 'autoPageStop' }); },
    onNextChapter: (): void => {
      $$.scene.dispatch({ kind: 'inputActivity' });
      $$.scene.dispatch({ kind: 'nextChapter' });
    },
    onTimerChange: (minutes: number, seconds: number): void => {
      $$.scene.dispatch({ kind: 'autoPageFullTimerChange', minutes, seconds });
    },
    onSpeedChange: (seconds: number, onDeclined?: () => void): void => {
      $$.scene.dispatch({ kind: 'autoPageFullSpeedChange', seconds, onDeclined });
    },
    onFollowHighlightChange: (enabled: boolean): void => {
      $$.scene.dispatch({ kind: 'autoPageFollowHighlightChange', enabled });
    },
    onMorphActorMeasured: (kind: ReaderSessionMorphSourceKind, left: number, top: number,
      width: number, height: number): void => $$.scene.launch.measured(kind, left, top, width, height),
  });
}

@Builder
function ReaderControlModuleReplace($$: ReaderControlPanelModuleProps) {
  ReaderControlReplaceContent({
    fullContentHeight: $$.scene.geometry.frame().content.height,
    quickContentHeight: $$.scene.geometry.frame().content.height,
    state: $$.scene.facts().document.replace,
    motionProgress: $$.scene.geometry.progress(),
    availableWidth: $$.scene.geometry.width(),
    availableHeight: $$.scene.geometry.height(),
    interactionEnabled: $$.scene.input.active('replace'),
    inputCurrent: (): boolean => $$.scene.input.active('replace'),
    dismissTemporaryRevision: $$.scene.facts().geometry.temporary.dismissRevision,
    retireTemporaryRevision: $$.scene.facts().geometry.temporary.retireRevision,
    onTemporaryLayerChange: $$.scene.input.temporaryLayer('replace'),
    onBack: (): void => $$.scene.input.requestHome(),
    onExpand: (): void => $$.scene.input.expandReplace(),
    onReload: (operationId?: string): Promise<void> => ($$.scene.dispatch({ kind: 'reloadControlReplace', operationId }) as Promise<void>),
    onSave: (draft: ReaderControlReplaceDraft): Promise<void> => ($$.scene.dispatch({ kind: 'saveControlReplace', draft }) as Promise<void>),
    onToggle: (rule: ReaderReplaceRule, value: boolean): Promise<void> =>
      ($$.scene.dispatch({ kind: 'toggleControlReplace', rule, value }) as Promise<void>),
    onDelete: (rule: ReaderReplaceRule): Promise<void> => ($$.scene.dispatch({ kind: 'deleteControlReplace', rule }) as Promise<void>),
    onPreview: (): Promise<ReaderReplacePreview> => ($$.scene.dispatch({ kind: 'previewControlReplace' }) as Promise<ReaderReplacePreview>),
    onImport: (): Promise<void> => ($$.scene.dispatch({ kind: 'importControlReplace' }) as Promise<void>),
    onExport: (): Promise<void> => ($$.scene.dispatch({ kind: 'exportControlReplace' }) as Promise<void>),
    onOpenRulesManagement: (): void => { $$.scene.dispatch({ kind: 'openRulesManagement' }); },
  });
}

@Builder
function ReaderControlModuleAppearance($$: ReaderControlPanelModuleProps) {
  ReaderControlAppearanceContent({
    moreSheetMode: $$.moreSheetMode ?? false,
    onOpenMore: (): void => { $$.scene.input.openMore?.('appearance'); },
    expandedLayout: $$.scene.geometry.expanded(),
    availableWidth: $$.scene.geometry.width(),
    availableHeight: $$.scene.geometry.height(),
    interactionEnabled: $$.scene.input.active('appearance'),
    inputCurrent: (): boolean => $$.scene.input.active('appearance'),
    snapshot: $$.scene.facts().preferences.appearance,
    chineseConversionMode: $$.scene.facts().preferences.conversion.mode,
    pageTurnStyle: readerPageTurnStyle($$.scene.facts().preferences.settings),
    pageTurnSimulationAvailable: $$.scene.facts().preferences.pageTurnSimulationAvailable,
    onThemeChange: (theme: ReaderAppearanceTheme): void => { $$.scene.dispatch({ kind: 'appearanceThemeChange', theme }); },
    onSetDayTheme: (theme: ReaderAppearanceTheme): void => { $$.scene.dispatch({ kind: 'appearanceDayThemeChange', theme }); },
    onSetNightTheme: (theme: ReaderAppearanceTheme): void => { $$.scene.dispatch({ kind: 'appearanceNightThemeChange', theme }); },
    onFontChange: (font: ReaderAppearanceFont): void => { $$.scene.dispatch({ kind: 'appearanceFontChange', font }); },
    onFontOrderChange: (fontOrder: ReaderAppearanceFontSlot[]): ReaderControlFontOrderPresentation =>
      ($$.scene.dispatch({ kind: 'appearanceFontOrderChange', fontOrder }) as ReaderControlFontOrderPresentation),
    onFontReorderActivityChange: (active: boolean): void => $$.scene.input.fontReorder(active),
    onCustomFontImport: (): void => { $$.scene.dispatch({ kind: 'appearanceCustomFontImport' }); },
    onIndentRequest: (indent: ReaderAppearanceIndent): void => { $$.scene.dispatch({ kind: 'appearanceIndentRequest', indent }); },
    onAlignmentRequest: (current: ReaderAppearanceAlignment): void => {
      $$.scene.dispatch({ kind: 'appearanceAlignmentRequest', current });
    },
    onMetricStep: (metric: ReaderAppearanceMetric, direction: ReaderAppearanceStepDirection): void => {
      $$.scene.dispatch({ kind: 'appearanceMetricStep', metric, direction });
    },
    chineseConversionIdentity: $$.scene.facts().preferences.conversion.identity,
    onChineseConversionChange: (mode: ReaderChineseConversionMode, identity?: string): void => {
      $$.scene.dispatch({ kind: 'chineseConversionChange', mode, identity });
    },
    onPageTurnStyleChange: (style: ReaderPageTurnStyle): void => {
      $$.scene.dispatch({ kind: 'pageTurnStyleChange', style });
    },
  });
}
