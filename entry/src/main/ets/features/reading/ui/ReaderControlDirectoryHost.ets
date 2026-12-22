import vibrator from '@ohos.vibrator';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { ReaderTtsState } from '../application/ReaderTtsState';
import { formatReaderAutoPageFullTimerSummary } from './ReaderAutoPageState';
import type { ReaderControlDirectoryInputs } from './ReadingSessionContext';
import { ReaderControlPanel, ReaderControlPanelFrame } from './ReaderControlPanelHost';
import {
  ReaderControlDirectorySession as ReaderControlDirectorySessionBase,
  resolveReaderControlCatalogDocumentFacts,
  type ReaderControlDirectoryLifecycle,
  type ReaderControlDirectoryPreparationPort,
  type ReaderControlPanelFrameBuilder,
} from '../presentation/ReaderControlDirectorySession';
import {
  createReaderControlSessionState,
  defaultReaderControlIntent,
  readerControlHostVisible,
  type ReaderControlDocumentSnapshot,
  type ReaderControlGeometrySnapshot,
  type ReaderControlIntent,
  type ReaderControlIntentHandler,
  type ReaderControlIntentResult,
  type ReaderControlLaunchSnapshot,
  type ReaderControlPlaybackSnapshot,
  type ReaderControlPreferencesSnapshot,
  type ReaderControlSessionState,
} from '../presentation/ReaderControlState';

export {
  type ReaderControlDirectoryLifecycle,
  type ReaderControlDirectoryPreparationPort,
};

export class ReaderControlDirectorySession extends ReaderControlDirectorySessionBase<ReaderControlPanelFrame, ReaderControlDirectoryInputs> {
  constructor(
    initial: ReaderControlSessionState,
    lifecycle: ReaderControlDirectoryLifecycle,
    buildFrame?: ReaderControlPanelFrameBuilder<ReaderControlPanelFrame, ReaderControlDirectoryInputs>,
  ) {
    super(initial, lifecycle, buildFrame);
  }
}

@Component
export struct ReaderControlDirectoryHost {
  owner: ReaderControlDirectorySession | undefined = undefined;
  onIntent: ReaderControlIntentHandler = defaultReaderControlIntent;
  @Prop @Watch('onFrameSyncChanged') frameSync: number = 0;
  @State private panelFrame: ReaderControlPanelFrame | undefined = undefined;
  @State @Watch('onNativeControlSessionChanged') private controlSession: ReaderControlSessionState = createReaderControlSessionState();
  private detach: (() => void) | undefined = undefined;
  private applyingOwnerSession: boolean = false;

  private applyOwnerControlSession(session: ReaderControlSessionState): void {
    this.applyingOwnerSession = true;
    try {
      this.controlSession = session;
    } finally {
      this.applyingOwnerSession = false;
    }
  }

  private onFrameSyncChanged(): void {
    this.frameSync;
    const next = this.owner?.currentPanelFrame();
    if (next !== undefined && next !== this.panelFrame) this.panelFrame = next;
  }

  aboutToAppear(): void {
    if (this.owner === undefined) return;
    this.onFrameSyncChanged();
    this.applyOwnerControlSession(this.owner.read());
    this.detach = this.owner.connect((session: ReaderControlSessionState): void => {
      this.applyOwnerControlSession(session);
    });
  }

  aboutToDisappear(): void {
    this.detach?.();
    this.detach = undefined;
  }

  private onNativeControlSessionChanged(): void {
    if (this.applyingOwnerSession) return;
    if (this.detach !== undefined && this.owner !== undefined) this.owner.admit(this.controlSession);
  }

  build() {
    if (this.panelFrame !== undefined) {
      ReaderControlPanel({
        panelFrame: this.panelFrame,
        controlSession: $controlSession,
        onIntent: this.onIntent,
      });
    }
  }
}

export function readerControlIntent(
  resources: ReaderControlDirectoryInputs,
  onControllerIntent: ReaderControlIntentHandler,
): ReaderControlIntentHandler {
  const renderState = resources.renderState;
  const route = resources.route;
  const shared = resources.shared;
  return (intent: ReaderControlIntent): ReaderControlIntentResult => {
    switch (intent.kind) {
      case 'inputCurrent':
        return renderState.controlInputEnabled(route) && renderState.sessionLaunchAllowsControlInput();
      case 'visualSessionChange':
        return shared.controlDirectory.admitVisual(intent.state);
      case 'temporaryLayerChange':
        return shared.controlGeometry.onTemporaryLayerChanged(intent.active, intent.layer);
      case 'inputActivity':
        return shared.controlGeometry.invalidateBackdrop();
      case 'backdropRegionsChange':
        return shared.controlGeometry.acceptBackdropRegions(intent.regions, intent.ready);
      case 'retryBookmarkLoad':
        return shared.directoryOps.loadBookmarks();
      case 'downloadBook':
        return shared.directoryOps.requestDownload();
      case 'openBookInfo':
        return route.onOpenBookInfo();
      case 'openRulesManagement':
        route.onOpenRulesManagement?.();
        return;
      case 'selectChapter':
        return shared.directoryOps.selectChapter(intent.chapterIndex);
      case 'selectNavigationTarget':
        return shared.directoryOps.selectNavigationTarget(
          intent.chapterIndex,
          intent.chapterOffsetScalar,
          intent.positionScope,
          intent.directoryTargetProof,
        );
      case 'selectBookmark':
        return shared.directoryOps.selectBookmarkAnchor(intent.chapterIndex, intent.chapterOffset, intent.positionScope);
      case 'downloadChapter':
        return shared.directoryOps.requestDownload(intent.chapterIndex);
      case 'deleteBookmarks':
        return route.onDeleteBookmarks(intent.bookmarkTimes);
      case 'createChapterStartBookmark':
        return route.onCreateChapterStartBookmark(intent.request);
      case 'previousChapter':
        return shared.directoryOps.step(-1);
      case 'nextChapter':
        return shared.directoryOps.step(1);
      case 'progressChange':
        return shared.directoryOps.seek(intent.percent);
      case 'brightnessChange':
        return shared.brightnessSession.setManual(intent.percent);
      case 'brightnessAuto':
        return shared.brightnessSession.toggleAutomatic();
      case 'brightnessCancel':
        return shared.brightnessSession.cancel();
      case 'autoPageFullTimerChange':
        return shared.autoPage.setSessionTimer(intent.minutes, intent.seconds);
      case 'autoPageFollowHighlightChange':
        return shared.autoPage.setFollowHighlight(intent.enabled);
      case 'reloadControlReplace':
        return shared.replacePanel.reload(true, intent.operationId);
      case 'saveControlReplace':
        return shared.replacePanel.save(intent.draft);
      case 'toggleControlReplace':
        return shared.replacePanel.toggle(intent.rule, intent.value);
      case 'deleteControlReplace':
        return shared.replacePanel.delete(intent.rule);
      case 'previewControlReplace':
        return shared.replacePanel.preview();
      case 'appearanceFontReorderActivityChange':
        if (intent.active && !route.reduceMotion()) {
          try {
            void vibrator.startVibration({ type: 'time', duration: 10 }, { usage: 'touch' }).catch((): void => {});
          } catch (_error) {
            // Haptic reorder feedback is optional when vibrator is unavailable.
          }
        }
        return;
      default:
        return onControllerIntent(intent);
    }
  };
}

const EMPTY_CONTROL_DIRECTORY: LocalReadingTocEntry[] = [];

/** Optional shelf membership supplied by the reading owner route without widening the shared route contract. */
interface ReaderControlShelfRoute {
  readonly inBookshelf?: () => boolean;
}

export function readerControlFrame(
  resources: ReaderControlDirectoryInputs,
  previous: ReaderControlPanelFrame | undefined,
  hiddenTtsState: ReaderTtsState,
): ReaderControlPanelFrame {
  const renderState = resources.renderState;
  const route = resources.route;
  const shared = resources.shared;
  const chrome = renderState.chrome;
  const overlay = renderState.overlay;
  const pageTurn = renderState.pageTurn;
  const session = renderState.session;
  const published = renderState.published;
  const activeLaunch = overlay.sessionLaunch;
  const inputEnabled = renderState.controlInputEnabled(route);
  const geometry: ReaderControlGeometrySnapshot = {
    directSheet: true,
    fixedIsland: true,
    allowsTextSelection: inputEnabled && !renderState.recoveryRequestCurrent(),
    fontScale: shared.pageGeometry.sessionLayout(chrome, route, ReaderWindowCoordinator.metrics()).systemFontScale,
    theme: shared.controlGeometry.panelTheme(route.readerAppScheme()),
    layout: shared.controlGeometry.layout(route.readerWindowMetricsRevision()),
    reduceMotion: route.reduceMotion(),
    inputEnabled: inputEnabled && renderState.sessionLaunchAllowsControlInput(),
    obscured: route.controlObscured(),
    openRevision: chrome.controlOpenRevision,
    temporary: {
      dismissRevision: chrome.dismissControlTemporaryRevision,
      retireRevision: chrome.retireControlTemporaryRevision,
      layer: chrome.controlTemporaryLayerPresented,
    },
  };
  const controlVisible = readerControlHostVisible(chrome.controlSession);
  const launch: ReaderControlLaunchSnapshot = {
    sample: activeLaunch?.sample,
    generation: activeLaunch?.generation ?? 0,
    sourceKind: activeLaunch?.geometry.kind ?? 'quickAutoPage',
    ownsControls: activeLaunch?.ownership === 'stage' && activeLaunch.sourceTransfer !== 'preparingProxy',
    topBarOffsetY: activeLaunch?.sample.topBarOffsetY ?? 0,
    dockOffsetY: activeLaunch?.sample.dockOffsetY ?? 0,
    recovering: activeLaunch?.ownership === 'handoffPending',
  };
  const selectionTicket = shared.directoryOps.selection.ticket;
  const selectionPending = selectionTicket !== undefined ||
    (published.currentChapter === undefined && published.retainedChapterFrame !== undefined);
  const chapterSelectionPending = selectionPending && !overlay.readerRecoveryRequested && session.phase !== 'failed';
  const owner = route.bookmarkIdentity();
  const previousBook = previous?.document.bookmarks.book;
  const retainBookmarks = controlVisible && selectionPending && previous !== undefined &&
    owner?.sourceId === previousBook?.sourceId && owner?.bookId === previousBook?.bookId;
  const bookmarkRecovery = route.bookmarkRecovery();
  const catalog = published.catalogNavigation;
  const catalogFacts = resolveReaderControlCatalogDocumentFacts(
    catalog,
    chrome.tocEntries,
    published.activeChapterIndex,
    shared.directoryOps.catalogPosition(),
    shared.directoryOps.catalogReadablePosition(),
  );
  const pageBookmarkDecision = controlVisible ? renderState.pageBookmarkDecision(route) : undefined;
  const chapterIndex = published.activeChapterIndex;
  const rawChapterOffsetScalar = renderState.continuousActive()
    ? published.continuousVisibleScalar
    : (published.currentPage?.startScalar ?? 0);
  const chapterOffsetScalar = Number.isFinite(rawChapterOffsetScalar)
    ? Math.max(0, Math.floor(rawChapterOffsetScalar))
    : 0;
  const sourceId = route.sourceId();
  const bookId = route.bookId();
  const remote = sourceId !== resources.localSourceId;
  const offlineOperationActive = route.offlineBookOperationActive();
  const automatic = shared.autoPage.snapshot(session.autoPageRevision);
  const autoConfig = shared.autoPage.configurationAt(session.autoPageRevision);
  const document: ReaderControlDocumentSnapshot = {
    bookTitle: route.bookTitle(),
    chapterTitle: chrome.chapterTitle,
    inBookshelf: (route as ReaderControlShelfRoute).inBookshelf?.() ?? false,
    source: {
      id: sourceId,
      bookId,
      name: route.sourceName(),
    },
    progressPercent: renderState.controlProgress(),
    chapterSelectionPending,
    pendingChapterIndex: chapterSelectionPending && selectionTicket?.controlOpenRevision === chrome.controlOpenRevision
      ? selectionTicket.targetChapterIndex : -1,
    totalChapters: catalogFacts.totalChapters,
    readableChapterPosition: catalogFacts.readableChapterPosition,
    chapterIndex,
    chapterOffsetScalar,
    bookmarks: {
      allowChapterStart: route.chapterStartBookmarkCreationEnabled(),
      loadFailed: chrome.controlBookmarkLoadFailed,
      message: route.bookmarkLoadMessage(),
      recovery: bookmarkRecovery,
      book: owner,
      pageStatus: retainBookmarks
        ? previous.document.bookmarks.pageStatus
        : pageBookmarkDecision?.status ?? 'unknown',
      pageEnabled: retainBookmarks
        ? previous.document.bookmarks.pageEnabled
        : pageBookmarkDecision?.canToggleSingle === true,
      pageState: retainBookmarks
        ? previous.document.bookmarks.pageState
        : pageBookmarkDecision?.kind ?? 'unavailable',
      pageCount: retainBookmarks
        ? previous.document.bookmarks.pageCount
        : pageBookmarkDecision?.matchingTimes.length ?? 0,
    },
    catalog: {
      publication: previous === undefined ? shared.directoryOps.publication : previous.document.catalog.publication,
      revision: chrome.controlDirectoryEntriesRevision,
      complete: !published.catalogPending,
      loading: session.entryCatalogLoading,
      loadFailed: session.entryCatalogLoadFailed,
      chapterCount: catalogFacts.catalogChapterCount,
      position: catalogFacts.catalogPosition,
      defaultEntries: EMPTY_CONTROL_DIRECTORY,
      contentMetrics: session.contentMetrics,
    },
    search: {
      query: chrome.quickSearchQuery,
      revision: chrome.quickSearchRevision,
      publication: previous === undefined ? shared.quickSearchPublication : previous.document.search.publication,
      manga: false,
    },
    replace: chrome.controlReplaceState,
    recovery: {
      available: overlay.readerRecoveryView.visible || overlay.readerSettingsRecovery.visible ||
        overlay.appearanceSaveRecovery.visible || overlay.ttsPreferencesRecovery.visible ||
        overlay.ttsConfigurationRecovery.visible || overlay.replaceRecovery.visible ||
        bookmarkRecovery.bookmarks.visible || bookmarkRecovery.offline.visible ||
        bookmarkRecovery.originalBookmarks !== undefined,
      identity: `reader-recovery:${sourceId}:${bookId}`,
    },
    download: {
      chapterEnabled: remote,
      bookEnabled: remote && (catalog?.readableChapterCount ?? route.totalChapters()) > 0 && !offlineOperationActive,
      bookActive: offlineOperationActive,
    },
    allowChapterRefresh: renderState.canRefreshCurrentChapter(),
  };
  const preferences: ReaderControlPreferencesSnapshot = {
    brightness: {
      percent: chrome.brightnessPercent,
      automatic: shared.brightnessSession.automatic(),
      revision: chrome.brightnessRevision,
    },
    appearance: chrome.appearanceSnapshot,
    conversion: {
      identity: `${sourceId}:${bookId}`,
      mode: chrome.chineseConversionMode,
    },
    settings: chrome.readerSettingsSnapshot,
    widePageLayout: chrome.readerSettingsSnapshot.widePageLayout ?? 'spread',
    pageTurnSimulationAvailable: !pageTurn.bookTurnRuntimeFailed,
  };
  const playback: ReaderControlPlaybackSnapshot = {
    automatic: {
      status: automatic.status,
      speedSeconds: automatic.speedSeconds,
      remainingSeconds: controlVisible || activeLaunch !== undefined ? automatic.remainingSeconds : undefined,
      awaitingPageCommit: controlVisible || activeLaunch !== undefined ? automatic.awaitingPageCommit : false,
      timerMinutes: autoConfig.timerMinutes,
      timerSeconds: autoConfig.timerSeconds,
      timerSummary: formatReaderAutoPageFullTimerSummary(autoConfig),
      followHighlight: autoConfig.followHighlight,
    },
    speech: {
      state: controlVisible || activeLaunch !== undefined ? session.ttsState : hiddenTtsState,
      timerMode: session.ttsTimerMode,
      timerMinutes: session.ttsTimerMinutes,
      timerSeconds: session.ttsTimerSeconds,
      followHighlight: session.ttsFollowHighlight,
      pauseOnInterruption: session.ttsPauseOnInterruption,
      allowMixing: session.ttsAllowMixing,
      backgroundPlayback: session.ttsBackgroundPlayback,
      keepScreenOn: session.ttsKeepScreenOn,
      failurePolicy: session.ttsFailurePolicy,
      engine: session.ttsEngine,
      httpEngines: session.ttsHttpEngines,
      configurationRecovery: overlay.ttsConfigurationRecovery,
      configurationLoading: overlay.ttsConfigurationLoading,
      configurationLoadFailed: overlay.ttsConfigurationLoadFailed,
      configurationNotice: overlay.ttsConfigurationNotice,
      voiceOptions: session.ttsVoiceOptions,
      language: session.ttsLanguage,
      person: session.ttsPerson,
    },
  };

  if (previous === undefined) return new ReaderControlPanelFrame({ geometry, launch, document, preferences, playback });
  const sameGeometryFacts = sameGeometry(previous.geometry, geometry);
  const sameLaunchFacts = sameLaunch(previous.launch, launch);
  const sameDocumentFacts = sameDocument(previous.document, document);
  const samePreferencesFacts = samePreferences(previous.preferences, preferences);
  const samePlaybackFacts = samePlayback(previous.playback, playback);
  if (sameGeometryFacts && sameLaunchFacts && sameDocumentFacts && samePreferencesFacts && samePlaybackFacts) return previous;
  return new ReaderControlPanelFrame({
    geometry: sameGeometryFacts ? previous.geometry : geometry,
    launch: sameLaunchFacts ? previous.launch : launch,
    document: sameDocumentFacts ? previous.document : document,
    preferences: samePreferencesFacts ? previous.preferences : preferences,
    playback: samePlaybackFacts ? previous.playback : playback,
  });
}

function sameGeometry(first: ReaderControlGeometrySnapshot, second: ReaderControlGeometrySnapshot): boolean {
  return first.directSheet === second.directSheet &&
    first.fixedIsland === second.fixedIsland &&
    first.allowsTextSelection === second.allowsTextSelection &&
    first.fontScale === second.fontScale &&
    first.theme.ink === second.theme.ink && first.theme.muted === second.theme.muted &&
    first.theme.primary === second.theme.primary && first.theme.panel === second.theme.panel &&
    first.theme.panelSoft === second.theme.panelSoft && first.theme.line === second.theme.line &&
    first.theme.lineStrong === second.theme.lineStrong &&
    first.layout === second.layout &&
    first.reduceMotion === second.reduceMotion &&
    first.inputEnabled === second.inputEnabled &&
    first.obscured === second.obscured &&
    first.openRevision === second.openRevision &&
    first.temporary.dismissRevision === second.temporary.dismissRevision &&
    first.temporary.retireRevision === second.temporary.retireRevision &&
    first.temporary.layer === second.temporary.layer;
}

function sameLaunch(first: ReaderControlLaunchSnapshot, second: ReaderControlLaunchSnapshot): boolean {
  return first.sample === second.sample &&
    first.generation === second.generation &&
    first.sourceKind === second.sourceKind &&
    first.ownsControls === second.ownsControls &&
    first.topBarOffsetY === second.topBarOffsetY &&
    first.dockOffsetY === second.dockOffsetY &&
    first.recovering === second.recovering;
}

function sameDocument(first: ReaderControlDocumentSnapshot, second: ReaderControlDocumentSnapshot): boolean {
  return first.bookTitle === second.bookTitle &&
    first.chapterTitle === second.chapterTitle &&
    first.inBookshelf === second.inBookshelf &&
    first.source.id === second.source.id &&
    first.source.bookId === second.source.bookId &&
    first.source.name === second.source.name &&
    first.progressPercent === second.progressPercent &&
    first.chapterSelectionPending === second.chapterSelectionPending &&
    first.pendingChapterIndex === second.pendingChapterIndex &&
    first.totalChapters === second.totalChapters &&
    first.readableChapterPosition === second.readableChapterPosition &&
    first.chapterIndex === second.chapterIndex &&
    first.chapterOffsetScalar === second.chapterOffsetScalar &&
    first.bookmarks.allowChapterStart === second.bookmarks.allowChapterStart &&
    first.bookmarks.loadFailed === second.bookmarks.loadFailed &&
    first.bookmarks.message === second.bookmarks.message &&
    first.bookmarks.recovery === second.bookmarks.recovery &&
    first.bookmarks.book === second.bookmarks.book &&
    first.bookmarks.pageStatus === second.bookmarks.pageStatus &&
    first.bookmarks.pageEnabled === second.bookmarks.pageEnabled &&
    first.bookmarks.pageState === second.bookmarks.pageState &&
    first.bookmarks.pageCount === second.bookmarks.pageCount &&
    first.catalog.publication === second.catalog.publication &&
    first.catalog.revision === second.catalog.revision &&
    first.catalog.complete === second.catalog.complete &&
    first.catalog.loading === second.catalog.loading &&
    first.catalog.loadFailed === second.catalog.loadFailed &&
    first.catalog.chapterCount === second.catalog.chapterCount &&
    first.catalog.position === second.catalog.position &&
    first.search.query === second.search.query &&
    first.search.revision === second.search.revision &&
    first.search.publication === second.search.publication &&
    first.replace === second.replace &&
    first.recovery.available === second.recovery.available &&
    first.recovery.identity === second.recovery.identity &&
    first.download.chapterEnabled === second.download.chapterEnabled &&
    first.download.bookEnabled === second.download.bookEnabled &&
    first.download.bookActive === second.download.bookActive &&
    first.allowChapterRefresh === second.allowChapterRefresh &&
    first.catalog.defaultEntries === second.catalog.defaultEntries &&
    first.catalog.contentMetrics === second.catalog.contentMetrics &&
    first.search.manga === second.search.manga;
}

function samePreferences(first: ReaderControlPreferencesSnapshot, second: ReaderControlPreferencesSnapshot): boolean {
  return first.brightness.percent === second.brightness.percent &&
    first.brightness.automatic === second.brightness.automatic &&
    first.brightness.revision === second.brightness.revision &&
    first.appearance === second.appearance &&
    first.conversion.identity === second.conversion.identity &&
    first.conversion.mode === second.conversion.mode &&
    first.settings === second.settings &&
    first.widePageLayout === second.widePageLayout &&
    first.pageTurnSimulationAvailable === second.pageTurnSimulationAvailable;
}

function samePlayback(first: ReaderControlPlaybackSnapshot, second: ReaderControlPlaybackSnapshot): boolean {
  return first.automatic.status === second.automatic.status &&
    first.automatic.speedSeconds === second.automatic.speedSeconds &&
    first.automatic.remainingSeconds === second.automatic.remainingSeconds &&
    first.automatic.awaitingPageCommit === second.automatic.awaitingPageCommit &&
    first.automatic.timerMinutes === second.automatic.timerMinutes &&
    first.automatic.timerSeconds === second.automatic.timerSeconds &&
    first.automatic.timerSummary === second.automatic.timerSummary &&
    first.automatic.followHighlight === second.automatic.followHighlight &&
    first.speech.state === second.speech.state &&
    first.speech.timerMode === second.speech.timerMode &&
    first.speech.timerMinutes === second.speech.timerMinutes &&
    first.speech.timerSeconds === second.speech.timerSeconds &&
    first.speech.followHighlight === second.speech.followHighlight &&
    first.speech.pauseOnInterruption === second.speech.pauseOnInterruption &&
    first.speech.allowMixing === second.speech.allowMixing &&
    first.speech.backgroundPlayback === second.speech.backgroundPlayback &&
    first.speech.keepScreenOn === second.speech.keepScreenOn &&
    first.speech.failurePolicy === second.speech.failurePolicy &&
    first.speech.engine === second.speech.engine &&
    first.speech.httpEngines === second.speech.httpEngines &&
    first.speech.configurationRecovery === second.speech.configurationRecovery &&
    first.speech.configurationLoading === second.speech.configurationLoading &&
    first.speech.configurationLoadFailed === second.speech.configurationLoadFailed &&
    first.speech.configurationNotice === second.speech.configurationNotice &&
    first.speech.voiceOptions === second.speech.voiceOptions &&
    first.speech.language === second.speech.language &&
    first.speech.person === second.speech.person;
}
