import type { ReaderContentSearchGateway } from '../presentation/ReaderContentSearchPublication';
import type { ReadingPlaybackOwner } from '../application/ReadingAuxiliaryFlowBridge';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { ReaderTtsPrivacyPreferences } from '../../../app/ReaderTtsPrivacyPreferences';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { errorMessageOf } from '../../../common/ErrorMessage';
import type { LocalReadingProgress } from '../../../common/reading/LocalReadingFlowTypes';
import type { ReaderTtsPreferencesPatch, ReaderTtsVoiceOption } from '../../../common/tts/ReaderTtsPreferencesState';
import {
  READER_CONTROL_DISMISS_MS,
  READER_CONTROL_EXPAND_MS,
  READER_CONTROL_LAYER_SWITCH_MS,
  READER_CONTROL_MODULE_SWITCH_MS,
  READER_CONTROL_OPEN_MS,
  READER_SHEET_CLOSE_MS,
  READER_SHEET_OPEN_MS,
} from '../../../ui/foundation/ProductMotionTiming';
import {
  READER_FEEDBACK_EXTENDED_MS,
} from '../../../ui/feedback/ReaderTransientFeedback';
import { readerMotionValueDurationMs } from '../../../ui/foundation/ReaderMotionDurationPolicy';
import { readerMotionReducedFadeParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { READER_LAYOUT_DEBUG_BUILD } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import { ReadingPrefetchHost, type ReadingPrefetchActivity, type ReadingPrefetchSessionToken } from '../application/ReadingPrefetchHost';
import type { ReadingContentSearchResult } from '../application/ReadingSessionContracts';
import type { ReadingSurfacePageFragment } from './ReadingSurface';
import {
  ReaderTtsConfigurationHost,
  type ReaderTtsConfigurationDraft,
  type ReaderTtsConfigurationSnapshot,
} from '../application/ReaderTtsConfigurationHost';
import type { ReaderTtsChapterRef, ReaderTtsConfig } from '../application/ReaderTtsGateway';
import { ReaderTtsCredentialStore } from '../application/ReadingPlatformBridge';
import { admitReaderTtsRate, ReaderTtsPreparation } from '../application/ReaderTtsConfigAdmission';
import { ReaderTtsPreferenceHost, type ReaderTtsPreferenceAdmission } from '../application/ReaderTtsPreferenceHost';
import { ReaderTtsPreferencesGateway } from '../application/ReaderTtsPreferencesGateway';
import { CoreReadingAnchor, type CoreReadingLayout } from '../application/ReadingMeasurementFacts';
import { readingChapterLayoutMap } from '../application/ReadingSurfaceLayoutMap';
import {
  ReaderTtsRuntimeBinding,
  ReaderTtsSessionCoordinator,
  loadNextReaderTtsChapter,
  type ReaderTtsAuditionReceipt,
  type ReaderTtsChapterAdvanceInput,
  type ReaderTtsProgressCommit,
  type ReaderTtsStartInput,
} from '../application/ReaderTtsSessionCoordinator';
import {
  createReaderTtsState,
  readerTtsCoreRateForMultiplier,
  readerTtsRatePercentForMultiplier,
  readerTtsStateWithError,
  READER_TTS_RATE_MIN,
  READER_TTS_RATE_MAX,
  READER_TTS_RATE_STEP_SCALE,
  READER_TTS_TIMER_MAX_MINUTES,
  READER_TTS_TIMER_MAX_SECONDS,
  type ReaderTtsState,
  type ReaderTtsTimerMode,
} from '../application/ReaderTtsState';
import type { ReadingExitSpeech } from '../application/ReadingProgressCoordinator';
import type { ReadingSessionChapter } from '../application/ReadingChapterWindow';
import type { ReaderTtsFollowScope } from '../presentation/ReaderReadingFollowTypes';
import { ReaderSourceSwitchReveal } from '../presentation/ReaderSourceSwitchReveal';
import { readerTtsSessionBlocksAutoPageStart } from './ReaderSessionCapsuleModel';
import {
  backReaderControlHostSession,
  dismissReaderControlSession,
  openReaderControlSession,
  readerControlContentLocation,
  readerControlHostClosing,
  readerControlHostPage,
  readerControlHostVisible,
  resumeReaderControlSessionTarget,
  setReaderControlHostPage,
  type ReaderControlHostTiming,
  type ReaderControlPage,
  type ReaderControlSessionState,
} from '../presentation/ReaderControlState';
import {
  type ReaderAutoPageFullConfiguration,
  type ReaderAutoPageState,
} from './ReaderAutoPageState';
import type { ReaderTtsFollowTarget } from './ReaderTtsPageFollow';
import { ReaderPostLayoutFrame } from '../../../ui/layout/ReaderPostLayoutFrame';
import { ReaderUIFrameCallback } from './ReaderUIFrameCallback';
import type { ReaderPlaybackLaunchMotion } from './ReaderAuxiliarySessionHost';
import type { ReaderPlaybackAndControlInputs } from './ReadingSessionContext';

const SOURCE_SWITCH_RETRY_MS = 180;

export interface ReaderAutoPageHighlightRange {
  startScalar: number;
  endScalar: number;
}

export interface ReaderPlaybackSession extends ReaderContentSearchGateway {
  loadChapter(bookId: string, chapterIndex: number, isCurrent: () => boolean): Promise<ReadingSessionChapter>;
}

export interface ReaderPlaybackEffects {
  readonly session: () => ReaderPlaybackSession | undefined;
  readonly beginControlOpen: () => boolean;
  readonly advanceControlRender: () => void;
  readonly retireTurnInput: () => void;
  readonly cancelAutomaticPageStart: (origin: 'autoTimer' | 'ttsFollow') => void;
  readonly requestExit: () => void;
  readonly refreshChapter: () => void;
  readonly hydrateCatalog: () => Promise<void> | undefined;
  readonly advanceSpeechChapter: (index: number, offset: number) => void;
  readonly retireStalePlaybackChapter: () => void;
  readonly commitSpeechProgress: (chapter: ReadingSessionChapter, anchor: CoreReadingAnchor,
    layout: CoreReadingLayout, current: () => boolean, selection: number) => Promise<void>;
  readonly completeEntryWindow: (chapter: ReadingSessionChapter) => Promise<void>;
  readonly retryEntry: () => void;
  readonly followContinuousScalar: (scalar: number) => boolean;
  readonly followPagedSpeech: (chapter: ReadingSessionChapter, target: ReaderTtsFollowTarget) => void;
}

/** Control presentation, playback admission, TTS configuration, recovery and source-switch reveal. */
export class ReaderPlaybackAndControlController {
  private readonly ctx: ReaderPlaybackAndControlInputs;
  private readonly effects: ReaderPlaybackEffects;
  private readonly launchMotion: ReaderPlaybackLaunchMotion;
  private readonly syncControlWindowChrome: (syncVolumeKey: boolean) => void;
  private readonly rearmScreenAwake: () => void;
  private readonly refreshTtsWindowPolicy: () => void;
  readonly sourceSwitchReveal: ReaderSourceSwitchReveal = new ReaderSourceSwitchReveal();
  readonly prefetchHost: ReadingPrefetchHost;
  private prefetchSessionToken: ReadingPrefetchSessionToken;

  private ttsBinding: ReaderTtsRuntimeBinding | undefined = undefined;
  private ttsConfigHostValue: ReaderTtsConfigurationHost | undefined = undefined;
  private readonly ttsPreparation: ReaderTtsPreparation = new ReaderTtsPreparation();
  private ttsPreferences: ReaderTtsPreferenceHost | undefined = undefined;
  private ttsPrivacyUnsubscribe: (() => void) | undefined = undefined;
  private ttsStartGeneration: number = 0;

  private pendingChapterControlClose: (() => void) | undefined = undefined;
  private sourceSwitchFadeTimer: number = -1;
  private quickSearchScope: number = 0;
  private recoveryOpenGeneration: number = 0;
  private recoverySelectionToken: number = 0;

  private get ttsCoordinatorValue(): ReaderTtsSessionCoordinator | undefined {
    return this.ttsBinding?.coordinator;
  }

  constructor(ctx: ReaderPlaybackAndControlInputs, launchMotion: ReaderPlaybackLaunchMotion, effects: ReaderPlaybackEffects,
    syncControlWindowChrome: (syncVolumeKey: boolean) => void, rearmScreenAwake: () => void,
    refreshTtsWindowPolicy: () => void) {
    this.ctx = ctx;
    this.launchMotion = launchMotion;
    this.effects = effects;
    this.syncControlWindowChrome = syncControlWindowChrome;
    this.rearmScreenAwake = rearmScreenAwake;
    this.refreshTtsWindowPolicy = refreshTtsWindowPolicy;
    this.prefetchHost = ReadingPrefetchHost.forRuntime(ctx.shared.replaceRuntime);
    this.prefetchSessionToken = this.prefetchHost.createSessionToken();
  }

  // ---- Control Presentation, Search & Replace ----

  openControl(page?: ReaderControlPage): void {
    if (!this.isControlInputEnabled()) return;
    const launchPrep = this.launchMotion.prepareControlOpen(page);
    if (launchPrep.intercepted) return;
    const current = this.ctx.renderState.chrome.controlSession;
    const dismissing = readerControlHostClosing(current) || current.transition?.kind === 'dismiss';
    if (this.ctx.renderState.overlay.readerRecoveryRequested && !dismissing) this.retireRecovery();
    if (this.controlVisible() && !dismissing && page === undefined) return;
    if (page === undefined && !(dismissing ? this.readerInputIsCurrent() : this.isReaderPageInteractionEnabled())) return;
    if (!this.effects.beginControlOpen()) return;
    const capsuleOrigin = launchPrep.capsuleOrigin;
    const timing = this.controlTiming();
    let next = readerControlHostVisible(current) && !dismissing
      ? current
      : openReaderControlSession(current, timing.showDurationMs);
    if (page !== undefined && page !== 'home') {
      next = setReaderControlHostPage(next, page, timing);
    } else if (capsuleOrigin !== undefined && capsuleOrigin.level === 'secondary') {
      next = resumeReaderControlSessionTarget(next, capsuleOrigin, timing.showDurationMs);
      if (next.transition !== undefined) {
        next.transition.kind = 'open';
        next.transition.intent = 'forward';
      }
    }
    const previousVisit = this.ctx.shared.controlDirectory.visitRevision();
    this.ctx.renderState.chrome.controlOpenRevision += 1;
    this.ctx.shared.controlDirectory.request(next);
    if (this.ctx.shared.controlDirectory.visitRevision() === previousVisit) {
      this.prepareControlPage(readerControlHostPage(next));
    }
    this.syncControlWindowChrome(false);
  }

  hideControl(): void {
    const current = this.ctx.renderState.chrome.controlSession;
    if (!readerControlHostVisible(current)) return;
    this.launchMotion.rememberCapsuleOriginOnHide(readerControlContentLocation(current));
    this.dismissControlShell();
  }

  hideControlAfterChapterCommit(awaitPagePresentation: boolean = false): void {
    this.pendingChapterControlClose = undefined;
    if (!this.controlVisible() || this.controlShellExitArmed()) return;
    const lifecycle = this.ctx.renderState.published.lifecycleGeneration;
    const selection = this.ctx.route.chapterSelectionToken();
    const openRevision = this.ctx.renderState.chrome.controlOpenRevision;
    const isCurrent = (): boolean => this.ctx.renderState.published.mounted &&
      lifecycle === this.ctx.renderState.published.lifecycleGeneration &&
      selection === this.ctx.route.chapterSelectionToken() &&
      openRevision === this.ctx.renderState.chrome.controlOpenRevision &&
      this.controlVisible() && !this.controlShellExitArmed();
    const closeIfCurrent = (): void => { if (isCurrent()) this.hideControl(); };
    const closeAfterLayout = (): void => {
      if (!isCurrent()) return;
      try {
        const context = this.ctx.route.uiContext();
        context.postFrameCallback(new ReaderPostLayoutFrame(context, closeIfCurrent));
      } catch (_detached) { closeIfCurrent(); }
    };
    // The new page schedules its own frame. Start the sheet's post-layout
    // callback from that acknowledgement to keep their layout work apart.
    if (awaitPagePresentation) this.pendingChapterControlClose = closeAfterLayout;
    else closeAfterLayout();
  }

  onPagedChapterPresented(revision: number): void {
    if (revision !== this.ctx.renderState.pageTurn.pageTurnRenderRevision) return;
    const close = this.pendingChapterControlClose;
    this.pendingChapterControlClose = undefined;
    close?.();
  }

  dismissControlShell(): void {
    this.pendingChapterControlClose = undefined;
    const current = this.ctx.renderState.chrome.controlSession;
    const next = dismissReaderControlSession(current, this.controlTiming().dismissDurationMs);
    this.ctx.shared.controlDirectory.request(next);
    this.syncControlWindowChrome(false);
    this.effects.advanceControlRender();
  }

  requestBack(): boolean {
    if (!this.isControlInputEnabled()) return false;
    const geometry = this.ctx.shared.controlGeometry;
    geometry.invalidateBackdrop();
    if (geometry.consumeKeyboardBack()) return true;
    if (geometry.consumeTemporaryBack()) return true;
    const launch = this.ctx.renderState.overlay.sessionLaunch;
    if (launch !== undefined) {
      const stageOwns = launch.ownership === 'stage';
      this.launchMotion.cancel('leave');
      if (stageOwns && this.controlVisible()) {
        this.dismissControlShell();
        return true;
      }
    }
    if (this.recoveryRequestCurrent()) {
      this.retireRecovery();
      if (readerControlHostPage(this.ctx.renderState.chrome.controlSession) !== 'moduleDirectory') return true;
    }
    const back = backReaderControlHostSession(this.controlMotionSession(), this.controlTiming());
    if (back.consumed) {
      this.requestControlSession(back.state);
      return true;
    }
    if (this.controlVisible()) return true;
    this.effects.requestExit();
    return true;
  }

  switchSource(focusId?: string): void {
    this.ctx.route.onSwitchSource(focusId);
  }

  setControlPage(page: ReaderControlPage): void {
    if (this.ctx.renderState.overlay.sessionLaunch !== undefined) {
      this.launchMotion.cancel('sourceChanged');
    }
    const timing = this.controlTiming();
    const next = setReaderControlHostPage(this.ctx.shared.controlDirectory.visualSession(), page, timing);
    this.requestControlSession(next);
  }

  requestControlSession(next: ReaderControlSessionState): void {
    this.ctx.shared.controlDirectory.request(next);
  }

  prepareControlPage(page: ReaderControlPage): void {
    if (page === 'moduleDirectory') {
      this.ctx.shared.directoryOps.retainDirectory();
      this.ctx.shared.directoryOps.loadBookmarks();
    } else if (page === 'quickReplace') {
      this.ctx.shared.replacePanel.open(this.ctx.route.bookTitle);
      this.prepareControlReplacePage();
    } else if (page === 'moduleTts' || page === 'fullTts') {
      this.refreshTtsConfig();
    }
  }

  prepareControlReplacePage(): void {
    this.ctx.shared.replacePanel.prepare(`${this.ctx.route.sourceId()}:${this.ctx.route.bookId()}`);
  }

  controlMotionSession(): ReaderControlSessionState {
    return this.ctx.shared.controlDirectory.visualSession();
  }

  controlVisible(): boolean {
    return readerControlHostVisible(this.ctx.renderState.chrome.controlSession);
  }

  controlShellExitArmed(): boolean {
    return readerControlHostClosing(this.ctx.renderState.chrome.controlSession);
  }

  controlTiming(): ReaderControlHostTiming {
    const reduced = this.ctx.route.reduceMotion();
    return {
      showDurationMs: readerMotionValueDurationMs(READER_CONTROL_OPEN_MS, reduced),
      dismissDurationMs: readerMotionValueDurationMs(READER_CONTROL_DISMISS_MS, reduced),
      morphDurationMs: readerMotionValueDurationMs(READER_CONTROL_EXPAND_MS, reduced),
      navigateDurationMs: readerMotionValueDurationMs(READER_CONTROL_MODULE_SWITCH_MS, reduced),
      layerDurationMs: readerMotionValueDurationMs(READER_CONTROL_LAYER_SWITCH_MS, reduced),
      directSheetDurationMs: readerMotionValueDurationMs(READER_SHEET_OPEN_MS, reduced),
      directSheetCloseDurationMs: readerMotionValueDurationMs(READER_SHEET_CLOSE_MS, reduced),
      fixedIsland: true,
    };
  }

  isControlInputEnabled(): boolean {
    return this.ctx.renderState.controlInputEnabled(this.ctx.route);
  }

  readerInputIsCurrent(): boolean {
    return this.isControlInputEnabled() && !this.recoveryRequestCurrent();
  }

  recoveryInputIsCurrent(): boolean {
    return this.isControlInputEnabled() && !this.ctx.route.sourceSwitchPresentationVisible() && !this.controlVisible();
  }

  isReaderPageInteractionEnabled(): boolean {
    return this.ctx.renderState.pageInteractionEnabled(this.ctx.route);
  }

  onControlInputBoundaryChanged(): void {
    if (!this.isReaderPageInteractionEnabled()) {
      this.effects.retireTurnInput();
      this.retirePendingStarts();
    }
    this.syncControlWindowChrome(true);
    this.observePrefetchActivity();
  }

  onControlObscuredChanged(): void {
    if (this.ctx.route.controlObscured()) {
      this.ctx.shared.autoPage.pause('touch');
    }
    this.onControlInputBoundaryChanged();
  }

  admitSessionControlClosing(closing: boolean): void {
    this.ctx.renderState.chrome.sessionControlClosing = closing;
  }

  openReplaceRecovery(generation: number): void {
    const view = this.ctx.renderState.overlay.replaceRecovery;
    if (!view.visible || generation !== view.generation) return;
    this.openControl('quickReplace');
  }

  openQuickReplace(): void {
    this.setControlPage('quickReplace');
  }

  importControlReplace(): Promise<void> {
    return this.ctx.shared.replacePanel.importBundle(() => this.ctx.shared.replaceRuntime.jsonDocuments.selectRuleBundleJson());
  }

  exportControlReplace(): Promise<void> {
    return this.ctx.shared.replacePanel.exportBundle((json: string): Promise<string | undefined> =>
      this.ctx.shared.replaceRuntime.jsonDocuments.saveRuleBundleJson(json, 'reader-replace-rules.json'));
  }

  resetQuickSearch(): void {
    this.ctx.renderState.chrome.quickSearchQuery = '';
    this.cancelQuickSearch();
  }

  cancelQuickSearch(): void {
    this.quickSearchScope += 1;
    this.ctx.shared.quickSearchPublication.cancel();
    this.ctx.renderState.chrome.quickSearchRevision += 1;
  }

  updateQuickSearchQuery(query: string): void {
    this.ctx.renderState.chrome.quickSearchQuery = query;
    const state = this.ctx.shared.quickSearchPublication.stateAt(this.ctx.renderState.chrome.quickSearchRevision);
    if (query.trim().length === 0 &&
      (state.kind === 'loading' || (state.kind === 'results' && state.loadingMore === true))) {
      this.quickSearchScope += 1;
      this.ctx.shared.quickSearchPublication.cancel();
    }
    this.ctx.renderState.chrome.quickSearchRevision += 1;
  }

  runQuickSearch(): void {
    const gateway = this.effects.session();
    if (gateway === undefined) return;
    const keyword = this.ctx.renderState.chrome.quickSearchQuery.trim();
    if (keyword.length === 0) {
      this.resetQuickSearch();
      return;
    }
    this.quickSearchScope += 1;
    const scope = this.quickSearchScope;
    this.ctx.shared.quickSearchPublication.run(
      gateway,
      this.ctx.route.bookId(),
      keyword,
      30,
      (): boolean =>
        this.ctx.renderState.published.mounted && scope === this.quickSearchScope,
      (): void => {
        this.ctx.renderState.chrome.quickSearchRevision += 1;
      },
    );
  }

  loadMoreQuickSearch(automatic: boolean = false): void {
    const scope = this.quickSearchScope;
    const active = (): boolean =>
      this.ctx.renderState.published.mounted && scope === this.quickSearchScope;
    const changed = (): void => {
      this.ctx.renderState.chrome.quickSearchRevision += 1;
    };
    if (automatic) {
      this.ctx.shared.quickSearchPublication.needMore(this.ctx.route.bookId(), 30, active, changed);
    } else {
      this.ctx.shared.quickSearchPublication.more(this.ctx.route.bookId(), 30, active, changed);
    }
  }

  selectSearchResult(result: ReadingContentSearchResult, scope: number, ordinal: number): void {
    this.ctx.shared.directoryOps.observeQuickSelection(
      `${result.sourceId}:${result.bookId}`,
      scope,
      ordinal,
      this.quickSearchScope,
      result,
    );
  }

  refreshCurrentChapter(): void {
    if (!this.ctx.renderState.canRefreshCurrentChapter()) return;
    this.effects.refreshChapter();
  }

  dismissTemporaryLayer(): void {
    this.ctx.renderState.chrome.controlTemporaryLayerPresented = '';
    this.ctx.renderState.chrome.dismissControlTemporaryRevision += 1;
  }

  // ---- Auto-page, Prefetch & Capsule Visibility ----

  retireNavigationPlayback(owner?: ReadingPlaybackOwner): void {
    this.ctx.shared.auxiliaryFlows.retirePlayback({
      retirePendingStarts: (): void => this.retirePendingStarts(),
      stopSpeech: (): void => {
        this.invalidateSpeechFollow();
        this.clearTtsChapterEndTimer();
        const status = this.ctx.renderState.session.ttsState.status;
        if (status === 'playing' || status === 'preparing' || status === 'paused' ||
          status === 'resuming' || status === 'interrupted') {
          this.stopTtsSession('contentChanged', (error: Error): void => {
            hilog.warn(0x5244, 'Reader', 'TTS navigation stop warning: %{private}s', errorMessageOf(error));
          });
        } else {
          this.stopReaderTtsAudition();
        }
      },
      stopAutomaticPage: (): void => {
        this.ctx.shared.autoPage.reset();
        this.effects.cancelAutomaticPageStart('autoTimer');
        this.launchMotion.onSessionStopped('autoPage');
      },
    }, owner);
  }

  retirePendingStarts(): void {
    const startPending = this.ttsStartGeneration;
    const autoPending = this.ctx.shared.autoPage.pendingStart();
    if (autoPending) {
      this.ctx.shared.autoPage.cancelStart();
    }
    this.ttsStartGeneration += 1;
    const launch = this.ctx.renderState.overlay.sessionLaunch;
    if (launch?.ownership === 'stage' && launch.businessStatus === 'preparing' &&
      ((launch.geometry.type === 'autoPage' && autoPending) ||
        (launch.geometry.type === 'tts' && startPending !== this.ttsStartGeneration))) {
      this.launchMotion.cancel('leave');
    }
  }

  manualInteraction(): void {
    this.observePrefetchActivity(true, true);
    this.retirePendingStarts();
    this.retireRecovery();
    this.invalidateSpeechFollow(true);
    this.rearmScreenAwake();
    this.ctx.shared.autoPage.pause('touch');
  }

  toggleAutoPage(): void {
    this.ctx.shared.auxiliaryFlows.toggleAutomaticPaging({
      inputAllowed: (): boolean => this.isControlInputEnabled(),
      retirePendingStarts: (): void => this.effects.cancelAutomaticPageStart('autoTimer'),
      cancelSpeechStart: (): void => { this.ttsStartGeneration += 1; },
      status: () => this.ctx.shared.autoPage.snapshot(this.ctx.renderState.session.autoPageRevision).status,
      pause: (): void => this.ctx.shared.autoPage.pause('manual'),
      canStart: (): boolean => this.ctx.renderState.published.ready &&
        !this.ctx.renderState.pageTurn.pageTurnSettlementActive &&
        !this.ctx.shared.autoPage.pendingStart(),
      speech: () => this.ttsCoordinatorValue === undefined
        ? undefined
        : { pause: (): Promise<void> => this.ttsCoordinatorValue!.pause() },
      beginStart: (): number => this.ctx.shared.autoPage.beginStart(),
      speechPauseNeeded: (): boolean =>
        readerTtsSessionBlocksAutoPageStart(this.ctx.renderState.session.ttsState.status),
      speechPauseCurrent: (_speech, start: number): (() => boolean) => (): boolean =>
        this.ctx.renderState.published.mounted && this.ctx.shared.autoPage.isStartCurrent(start),
      pauseFailed: (error: Error, isCurrent: () => boolean): void => {
        if (isCurrent()) hilog.warn(0x5244, 'Reader', 'Auto-page TTS pause failed: %{private}s', errorMessageOf(error));
      },
      admitStart: (start: number): boolean => this.ctx.shared.autoPage.admitStart(start),
      start: (resuming: boolean): void => {
        const morphing = this.controlVisible() && this.launchMotion.beginSessionCapsuleMorph('autoPage');
        if (resuming) this.ctx.shared.autoPage.resume();
        else this.ctx.shared.autoPage.start();
        if (morphing) {
          this.launchMotion.acknowledgeAutoPageLaunch('playing');
        } else if (this.controlVisible()) {
          this.launchMotion.rememberStaticSessionCapsuleOrigin('autoPage',
            readerControlContentLocation(this.ctx.renderState.chrome.controlSession));
          this.hideControl();
        }
        this.ctx.shared.autoPage.armPageTimer(true);
        this.ctx.shared.autoPage.armSessionTimer(!resuming);
      },
    });
  }

  stopAutoPage(): void {
    this.launchMotion.onSessionStopped('autoPage');
    this.ctx.shared.autoPage.stop('manual');
  }

  automaticState(): ReaderAutoPageState {
    return this.ctx.shared.autoPage.snapshot(this.ctx.renderState.session.autoPageRevision);
  }

  automaticConfiguration(): ReaderAutoPageFullConfiguration {
    return this.ctx.shared.autoPage.configurationAt(this.ctx.renderState.session.autoPageRevision);
  }

  autoPageHighlightFragment(): ReaderAutoPageHighlightRange | undefined {
    if (!this.automaticConfiguration().followHighlight) return undefined;
    const auto = this.automaticState();
    if (auto.status !== 'running') return undefined;
    const continuous = this.ctx.renderState.continuousActive();
    let visible: ReadingSurfacePageFragment[];
    if (continuous) {
      const projection = this.ctx.renderState.published.continuousProjection;
      visible = projection.fragments.slice(projection.visibleStart, projection.visibleEnd + 1);
    } else {
      visible = this.ctx.renderState.pageTurn.visibleFragments;
    }
    const highlighted = this.ctx.shared.autoPage.highlightVisibleFragment(
      visible,
      (fragment: ReadingSurfacePageFragment): boolean => fragment.text.trim().length > 0,
    );
    if (highlighted === undefined) return undefined;
    return { startScalar: highlighted.startScalar, endScalar: highlighted.endScalar };
  }

  changeAutoPageSpeed(deltaSeconds: number): void {
    this.setAutoPageSpeed(this.automaticState().speedSeconds + deltaSeconds);
  }

  setAutoPageSpeed(nextSpeed: number, onDeclined?: () => void): void {
    if (!this.ctx.shared.autoPage.setSpeed(nextSpeed) && onDeclined !== undefined) {
      onDeclined();
    }
  }

  resumeAutomatic(): void {
    this.ctx.shared.autoPage.resumePendingTurn();
  }

  rollbackSourceSwitch(transactionId: string, scopeId: number): void {
    this.ctx.route.onRollbackReaderTarget(transactionId, scopeId);
  }

  onPrefetchActivityChanged(_activity?: ReadingPrefetchActivity): void {
    this.observePrefetchActivity();
  }

  observePrefetchActivity(interacted: boolean = false, yieldToReading: boolean = false, retiring: boolean = false): void {
    const route = this.ctx.route;
    const chapter = this.ctx.renderState.published.currentChapter;
    if (!route.hasPrefetchListener() || chapter === undefined || chapter.sourceId === this.ctx.localSourceId ||
      chapter.sourceId !== route.sourceId() || chapter.bookId !== route.bookId() || !route.isReaderIdentityCurrent()) return;
    this.ctx.shared.auxiliaryFlows.reportPrefetch({
      chapterIndex: chapter.chapterIndex,
      committed: this.ctx.shared.exitProgress.committed,
      pageStart: (this.ctx.renderState.published.currentPage?.startScalar ?? 0),
      active: !retiring && this.isControlInputEnabled() && !route.windowChromeOverlayActive() &&
        !this.ctx.renderState.published.screenLocked && this.ctx.renderState.published.ready,
      playing: this.ctx.renderState.session.ttsState.status === 'playing' || this.automaticState().status === 'running',
    }, interacted, yieldToReading, route.publishPrefetchActivity);
  }

  isSessionCapsuleVisible(): boolean { return this.ctx.renderState.session.playbackCapsuleActive(); }

  // ---- TTS Playback & Follow ----

  private ensureTtsCoordinator(): ReaderTtsSessionCoordinator | undefined {
    if (this.ttsBinding !== undefined) return this.ttsBinding.coordinator;
    const gateway = this.effects.session();
    if (gateway === undefined) return undefined;
    const runtime = this.ctx.shared.replaceRuntime;
    const lifecycle = this.ctx.renderState.published.lifecycleGeneration;
    const active = (): boolean =>
      this.ctx.renderState.published.mounted &&
      lifecycle === this.ctx.renderState.published.lifecycleGeneration &&
      this.ctx.route.isReaderIdentityCurrent() && this.ttsBinding !== undefined;
    this.ttsBinding = new ReaderTtsRuntimeBinding(
      runtime,
      (progress: ReaderTtsProgressCommit): Promise<void> => this.commitTtsProgress(progress, active),
      (state: ReaderTtsState): void => {
        if (!active()) return;
        this.ctx.renderState.session.ttsState = state;
        const follow = this.ctx.renderState.published.activeTtsFollowLease;
        if (follow !== undefined && !this.ctx.renderState.isTtsFollowCurrent(follow)) this.invalidateSpeechFollow();
        else this.effects.retireStalePlaybackChapter();
        this.launchMotion.syncTtsLaunchState(state.status);
        this.refreshTtsWindowPolicy();
        this.syncTtsFollowState(state);
        this.observePrefetchActivity();
      },
      (chapterRef: ReaderTtsChapterRef): Promise<ReaderTtsChapterAdvanceInput | undefined> => {
        if (!active() || chapterRef.chapterIndex !== this.ctx.renderState.session.ttsState.chapterIndex ||
          this.ctx.renderState.session.ttsTimerMode === 'chapterEnd') {
          return Promise.resolve(undefined);
        }
        return loadNextReaderTtsChapter(this.ctx.shared.chapterWindow, {
          capture: () => {
            const sessionGeneration = this.ctx.renderState.session.ttsState.sessionGeneration;
            const positionGeneration = this.ctx.renderState.session.ttsState.positionGeneration ?? 0;
            return {
              current: (): boolean => active() && this.ctx.route.isReaderIdentityCurrent() &&
                sessionGeneration === this.ctx.renderState.session.ttsState.sessionGeneration &&
                positionGeneration === (this.ctx.renderState.session.ttsState.positionGeneration ?? 0) &&
                chapterRef.chapterIndex === this.ctx.renderState.session.ttsState.chapterIndex,
              select: (idx: number, range): boolean => {
                const continuous = this.ctx.renderState.continuousActive() &&
                  this.ctx.renderState.session.ttsFollowHighlight && range !== undefined;
                this.effects.advanceSpeechChapter(idx, continuous ? range?.charStart ?? 0 : 0);
                return continuous;
              },
            };
          },
          hydrateCatalogIfNeeded: this.effects.hydrateCatalog,
          nextChapterIndex: (): number | undefined =>
            this.ctx.shared.chapterWindow.adjacentChapterIndex(chapterRef.chapterIndex, 1),
          load: (idx: number, current: () => boolean): Promise<ReadingSessionChapter> =>
            gateway.loadChapter(this.ctx.route.bookId(), idx, current),
          admit: (loaded: ReadingSessionChapter): void => {
            this.ctx.shared.chapterWindow.admitNeighbour(loaded);
          },
          chapterRef: (loaded: ReadingSessionChapter): ReaderTtsChapterRef => this.ttsChapter(loaded),
        });
      },
      {
        waitForLaunchMotion: (): Promise<void> => this.launchMotion.waitForLaunchMotion(),
        hideMediaTitle: (): boolean => ReaderTtsPrivacyPreferences.isHidden(),
        onMediaRate: (rate: number): void => {
          if (active()) this.setTtsRate(rate);
        },
        admitHostResume: (origin): boolean => {
          if (!active()) return false;
          if (origin === 'interruptionResume') return this.automaticState().status !== 'running' &&
            this.ctx.renderState.session.ttsState.pauseReason !== 'user';
          this.stopAutoPage();
          return true;
        },
      },
    );
    this.ttsPrivacyUnsubscribe?.();
    this.ttsPrivacyUnsubscribe = ReaderTtsPrivacyPreferences.subscribe((): void => {
      if (this.ctx.renderState.published.mounted) {
        this.ttsBinding?.coordinator.refreshMediaMetadata();
      }
    });
    return this.ttsBinding.coordinator;
  }

  private ttsChapter(chapter: ReadingSessionChapter): ReaderTtsChapterRef {
    return { sourceId: chapter.sourceId, bookId: chapter.bookId, chapterIndex: chapter.chapterIndex,
      chapterTitle: chapter.chapterTitle, bodyVersion: chapter.bodyVersion, processingVersion: chapter.processingVersion };
  }

  private captureTtsOwner(): () => boolean {
    const lifecycle = this.ctx.renderState.published.lifecycleGeneration;
    const binding = this.ttsBinding;
    return (): boolean => binding !== undefined && binding === this.ttsBinding &&
      this.ctx.renderState.published.mounted && !this.ctx.renderState.published.exiting &&
      this.ctx.renderState.published.lifecycleGeneration === lifecycle && this.ctx.route.isReaderIdentityCurrent();
  }

  private requireTtsConfigurationHost(): ReaderTtsConfigurationHost {
    if (this.ttsConfigHostValue !== undefined) return this.ttsConfigHostValue;
    const binding = this.ttsBinding;
    if (binding === undefined) throw new Error('朗读服务正在初始化，请稍后重试');
    const current = this.captureTtsOwner();
    const host = new ReaderTtsConfigurationHost({
      http: binding.httpGateway,
      config: binding.gateway,
      credentials: ReaderTtsCredentialStore.instance,
      coordinator: {
        stop: (reason: 'user'): Promise<void> => binding.coordinator.stop(reason),
        probeAvailability: (admitted: () => boolean): Promise<boolean> => binding.coordinator.probeConfigurationAvailability(admitted),
      },
      isCurrent: current,
      fallbackConfig: () => ({ engine: this.ctx.renderState.session.ttsEngine,
        rate: readerTtsCoreRateForMultiplier(this.ctx.renderState.session.ttsState.rate),
        ratePercent: readerTtsRatePercentForMultiplier(this.ctx.renderState.session.ttsState.rate), pitch: 0, followSys: false }),
      publish: (snapshot: ReaderTtsConfigurationSnapshot): void => {
        if (current()) this.publishTtsConfiguration(snapshot);
      },
      log: (message: string): void => hilog.warn(0x5244, 'Reader', '%{private}s', message),
    });
    this.ttsConfigHostValue = host;
    return host;
  }

  private publishTtsConfiguration(snapshot: ReaderTtsConfigurationSnapshot): void {
    const session = this.ctx.renderState.session;
    const overlay = this.ctx.renderState.overlay;
    if (snapshot.config !== undefined) session.ttsEngine = snapshot.config.engine ?? 'system';
    session.ttsHttpEngines = snapshot.engines;
    overlay.ttsConfigurationLoading = !snapshot.metadata.hasValue &&
      (snapshot.metadata.fact === 'loading' || snapshot.metadata.fact === 'refreshing');
    overlay.ttsConfigurationLoadFailed = !snapshot.metadata.hasValue &&
      (snapshot.metadata.fact === 'failed' || snapshot.metadata.fact === 'refreshFailed');
    overlay.ttsConfigurationNotice = snapshot.notice ?? '';
    const pending = snapshot.durable.receipt.fact === 'pendingReconciliation' || snapshot.selection.receipt.fact === 'pendingReconciliation';
    if (pending !== overlay.ttsConfigurationRecovery.visible) {
      overlay.ttsConfigurationRecovery = { message: pending ? '朗读配置结果尚未确认，请核对当前配置。' : '',
        visible: pending, canRetry: pending, generation: overlay.ttsConfigurationRecovery.generation + 1 };
    }
  }

  private requireTtsPreferences(): ReaderTtsPreferenceHost {
    if (this.ttsPreferences !== undefined) return this.ttsPreferences;
    const session = this.ctx.renderState.session;
    const overlay = this.ctx.renderState.overlay;
    this.ttsPreferences = new ReaderTtsPreferenceHost(new ReaderTtsPreferencesGateway(this.ctx.shared.replaceRuntime), {
      captureOwner: (): (() => boolean) => this.captureTtsOwner(),
      voices: (): ReaderTtsVoiceOption[] => session.ttsVoiceOptions,
      publishVoices: (voices: ReaderTtsVoiceOption[]): void => { session.ttsVoiceOptions = voices; },
      admit: (input: ReaderTtsPreferenceAdmission, current: () => boolean): void => {
        if (!current()) return;
        const prefs = input.preferences;
        this.applyTtsPreferences({ followHighlight: prefs.followHighlight, pauseOnInterruption: prefs.pauseOnInterruption,
          backgroundPlayback: prefs.backgroundPlayback, keepScreenOn: prefs.keepScreenOn, failurePolicy: prefs.failurePolicy }, true);
        if (!this.ttsPreferences?.mixingChangePending()) {
          void this.ttsCoordinatorValue?.setAllowMixing(prefs.allowMixing).then((accepted: boolean): void => {
            if (current() && accepted) session.ttsAllowMixing = prefs.allowMixing;
          }).catch((error: Error): void => this.logTtsFailure('audio-session', error));
        }
        if (!this.ttsPreferences?.voiceChangePending()) {
          session.ttsLanguage = input.language;
          session.ttsPerson = input.person;
          this.ttsCoordinatorValue?.setVoiceForNextSpeech(input.language, input.person,
            (): boolean => current() && session.ttsLanguage === input.language && session.ttsPerson === input.person);
          if (input.repairedVoice) this.ttsPreferences?.accept({ voice: { language: input.language, person: input.person } });
        }
      },
      notice: (message: string, canRetry: boolean, busy: boolean = false): void => {
        overlay.ttsPreferencesRecovery = { message, canRetry, visible: message.length > 0,
          generation: overlay.ttsPreferencesRecovery.generation + 1 };
        overlay.ttsPreferencesRecoveryBusy = busy;
      },
      log: (stage: string, error: Error): void => this.logTtsFailure(stage, error),
    });
    return this.ttsPreferences;
  }

  private initializeTts(retry: boolean = false): Promise<boolean> {
    const coordinator = this.ensureTtsCoordinator();
    if (coordinator === undefined) return Promise.resolve(false);
    const current = this.captureTtsOwner();
    const configuration = this.requireTtsConfigurationHost();
    return this.ttsPreparation.initialize(retry, current, () => ({
      probe: coordinator,
      isCurrent: current,
      loadMetadata: (): Promise<void> => this.requireTtsPreferences().refreshMetadata(current,
        (): Promise<void> => configuration.refreshMetadata(),
        (): Promise<ReaderTtsVoiceOption[]> => this.ctx.shared.replaceRuntime.ttsHost.listSystemVoices(),
        (message: string): void => hilog.warn(0x5244, 'Reader', '%{private}s', message)),
      admitConfig: (config: ReaderTtsConfig | undefined): void => configuration.admitInitialConfig(config),
      reportFailure: (stage, error: Error): void => this.logTtsFailure(stage, error),
    }));
  }

  private async commitTtsProgress(progress: ReaderTtsProgressCommit, active: () => boolean): Promise<void> {
    const publishedChapter = this.ctx.renderState.published.currentChapter;
    const selection = this.ctx.route.chapterSelectionToken();
    const identity = progress.chapter;
    const chapter = publishedChapter?.chapterIndex === identity.chapterIndex
      ? publishedChapter
      : this.ctx.shared.chapterWindow.get(identity.chapterIndex);
    const isPublishedChapter = chapter !== undefined && publishedChapter === chapter;
    const current = (): boolean => {
      const tts = this.ctx.renderState.session.ttsState;
      return active() &&
        (progress.sessionGeneration === undefined || tts.sessionGeneration === progress.sessionGeneration) && (
        isPublishedChapter
          ? (this.ctx.route.chapterSelectionToken() === selection && this.ctx.renderState.published.currentChapter === chapter)
          : (tts.status !== 'stopping' && tts.status !== 'idle' && tts.chapterIndex === identity.chapterIndex)
      );
    };
    if (chapter === undefined || !current() || chapter.sourceId !== identity.sourceId || chapter.bookId !== identity.bookId ||
      chapter.chapterIndex !== identity.chapterIndex || chapter.bodyVersion !== identity.bodyVersion ||
      chapter.processingVersion !== identity.processingVersion) return;
    const scalarCount = readingChapterLayoutMap(chapter).scalarCount();
    const offset = Math.max(0, Math.min(scalarCount, progress.charEnd));
    const proof = this.ctx.shared.directoryJumpProof.forProgress(chapter, selection) ?? chapter.directoryTargetProof;
    const anchor = new CoreReadingAnchor(chapter.chapterIndex, offset, offset / Math.max(1, scalarCount),
      chapter.bodyVersion, chapter.processingVersion, proof);
    await this.effects.commitSpeechProgress(
      chapter,
      anchor,
      this.ctx.shared.pageGeometry.progressLayout(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics()),
      current,
      selection,
    );
  }

  invalidateSpeechFollow(detachManual: boolean = false): void {
    const scope = this.ttsFollowScope();
    const ttsState = this.ctx.renderState.session.ttsState;
    this.ctx.shared.ttsFollow.invalidate(scope, ttsState, detachManual);
    this.ctx.renderState.session.ttsFollowDetached = this.ctx.shared.ttsFollow.isDetached(scope, ttsState);
    this.ctx.shared.ttsFollow.positioning = undefined;
    this.ctx.renderState.published.activeTtsFollowLease = undefined;
    this.effects.cancelAutomaticPageStart('ttsFollow');
    this.effects.retireStalePlaybackChapter();
  }

  returnToTtsPosition(): void {
    const follow = this.ctx.shared.ttsFollow;
    const render = this.ctx.renderState;
    const target = follow.reattach(this.ttsFollowScope(), render.session.ttsState);
    render.session.ttsFollowDetached = false;
    if (target === undefined) return;
    const chapter = render.published.currentChapter;
    if (chapter === undefined || target.chapterIndex !== chapter.chapterIndex ||
      target.contentVersion !== chapter.contentVersion) {
      this.effects.advanceSpeechChapter(target.chapterIndex, target.scalar);
      return;
    }
    this.scheduleTtsFollow();
  }

  scheduleTtsFollow(): void {
    const current = this.captureTtsOwner();
    this.ctx.shared.ttsFollow.scheduleResume((callback: () => void): void => {
      this.ctx.route.uiContext().postFrameCallback(new ReaderUIFrameCallback(callback));
    }, (): (() => void) => (): void => { if (current()) this.resumeTtsFollow(); });
  }

  private syncTtsFollowState(state: ReaderTtsState): void {
    if (!this.ctx.renderState.session.ttsFollowHighlight) {
      this.ctx.renderState.session.ttsFollowDetached = false;
      return;
    }
    const scope = this.ttsFollowScope();
    this.ctx.shared.ttsFollow.offer(scope, state);
    this.ctx.renderState.session.ttsFollowDetached = this.ctx.shared.ttsFollow.isDetached(scope, state);
    this.scheduleTtsFollow();
  }

  private ttsFollowScope(): ReaderTtsFollowScope {
    return {
      sourceId: this.ctx.route.sourceId(),
      bookId: this.ctx.route.bookId(),
      lifecycleToken: this.ctx.renderState.published.lifecycleGeneration,
    };
  }

  private resumeTtsFollow(): void {
    const follow = this.ctx.shared.ttsFollow;
    const target = follow.pending();
    const render = this.ctx.renderState;
    const chapter = render.published.currentChapter;
    if (target === undefined || chapter === undefined || render.published.currentPage === undefined ||
      !this.isReaderPageInteractionEnabled() || !follow.owns(target, this.ttsFollowScope(), render.session.ttsState) ||
      !follow.canAttempt() || render.pageTurn.pageTurnSettlementActive || render.pageTurn.textSelectionActive ||
      target.chapterIndex !== chapter.chapterIndex || target.contentVersion !== chapter.contentVersion) return;
    render.published.activeTtsFollowLease = target;
    if (render.continuousActive()) {
      if (this.effects.followContinuousScalar(target.scalar)) follow.aligned(target);
    } else {
      this.effects.followPagedSpeech(chapter, target);
    }
  }

  onPageTurnCommitted(): void {
    this.ctx.shared.autoPage.pageCommitted();
    this.scheduleTtsFollow();
    this.observePrefetchActivity();
  }

  onPagePublished(finishRetainedPresentation: () => void): void {
    this.onSourceSwitchPagePresented(this.ctx.renderState.pageTurn.pageTurnRenderRevision, false);
    finishRetainedPresentation();
    this.ctx.shared.ttsFollow.positioning = undefined;
    this.scheduleTtsFollow();
  }

  toggleTts(): void {
    const status = this.ctx.renderState.session.ttsState.status;
    if (status === 'playing' || status === 'preparing') {
      this.pauseTts();
    } else if (status === 'paused' || status === 'interrupted') {
      this.resumeTts();
    } else if (status !== 'stopping' && status !== 'probing') {
      this.playTts(status === 'unavailable' || this.ttsPreparation.resolved());
    }
  }

  playTts(retryProbe: boolean = false): void {
    if (!this.isControlInputEnabled()) return;
    if (this.ctx.shared.autoPage.pendingStart()) {
      this.ctx.shared.autoPage.cancelStart();
    }
    const start = ++this.ttsStartGeneration;
    const lifecycle = this.ctx.renderState.published.lifecycleGeneration;
    void this.initializeTts(retryProbe).then(async (available: boolean): Promise<void> => {
      if (!available || start !== this.ttsStartGeneration ||
        lifecycle !== this.ctx.renderState.published.lifecycleGeneration || !this.isControlInputEnabled()) return;
      const resident = this.ctx.renderState.published.currentChapter;
      if (resident?.documentRange !== undefined) await this.effects.completeEntryWindow(resident);
      if (start !== this.ttsStartGeneration || lifecycle !== this.ctx.renderState.published.lifecycleGeneration) return;
      await this.startTts();
    }).catch((error: Error): void => {
      if (start === this.ttsStartGeneration) this.logTtsFailure('start', error);
    });
  }

  private async startTts(): Promise<void> {
    const coord = this.ensureTtsCoordinator();
    const chapter = this.ctx.renderState.published.currentChapter;
    if (coord === undefined || chapter === undefined || chapter.documentRange !== undefined) return;
    this.stopAutoPage();
    const startOffset = this.ctx.renderState.continuousActive()
      ? this.ctx.renderState.published.continuousVisibleScalar
      : (this.ctx.renderState.published.currentPage?.startScalar ?? 0);
    const input: ReaderTtsStartInput = {
      chapter: this.ttsChapter(chapter),
      content: chapter.content,
      contentVersion: chapter.contentVersion,
      scalarPosition: Math.max(0, startOffset),
      rate: this.ctx.renderState.session.ttsState.rate,
      pitch: 1,
      language: this.ctx.renderState.session.ttsLanguage,
      person: this.ctx.renderState.session.ttsPerson,
      pauseOnInterruption: this.ctx.renderState.session.ttsPauseOnInterruption,
      allowMixing: this.ctx.renderState.session.ttsAllowMixing,
      backgroundPlayback: this.ctx.renderState.session.ttsBackgroundPlayback,
      failurePolicy: this.ctx.renderState.session.ttsFailurePolicy,
      timerDurationMs: this.ttsTimerDurationMs(),
      bookTitle: this.ctx.route.bookTitle(),
      bookAuthor: this.ctx.route.bookAuthor(),
      coverUri: this.ctx.route.bookCoverUrl(),
    };
    const morphing = this.controlVisible() && this.launchMotion.beginSessionCapsuleMorph('tts');
    try {
      await coord.start(input, true);
    } catch (error) {
      if (morphing || this.ctx.renderState.overlay.sessionLaunch?.geometry.type === 'tts') this.launchMotion.cancel('failure');
      const wrapped = error instanceof Error ? error : new Error(errorMessageOf(error as Error));
      throw wrapped;
    }
    if (!morphing && this.controlVisible() &&
      readerControlContentLocation(this.ctx.renderState.chrome.controlSession).module === 'tts') {
      this.launchMotion.rememberStaticSessionCapsuleOrigin('tts', readerControlContentLocation(this.ctx.renderState.chrome.controlSession));
      this.hideControl();
    }
  }

  pauseTts(): void {
    void this.ttsCoordinatorValue?.pause().catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'TTS pause warning: %{private}s', errorMessageOf(error));
    });
  }

  resumeTts(): void {
    this.stopAutoPage();
    const morphing = this.controlVisible() && this.launchMotion.beginSessionCapsuleMorph('tts');
    void this.ttsCoordinatorValue?.resume().then((): void => {
      if (!morphing && this.controlVisible() &&
        readerControlContentLocation(this.ctx.renderState.chrome.controlSession).module === 'tts') {
        this.launchMotion.rememberStaticSessionCapsuleOrigin('tts', readerControlContentLocation(this.ctx.renderState.chrome.controlSession));
        this.hideControl();
      }
    }).catch((error: Error): void => {
      if (morphing || this.ctx.renderState.overlay.sessionLaunch?.geometry.type === 'tts') this.launchMotion.cancel('failure');
      hilog.warn(0x5244, 'Reader', 'TTS resume warning: %{private}s', errorMessageOf(error));
    });
  }

  private stopTtsSession(source: 'user' | 'screenOff' | 'contentChanged', onFailure: (error: Error) => void): void {
    this.ttsStartGeneration += 1;
    this.launchMotion.onSessionStopped('tts');
    void this.ttsCoordinatorValue?.stop(source).catch(onFailure);
  }

  stopTts(): void {
    this.invalidateSpeechFollow();
    this.stopTtsSession('user', (error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'TTS stop warning: %{private}s', errorMessageOf(error));
    });
  }

  stopTtsForScreenOff(): void {
    this.stopTtsSession('screenOff', (error: Error): void => this.logTtsFailure('screen-off', error));
  }

  previousTtsParagraph(): void {
    void this.ttsCoordinatorValue?.previous().catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'TTS previous warning: %{private}s', errorMessageOf(error));
    });
  }

  nextTtsParagraph(): void {
    void this.ttsCoordinatorValue?.next().catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'TTS next warning: %{private}s', errorMessageOf(error));
    });
  }

  seekTtsParagraph(index: number): void {
    void this.ttsCoordinatorValue?.seek(index).catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'TTS seek warning: %{private}s', errorMessageOf(error));
    });
  }

  setTtsRate(rate: number, onDeclined?: () => void): void {
    const coordinator = this.ensureTtsCoordinator();
    if (coordinator === undefined) { onDeclined?.(); return; }
    const owner = this.captureTtsOwner();
    const configCurrent = this.ttsPreparation.beginConfiguration();
    const config = this.requireTtsConfigurationHost();
    const normalized = Math.max(READER_TTS_RATE_MIN, Math.min(READER_TTS_RATE_MAX,
      Math.round(rate * READER_TTS_RATE_STEP_SCALE) / READER_TTS_RATE_STEP_SCALE));
    void admitReaderTtsRate((next: number): Promise<void> => coordinator.setRate(next), normalized,
      this.ctx.renderState.session.ttsState.rate, {
      isCurrent: (): boolean => owner() && configCurrent(),
      persistRate: (next: number): Promise<void> => config.persistRate(readerTtsCoreRateForMultiplier(next),
        readerTtsRatePercentForMultiplier(next)),
      presentPendingReconciliation: (): boolean => config.snapshot().selection.receipt.fact === 'pendingReconciliation',
      declineRate: (): void => { onDeclined?.(); },
      reportFailure: (error: Error): void => this.logTtsFailure('rate', error),
    });
  }

  setTtsTimer(mode: ReaderTtsTimerMode, minutes: number, seconds: number): void {
    const session = this.ctx.renderState.session;
    session.ttsTimerMinutes = mode === 'duration' && Number.isFinite(minutes)
      ? Math.max(0, Math.min(READER_TTS_TIMER_MAX_MINUTES, Math.trunc(minutes))) : 0;
    session.ttsTimerSeconds = mode === 'duration' && Number.isFinite(seconds)
      ? Math.max(0, Math.min(READER_TTS_TIMER_MAX_SECONDS, Math.trunc(seconds))) : 0;
    session.ttsTimerMode = mode === 'duration' && session.ttsTimerMinutes + session.ttsTimerSeconds === 0 ? 'off' : mode;
    this.ttsCoordinatorValue?.setTimer(this.ttsTimerDurationMs());
  }

  clearTtsChapterEndTimer(): void {
    if (this.ctx.renderState.session.ttsTimerMode !== 'chapterEnd') return;
    this.setTtsTimer('off', 0, 0);
  }

  private ttsTimerDurationMs(): number | undefined {
    const session = this.ctx.renderState.session;
    const seconds = session.ttsTimerMinutes * 60 + session.ttsTimerSeconds;
    return session.ttsTimerMode === 'duration' && seconds > 0 ? seconds * 1000 : undefined;
  }

  setTtsFollowHighlight(enabled: boolean): void {
    this.setTtsPreference({ followHighlight: enabled });
  }

  setTtsKeepScreenOn(enabled: boolean): void {
    this.setTtsPreference({ keepScreenOn: enabled });
  }

  setTtsAllowMixing(enabled: boolean): void {
    const coordinator = this.ensureTtsCoordinator();
    if (coordinator === undefined) return;
    this.requireTtsPreferences().changeMixing(enabled, (value: boolean): Promise<boolean> => coordinator.setAllowMixing(value),
      (value: boolean): void => { this.ctx.renderState.session.ttsAllowMixing = value; });
  }

  setTtsBackgroundPlayback(enabled: boolean): void {
    this.setTtsPreference({ backgroundPlayback: enabled });
  }

  setTtsFailurePolicy(policy: 'skip' | 'stop'): void {
    this.setTtsPreference({ failurePolicy: policy });
  }

  setTtsPauseOnInterruption(enabled: boolean): void {
    this.setTtsPreference({ pauseOnInterruption: enabled });
  }

  private setTtsPreference(patch: ReaderTtsPreferencesPatch): void {
    if (this.ensureTtsCoordinator() === undefined || !this.captureTtsOwner()()) return;
    this.applyTtsPreferences(patch);
    this.requireTtsPreferences().accept(patch);
  }

  private applyTtsPreferences(patch: ReaderTtsPreferencesPatch, loaded: boolean = false): void {
    const session = this.ctx.renderState.session;
    const coordinator = this.ttsCoordinatorValue;
    if (patch.followHighlight !== undefined && session.ttsFollowHighlight !== patch.followHighlight) {
      session.ttsFollowHighlight = patch.followHighlight;
      if (patch.followHighlight) this.syncTtsFollowState(session.ttsState);
      else this.invalidateSpeechFollow();
    }
    if (patch.keepScreenOn !== undefined && session.ttsKeepScreenOn !== patch.keepScreenOn) {
      session.ttsKeepScreenOn = patch.keepScreenOn;
      this.refreshTtsWindowPolicy();
    }
    if (patch.backgroundPlayback !== undefined && (loaded || session.ttsBackgroundPlayback !== patch.backgroundPlayback)) {
      session.ttsBackgroundPlayback = patch.backgroundPlayback;
      coordinator?.setBackgroundPlayback(patch.backgroundPlayback);
      if (!patch.backgroundPlayback && !this.ctx.route.appForeground() && coordinator !== undefined) {
        void coordinator.pauseForBackground().catch((error: Error): void => this.logTtsFailure('background pause', error));
      }
    }
    if (patch.failurePolicy !== undefined && (loaded || session.ttsFailurePolicy !== patch.failurePolicy)) {
      session.ttsFailurePolicy = patch.failurePolicy;
      coordinator?.setFailurePolicy(patch.failurePolicy);
    }
    if (patch.pauseOnInterruption !== undefined && (loaded || session.ttsPauseOnInterruption !== patch.pauseOnInterruption)) {
      session.ttsPauseOnInterruption = patch.pauseOnInterruption;
      coordinator?.setPauseOnInterruption(patch.pauseOnInterruption);
    }
  }

  refreshTtsConfig(): void {
    void this.initializeTts();
    const config = this.ttsConfigHostValue;
    const fact = config?.snapshot().metadata.fact;
    if (fact === 'failed' || fact === 'refreshFailed') {
      void config?.refreshMetadata().catch((error: Error): void => this.logTtsFailure('configuration metadata', error));
    }
  }

  retryTtsConfigurationRecovery(generation: number): void {
    const view = this.ctx.renderState.overlay.ttsConfigurationRecovery;
    if (!this.recoveryInputIsCurrent() || !view.visible || !view.canRetry || generation !== view.generation) return;
    void this.ttsConfigHostValue?.reconcilePending().catch((error: Error): void => this.logTtsFailure('configuration confirmation', error));
  }

  retryTtsPreferences(generation: number): void {
    const view = this.ctx.renderState.overlay.ttsPreferencesRecovery;
    if (!this.recoveryInputIsCurrent() || !view.visible || !view.canRetry || generation !== view.generation) return;
    this.ttsPreferences?.retryPending();
  }

  changeTtsEngine(engine: string): Promise<void> {
    return this.runTtsConfiguration((host: ReaderTtsConfigurationHost): Promise<void> => host.changeEngine(engine));
  }

  saveTtsConfig(draft: ReaderTtsConfigurationDraft): Promise<void> {
    return this.runTtsConfiguration((host: ReaderTtsConfigurationHost): Promise<void> => host.save(draft));
  }

  deleteTtsConfig(id: number): Promise<void> {
    return this.runTtsConfiguration((host: ReaderTtsConfigurationHost): Promise<void> => host.delete(id));
  }

  private async runTtsConfiguration(action: (host: ReaderTtsConfigurationHost) => Promise<void>): Promise<void> {
    if (!this.isControlInputEnabled() || this.ensureTtsCoordinator() === undefined) throw new Error('朗读设置暂不可用，请重试');
    const owner = this.captureTtsOwner();
    await this.ttsPreparation.configure(action, (run): Promise<void> => run(this.requireTtsConfigurationHost()), owner,
      (): void => this.logTtsFailure('configuration', new Error('朗读配置未完成，请重试')));
  }

  retryTtsConfigurationMetadataOnOpen(): void {
    this.refreshTtsConfig();
  }

  changeTtsVoice(language: string, person: number): void {
    const coordinator = this.ensureTtsCoordinator();
    if (coordinator === undefined) return;
    this.requireTtsPreferences().changeVoice(language, person, (voice: ReaderTtsVoiceOption): Promise<boolean> =>
      coordinator.setVoice(voice.language, voice.person), (voice: ReaderTtsVoiceOption): void => {
      this.ctx.renderState.session.ttsLanguage = voice.language;
      this.ctx.renderState.session.ttsPerson = voice.person;
    });
  }

  pauseTtsForBackground(): void {
    const coordinator = this.ttsCoordinatorValue;
    if (coordinator === undefined) return;
    const lifecycle = this.ctx.renderState.published.lifecycleGeneration;
    const pause = (): void => {
      if (!this.ctx.renderState.published.mounted || this.ctx.renderState.published.exiting ||
        lifecycle !== this.ctx.renderState.published.lifecycleGeneration ||
        this.ctx.route.appForeground() || this.ttsCoordinatorValue !== coordinator) return;
      void coordinator.pauseForBackground().catch((error: Error): void => this.logTtsFailure('background pause', error));
    };
    const host = this.ctx.shared.replaceRuntime.ttsHost;
    if (!this.ctx.renderState.session.ttsBackgroundPlayback) {
      pause();
    } else if (!host.isBackgroundPlaybackActive()) {
      void host.waitForBackgroundPlaybackAdmission().then((admitted: boolean): void => {
        if (!this.ctx.renderState.session.ttsBackgroundPlayback || !admitted) pause();
      }).catch((error: Error): void => {
        this.logTtsFailure('background admission', error);
        pause();
      });
    }
  }

  async auditionReaderTtsVoice(language: string, person: number): Promise<void> {
    const lifecycle = this.ctx.renderState.published.lifecycleGeneration;
    if (!this.ctx.renderState.published.mounted || this.ctx.renderState.published.exiting ||
      !this.controlVisible() || !this.isControlInputEnabled() || this.ctx.route.windowChromeOverlayActive()) {
      throw new Error('当前阅读界面无法试听，请返回朗读配置后重试。');
    }
    const coord = this.ensureTtsCoordinator();
    if (coord === undefined) throw new Error('朗读服务尚未就绪，请重试。');
    const observing = READER_LAYOUT_DEBUG_BUILD && AppStorage.get<boolean>('readerLayoutInvariantAutomation') === true;
    const observe = observing ?
      (receipt: ReaderTtsAuditionReceipt): void => {
        hilog.info(0x5244, 'Reader', 'READER_VM_TTS_AUDITION %{public}s', JSON.stringify(receipt));
      } : undefined;
    this.ctx.shared.autoPage.pause('manual');
    await coord.auditionVoice({
      engine: this.ctx.renderState.session.ttsEngine,
      language,
      person,
      rate: this.ctx.renderState.session.ttsState.rate,
      pitch: 1,
      observe,
    });
    const stillActive = this.ctx.renderState.published.mounted && !this.ctx.renderState.published.exiting &&
      lifecycle === this.ctx.renderState.published.lifecycleGeneration;
    if (!stillActive && this.ttsCoordinatorValue === coord) {
      await coord.stopAudition();
    }
  }

  private logTtsFailure(stage: string, error: Error): void {
    const message = errorMessageOf(error);
    hilog.warn(0x5244, 'Reader', 'TTS %{public}s failed: %{private}s', stage, message);
    this.ctx.renderState.session.ttsState = readerTtsStateWithError(
      this.ctx.renderState.session.ttsState,
      message || ('TTS ' + stage + ' failed'),
    );
  }

  stopReaderTtsAudition(): void {
    void this.ttsCoordinatorValue?.stopAudition().catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'TTS stop audition warning: %{private}s', errorMessageOf(error));
    });
  }

  captureExitSpeech(): ReadingExitSpeech | undefined {
    const coord = this.ttsCoordinatorValue;
    if (coord === undefined) return undefined;
    return {
      capture: () => coord.captureCompletedProgress(),
      stop: (): Promise<void> => coord.stop('lifecycle'),
    };
  }

  // ---- Recovery Overlay ----

  openRecovery(identity: string): void {
    const route = this.ctx.route;
    const overlay = this.ctx.renderState.overlay;
    if (identity !== `reader-recovery:${route.sourceId()}:${route.bookId()}`) return;
    const bookmarkRecovery = route.bookmarkRecovery();
    const eligible = overlay.readerRecoveryView.visible || overlay.readerSettingsRecovery.visible ||
      overlay.appearanceSaveRecovery.visible || overlay.ttsPreferencesRecovery.visible ||
      overlay.ttsConfigurationRecovery.visible || overlay.replaceRecovery.visible ||
      bookmarkRecovery.bookmarks.visible || bookmarkRecovery.offline.visible ||
      bookmarkRecovery.originalBookmarks !== undefined;
    if (!eligible) return;
    if (this.controlVisible()) this.dismissControlShell();
    this.recoverySelectionToken = this.ctx.route.chapterSelectionToken();
    this.recoveryOpenGeneration += 1;
    overlay.readerRecoveryRequested = true;
  }

  retireRecovery(): void {
    this.ctx.renderState.overlay.readerRecoveryRequested = false;
  }

  recoveryRequestCurrent(): boolean {
    return this.ctx.renderState.recoveryRequestCurrent();
  }

  recoveryOverlayTop(): number {
    return this.ctx.shared.pageGeometry.sessionLayout(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics()).contentTop;
  }

  recoveryOverlayMaxHeight(): number {
    const layout = this.ctx.shared.pageGeometry.sessionLayout(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
    return Math.max(120, layout.viewportHeight - layout.contentBottom - layout.contentTop);
  }

  retryReading(generation?: number): void {
    if (generation !== undefined) {
      const view = this.ctx.renderState.overlay.readerRecoveryView;
      if (!view.visible || !view.canRetry || generation !== view.generation) return;
    }
    this.retireRecovery();
    this.effects.retryEntry();
  }

  reconcileBookmarksRecovery(generation: number, presentation: string, continuing: boolean = false,
    selectionToken?: number): void {
    const recovery = this.ctx.route.bookmarkRecovery();
    const bookmarksCurrent = recovery.bookmarks.visible && recovery.bookmarks.generation === generation;
    const originalCurrent = recovery.originalBookmarks !== undefined && recovery.originalBookmarks.generation === generation;
    const presentedSelection = selectionToken ?? this.recoverySelectionToken;
    if (!this.recoveryInputIsCurrent() || recovery.presentationId !== presentation ||
      (!bookmarksCurrent && !originalCurrent) || presentedSelection !== this.ctx.route.chapterSelectionToken()) return;
    if (continuing) this.ctx.route.onContinueBookmarks(generation, presentation);
    else this.ctx.route.onReconcileBookmarks(generation, presentation);
  }

  reconcileOfflineRecovery(generation: number, presentation: string, continuing: boolean = false,
    selectionToken?: number): void {
    const recovery = this.ctx.route.bookmarkRecovery();
    const presentedSelection = selectionToken ?? this.recoverySelectionToken;
    if (!this.recoveryInputIsCurrent() || recovery.presentationId !== presentation ||
      !recovery.offline.visible || recovery.offline.generation !== generation ||
      presentedSelection !== this.ctx.route.chapterSelectionToken()) return;
    if (continuing) this.ctx.route.onContinueOffline(generation, presentation);
    else this.ctx.route.onReconcileOffline(generation, presentation);
  }

  // ---- Source Switch Completion Reveal ----

  shouldShowSourceSwitchPreparation(): boolean {
    const tx = this.ctx.route.sourceSwitchTransactionId();
    return (this.ctx.route.readerSwitchPresentationOwns?.() === true && tx !== undefined && tx.length > 0 &&
      this.ctx.renderState.session.phase === 'loading') ||
      this.ctx.route.sourceSwitchRollbackInFlight();
  }

  onSourceSwitchCompletionChanged(): void {
    const completion = this.ctx.route.sourceSwitchCompletion();
    if (completion === undefined) {
      this.sourceSwitchReveal.clearPending();
      return;
    }
    this.sourceSwitchReveal.bind(
      completion,
      this.ctx.route.chapterSelectionToken(),
      this.ctx.renderState.published.lifecycleGeneration,
    );
  }

  onSourceSwitchCompletionVisibleChanged(): void {
    if (!this.ctx.route.sourceSwitchCompletionVisible()) {
      this.retireSourceSwitch(true);
    }
  }

  onSourceSwitchPagePresented(revision: number, continuous: boolean = false): void {
    const completion = this.ctx.route.sourceSwitchCompletion();
    if (completion === undefined || !this.ctx.route.sourceSwitchCompletionVisible()) return;
    const key = this.sourceSwitchReveal.key(completion);
    if (this.sourceSwitchReveal.consumed(key)) return;
    const selection = this.ctx.route.chapterSelectionToken();
    const lifecycle = this.ctx.renderState.published.lifecycleGeneration;
    if (this.sourceSwitchReveal.pendingAt(selection, lifecycle)) {
      this.sourceSwitchReveal.present(revision, selection, continuous);
    }
    if (!this.sourceSwitchReveal.matches(
      completion,
      selection,
      lifecycle,
      revision,
      continuous,
    )) {
      return;
    }
    const revealEpoch = this.sourceSwitchReveal.consume(key);
    this.sourceSwitchReveal.clearPending();
    try {
      this.ctx.shared.transientFeedback.show((): UIContext => this.ctx.route.uiContext(), {
        title: '书源已切换',
        tone: 'success',
        message: `已切换至 ${completion.sourceName || completion.sourceId}`,
        key: `source-switch:${key}`,
        duration: READER_FEEDBACK_EXTENDED_MS,
      }, (): boolean =>
        this.ctx.renderState.published.mounted &&
        !this.ctx.renderState.published.exiting &&
        this.ctx.route.appForeground() &&
        lifecycle === this.ctx.renderState.published.lifecycleGeneration &&
        selection === this.ctx.route.chapterSelectionToken() &&
        this.sourceSwitchReveal.isEpoch(revealEpoch));
    } catch (error) {
      hilog.warn(0x5244, 'Reader', 'Source switch toast warning: %{private}s', errorMessageOf(error as Error));
    }
    this.ctx.renderState.overlay.sourceSwitchRevealOpacity = 1;
    this.ctx.route.uiContext().postFrameCallback(new ReaderUIFrameCallback((): void => {
      if (!this.ctx.renderState.published.mounted ||
        lifecycle !== this.ctx.renderState.published.lifecycleGeneration ||
        !this.sourceSwitchReveal.isEpoch(revealEpoch)) {
        return;
      }
      this.finishSourceSwitchWash();
    }));
  }

  finishSourceSwitchWash(): void {
    if (this.sourceSwitchFadeTimer >= 0) clearTimeout(this.sourceSwitchFadeTimer);
    this.sourceSwitchFadeTimer = -1;
    if (!this.ctx.renderState.published.mounted) return;
    const lifecycle = this.ctx.renderState.published.lifecycleGeneration;
    if (this.ctx.route.reduceMotion()) {
      this.ctx.renderState.overlay.sourceSwitchRevealOpacity = 0;
      this.retireSourceSwitch(true);
      return;
    }
    const param = readerMotionReducedFadeParam((): void => {
      if (this.ctx.renderState.published.mounted && lifecycle === this.ctx.renderState.published.lifecycleGeneration) {
        this.retireSourceSwitch(true);
      }
    });
    this.ctx.route.uiContext().animateTo(param, (): void => {
      this.ctx.renderState.overlay.sourceSwitchRevealOpacity = 0;
    });
    this.sourceSwitchFadeTimer = setTimeout((): void => {
      this.sourceSwitchFadeTimer = -1;
      if (this.ctx.renderState.published.mounted && lifecycle === this.ctx.renderState.published.lifecycleGeneration) {
        this.retireSourceSwitch(true);
      }
    }, (param.duration ?? SOURCE_SWITCH_RETRY_MS) + 32);
  }

  retireSourceSwitch(consume: boolean = true): void {
    if (this.sourceSwitchFadeTimer >= 0) {
      clearTimeout(this.sourceSwitchFadeTimer);
      this.sourceSwitchFadeTimer = -1;
    }
    if (consume) {
      this.sourceSwitchReveal.retire(this.ctx.route.sourceSwitchCompletion());
    }
    this.ctx.renderState.overlay.sourceSwitchRevealOpacity = 0;
  }

  // ---- Teardown ----

  dispose(): void {
    this.pendingChapterControlClose = undefined;
    this.observePrefetchActivity(false, false, true);
    this.prefetchHost.retireSession(this.prefetchSessionToken);
    this.ctx.shared.autoPage.reset();
    this.resetQuickSearch();
    this.invalidateSpeechFollow();
    this.clearTtsChapterEndTimer();
    this.ttsStartGeneration += 1;
    this.ttsPreparation.reset();
    this.ttsPreferences?.dispose();
    this.ttsPreferences = undefined;
    if (this.sourceSwitchFadeTimer >= 0) {
      clearTimeout(this.sourceSwitchFadeTimer);
      this.sourceSwitchFadeTimer = -1;
    }
    this.ttsConfigHostValue?.retire();
    this.ttsConfigHostValue = undefined;
    this.ttsPrivacyUnsubscribe?.();
    this.ttsPrivacyUnsubscribe = undefined;
    void this.ttsBinding?.coordinator.dispose().catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'TTS dispose warning: %{private}s', errorMessageOf(error));
    });
    this.ttsBinding = undefined;
    this.ctx.renderState.session.ttsState = createReaderTtsState(false);
  }
}
