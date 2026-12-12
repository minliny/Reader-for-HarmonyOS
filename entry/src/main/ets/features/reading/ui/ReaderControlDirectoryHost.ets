import vibrator from '@ohos.vibrator';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { ReaderControlReplacePanel } from '../presentation/ReaderControlReplacePanel';
import { createReaderTtsState, type ReaderTtsState } from '../application/ReaderTtsState';
import type { ReaderContentSearchPublication } from '../presentation/ReaderContentSearchPublication';
import { formatReaderAutoPageFullTimerSummary } from './ReaderAutoPageState';
import type { ReadingSessionResources } from './ReadingSessionContext';
import type { ReaderControlGeometryHost } from './ReaderControlLayout';
import { ReaderControlPanel, ReaderControlPanelFrame } from './ReaderControlPanelHost';
import {
  copyReaderControlSessionState,
  createReaderControlSessionState,
  defaultReaderControlIntent,
  readerControlContentLocation,
  readerControlHostCloseCommitted,
  readerControlHostClosing,
  readerControlHostPage,
  readerControlHostVisible,
  type ReaderControlDocumentSnapshot,
  type ReaderControlGeometrySnapshot,
  type ReaderControlIntent,
  type ReaderControlIntentHandler,
  type ReaderControlIntentResult,
  type ReaderControlLaunchSnapshot,
  type ReaderControlPage,
  type ReaderControlPlaybackSnapshot,
  type ReaderControlPreferencesSnapshot,
  type ReaderControlSessionState,
} from '../presentation/ReaderControlState';

export interface ReaderControlDirectoryPreparationPort {
  readonly suspend: () => void;
  readonly drain: () => void;
}

export interface ReaderControlDirectoryLifecycle {
  readonly publish: (session: ReaderControlSessionState) => void;
  readonly applyWindowPolicy: () => void;
  readonly geometry: () => ReaderControlGeometryHost;
  readonly cancelAutomaticStart: () => void;
  readonly scheduleSpeechFollow: () => void;
  readonly publishClosing: (closing: boolean) => void;
  readonly windowOwnedByControl: () => boolean;
  readonly preparation: () => ReaderControlDirectoryPreparationPort;
  readonly search: () => ReaderContentSearchPublication;
  readonly bumpSearchRevision: () => void;
  readonly replace: () => ReaderControlReplacePanel;
  readonly preparePage: (page: ReaderControlPage) => void;
  readonly resetSearch: () => void;
  readonly canResumeReading: () => boolean;
  readonly resumeAutomatic: () => void;
}

export class ReaderControlDirectorySession {
  private session: ReaderControlSessionState;
  private visual: ReaderControlSessionState = createReaderControlSessionState();
  private nativeWrite: ((session: ReaderControlSessionState) => void) | undefined = undefined;
  private observedPage: ReaderControlPage = 'home';
  private observedModule: string = 'home';
  private closeRevision: number = 0;
  private visit: number = 0;
  private hasAdmitted: boolean = false;
  private admitting: boolean = false;
  private readonly lifecycle: ReaderControlDirectoryLifecycle;
  private controlPanelFrame: ReaderControlPanelFrame | undefined = undefined;
  private controlPanelFrameEpoch: number = 0;
  private readonly hiddenTtsState: ReaderTtsState = createReaderTtsState(false);

  constructor(initial: ReaderControlSessionState, lifecycle: ReaderControlDirectoryLifecycle) {
    this.session = initial;
    this.lifecycle = lifecycle;
  }

  read(): ReaderControlSessionState { return this.session; }
  visualSession(): ReaderControlSessionState { return this.visual; }
  visitRevision(): number { return this.visit; }

  panelFrame(resources: ReadingSessionResources): ReaderControlPanelFrame {
    const frame = readerControlFrame(resources, this.controlPanelFrame, this.hiddenTtsState);
    if (frame !== this.controlPanelFrame) this.controlPanelFrameEpoch += 1;
    this.controlPanelFrame = frame;
    return frame;
  }

  syncPanelFrame(resources: ReadingSessionResources): number {
    this.panelFrame(resources);
    return this.controlPanelFrameEpoch;
  }

  currentPanelFrame(): ReaderControlPanelFrame | undefined { return this.controlPanelFrame; }

  beginMount(): void {
    this.controlPanelFrame = undefined;
    this.copyVisual(this.session);
    this.closeRevision = 0;
    this.observedPage = 'home';
    this.observedModule = 'home';
  }

  copyVisual(session: ReaderControlSessionState): void {
    this.visual = copyReaderControlSessionState(session);
  }

  admitVisual(session: ReaderControlSessionState): void {
    const wasPresented = this.lifecycle.windowOwnedByControl();
    this.copyVisual(session);
    const closing = readerControlHostClosing(session);
    this.lifecycle.publishClosing(closing);
    const nowPresented = readerControlHostVisible(session) || closing;
    if (wasPresented !== nowPresented) {
      this.lifecycle.applyWindowPolicy();
    }
  }

  connect(write: (session: ReaderControlSessionState) => void): () => void {
    this.nativeWrite = write;
    return (): void => {
      if (this.nativeWrite === write) this.nativeWrite = undefined;
    };
  }

  request(session: ReaderControlSessionState): void {
    if (this.nativeWrite !== undefined) this.nativeWrite(session);
    else if (this.session !== session) this.admit(session);
  }

  admit(session: ReaderControlSessionState): void {
    if ((this.hasAdmitted && this.session === session) || this.admitting) return;
    this.admitting = true;
    try {
      this.hasAdmitted = true;
      this.session = session;
      this.lifecycle.publish(session);
      this.applySession();
    } finally {
      this.admitting = false;
    }
  }

  private applySession(): void {
    const host = this.lifecycle;
    const geometry = host.geometry();
    if (readerControlHostVisible(this.session)) host.cancelAutomaticStart();
    else host.scheduleSpeechFollow();
    this.copyVisual(this.session);
    host.publishClosing(readerControlHostClosing(this.session));
    host.applyWindowPolicy();
    if (readerControlHostVisible(this.session)) host.preparation().suspend();
    const page = readerControlHostPage(this.session);
    const previous = this.observedPage;
    if (page !== previous) {
      this.observedPage = page;
      if ((previous === 'quickSearch' || previous === 'fullSearch') &&
        page !== 'quickSearch' && page !== 'fullSearch' && host.search().retirePresentation()) {
        host.bumpSearchRevision();
      }
      if (previous === 'quickReplace' && page !== 'quickReplace') host.replace().advancePanel();
    }
    const location = readerControlContentLocation(this.session);
    const module = location.level === 'secondary' ? location.module : 'home';
    if (module !== this.observedModule) {
      this.visit += 1;
      this.observedModule = module;
      host.preparePage(page);
    }
    if (!readerControlHostCloseCommitted(this.session, this.closeRevision)) return;
    this.closeRevision = this.session.closeRevision;
    geometry.invalidateBackdrop();
    geometry.hideKeyboardIfVisible();
    geometry.dismissTemporaryLayers();
    host.search().cancel();
    host.replace().advancePanel();
    host.resetSearch();
    if (host.canResumeReading()) {
      host.preparation().drain();
      host.resumeAutomatic();
    }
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
    if (this.owner !== undefined && this.controlSession !== this.owner.read()) {
      this.onNativeControlSessionChanged();
    }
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
  resources: ReadingSessionResources,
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

function readerControlFrame(
  resources: ReadingSessionResources,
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
  const selectionPending = shared.directoryOps.selection.ticket !== undefined ||
    (published.currentChapter === undefined && published.retainedChapterFrame !== undefined);
  const owner = route.bookmarkIdentity();
  const previousBook = previous?.document.bookmarks.book;
  const retainBookmarks = controlVisible && selectionPending && previous !== undefined &&
    owner?.sourceId === previousBook?.sourceId && owner?.bookId === previousBook?.bookId;
  const bookmarkRecovery = route.bookmarkRecovery();
  const catalog = published.catalogNavigation;
  const catalogPosition = shared.directoryOps.catalogPosition();
  const chapterIndex = published.activeChapterIndex;
  const sourceId = route.sourceId();
  const bookId = route.bookId();
  const remote = sourceId !== resources.localSourceId;
  const offlineOperationActive = route.offlineBookOperationActive();
  const automatic = shared.autoPage.snapshot(session.autoPageRevision);
  const autoConfig = shared.autoPage.configurationAt(session.autoPageRevision);
  const document: ReaderControlDocumentSnapshot = {
    bookTitle: route.bookTitle(),
    chapterTitle: chrome.chapterTitle,
    source: {
      id: sourceId,
      bookId,
      name: route.sourceName(),
    },
    progressPercent: renderState.controlProgress(),
    chapterSelectionPending: selectionPending,
    totalChapters: catalog?.readableChapterCount ?? chrome.tocEntries.length,
    readableChapterPosition: catalogPosition >= 0 ? catalogPosition : readableTocPosition(chrome.tocEntries, chapterIndex),
    chapterIndex,
    bookmarks: {
      allowChapterStart: route.chapterStartBookmarkCreationEnabled(),
      loadFailed: chrome.controlBookmarkLoadFailed,
      message: route.bookmarkLoadMessage(),
      recovery: bookmarkRecovery,
      book: owner,
      pageStatus: retainBookmarks
        ? previous.document.bookmarks.pageStatus
        : controlVisible
          ? renderState.pageBookmarkStatus(route)
          : 'unknown',
      pageEnabled: retainBookmarks
        ? previous.document.bookmarks.pageEnabled
        : controlVisible && renderState.pageBookmarkEnabled(route),
    },
    catalog: {
      publication: previous === undefined ? shared.directoryOps.publication : previous.document.catalog.publication,
      revision: chrome.controlDirectoryEntriesRevision,
      complete: !published.catalogPending,
      loading: session.entryCatalogLoading,
      loadFailed: session.entryCatalogLoadFailed,
      chapterCount: catalog?.chapterCount ?? chrome.tocEntries.length,
      position: catalogPosition,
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
        bookmarkRecovery.bookmarks.visible || bookmarkRecovery.offline.visible,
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

function readableTocPosition(entries: LocalReadingTocEntry[], chapter: number): number {
  let position = 0;
  for (const entry of entries) {
    if (entry.navigable === false) continue;
    if (entry.index === chapter) return position;
    position += 1;
  }
  return -1;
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
    first.source.id === second.source.id &&
    first.source.bookId === second.source.bookId &&
    first.source.name === second.source.name &&
    first.progressPercent === second.progressPercent &&
    first.chapterSelectionPending === second.chapterSelectionPending &&
    first.totalChapters === second.totalChapters &&
    first.readableChapterPosition === second.readableChapterPosition &&
    first.chapterIndex === second.chapterIndex &&
    first.bookmarks.allowChapterStart === second.bookmarks.allowChapterStart &&
    first.bookmarks.loadFailed === second.bookmarks.loadFailed &&
    first.bookmarks.message === second.bookmarks.message &&
    first.bookmarks.recovery === second.bookmarks.recovery &&
    first.bookmarks.book === second.bookmarks.book &&
    first.bookmarks.pageStatus === second.bookmarks.pageStatus &&
    first.bookmarks.pageEnabled === second.bookmarks.pageEnabled &&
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
    first.speech.voiceOptions === second.speech.voiceOptions &&
    first.speech.language === second.speech.language &&
    first.speech.person === second.speech.person;
}
