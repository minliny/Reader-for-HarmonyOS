import { hilog } from '@kit.PerformanceAnalysisKit';
import { ReaderTtsPrivacyPreferences } from '../../../app/ReaderTtsPrivacyPreferences';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { errorMessageOf } from '../../../common/ErrorMessage';
import type { LocalReadingProgress } from '../../../common/reading/LocalReadingFlowTypes';
import type { ReaderTtsPreferencesPatch, ReaderTtsVoiceOption } from '../../../common/tts/ReaderTtsPreferencesState';
import {
  READER_CONTROL_DISMISS_MS,
  READER_CONTROL_EXPAND_MS,
  READER_CONTROL_MODULE_SWITCH_MS,
  READER_CONTROL_OPEN_MS,
  READER_REDUCED_FADE_MS,
  READER_SHEET_CLOSE_MS,
  READER_SHEET_OPEN_MS,
} from '../../../ui/foundation/ProductMotionTiming';
import {
  READER_FEEDBACK_EXTENDED_MS,
} from '../../../ui/feedback/ReaderTransientFeedback';
import { readerMotionNowMs } from '../../../ui/foundation/ReaderMotionClock';
import { readerMotionValueDurationMs } from '../../../ui/foundation/ReaderMotionDurationPolicy';
import { readerMotionReducedFadeParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { readerThemeDefinition, type ReaderThemeDefinition } from '../../../ui/foundation/ReaderThemeRegistry';
import { READER_LAYOUT_DEBUG_BUILD } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import { ReadingPrefetchHost, type ReadingPrefetchActivity } from '../application/ReadingPrefetchHost';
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
import { CoreReadingAnchor, createCoreReadingLayout } from '../application/ReadingMeasurementFacts';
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
import type { ReaderQuickSearchState } from '../presentation/ReaderContentSearchPublication';
import type { ReaderTtsFollowLease, ReaderTtsFollowScope } from '../presentation/ReaderReadingFollowTypes';
import { ReaderSourceSwitchReveal } from '../presentation/ReaderSourceSwitchReveal';
import { ReaderAutoPageCoordinator } from './ReaderAutoPageCoordinator';
import { readerTtsSessionBlocksAutoPageStart } from './ReaderSessionCapsuleModel';
import { readerRenderStageKind } from './ReaderPageGestureState';
import {
  backReaderControlHostSession,
  dismissReaderControlSession,
  openReaderControlSession,
  readerControlContentLocation,
  readerControlHostClosing,
  readerControlHostInputEnabled,
  readerControlHostPage,
  readerControlHostVisible,
  resumeReaderControlSessionTarget,
  setReaderControlHostPage,
  type ReaderControlHostTiming,
  type ReaderControlPage,
  type ReaderControlSessionState,
} from './ReaderControlState';
import {
  setReaderAutoPageSpeed,
  type ReaderAutoPageFullConfiguration,
  type ReaderAutoPageState,
} from './ReaderAutoPageState';
import { ReaderTtsPageFollow, planReaderTtsFollowPage, readerTtsFollowActive } from './ReaderTtsPageFollow';
import { ReaderUIFrameCallback } from './ReaderUIFrameCallback';
import type { ReadingSessionContext } from './ReadingSessionContext';

const SOURCE_SWITCH_RETRY_MS = 180;

export interface ReaderAutoPageHighlightRange {
  startScalar: number;
  endScalar: number;
}

/** Owns control presentation/search/replace flows, auto-page, TTS playback/config, recovery overlays and source-switch reveal. */
export class ReaderPlaybackAndControlController {
  private readonly ctx: ReadingSessionContext;
  readonly autoPageCoordinator: ReaderAutoPageCoordinator;
  readonly ttsFollow: ReaderTtsPageFollow = new ReaderTtsPageFollow();
  readonly sourceSwitchReveal: ReaderSourceSwitchReveal = new ReaderSourceSwitchReveal();
  readonly prefetchHost: ReadingPrefetchHost;

  private ttsBinding: ReaderTtsRuntimeBinding | undefined = undefined;
  private ttsConfigHostValue: ReaderTtsConfigurationHost | undefined = undefined;
  private readonly ttsPreparation: ReaderTtsPreparation = new ReaderTtsPreparation();
  private ttsPreferences: ReaderTtsPreferenceHost | undefined = undefined;
  private ttsPrivacyUnsubscribe: (() => void) | undefined = undefined;
  private ttsStartGeneration: number = 0;

  private activeTtsFollowLease: ReaderTtsFollowLease | undefined = undefined;
  private sourceSwitchFadeTimer: number = -1;
  private quickSearchScope: number = 0;
  private recoveryOpenGeneration: number = 0;

  private get ttsCoordinatorValue(): ReaderTtsSessionCoordinator | undefined {
    return this.ttsBinding?.coordinator;
  }

  private turnController() {
    return this.ctx.controllers.pageTurn;
  }

  private viewportController() {
    return this.ctx.controllers.viewportAndPrefs;
  }

  constructor(ctx: ReadingSessionContext) {
    this.ctx = ctx;
    this.prefetchHost = ReadingPrefetchHost.forRuntime(ctx.shared.replaceRuntime);
    this.autoPageCoordinator = new ReaderAutoPageCoordinator({
      now: (): number => readerMotionNowMs(),
      schedule: (callback: () => void, delayMs: number): number => setTimeout(callback, delayMs),
      cancel: (handle: number): void => clearTimeout(handle),
      active: (): boolean =>
        this.ctx.renderState.published.mounted &&
        !this.ctx.renderState.published.exiting && this.ctx.route.appForeground(),
      ready: (): boolean => this.ctx.renderState.published.ready,
      canResumeTurn: (): boolean => !this.ctx.renderState.pageTurn.pageTurnSettlementActive &&
        !this.ctx.controllers.pagination.isMeasurementBusy() &&
        this.turnController().canTurnPage() &&
        this.isReaderPageInteractionEnabled() && !this.ctx.renderState.chrome.readerWindowPolicyPending,
      turn: () => {
        const generation = this.autoPageCoordinator.snapshot(this.ctx.renderState.session.autoPageRevision).generation;
        return this.turnController().perform('next', 'autoTimer', generation);
      },
      changed: (): void => {
        const nextRevision = this.ctx.renderState.session.autoPageRevision + 1;
        const snap = this.autoPageCoordinator.snapshot(nextRevision);
        if (snap.status !== 'running') {
          this.turnController().cancelAutomaticPageStart('autoTimer');
        }
        if (snap.status === 'stopped') {
          this.ctx.controllers.auxiliarySession.clearStaticCapsuleOrigin('autoPage');
        }
        this.ctx.renderState.session.autoPageStatus = snap.status;
        this.ctx.renderState.session.autoPageRemainingSeconds = snap.remainingSeconds ?? 0;
        this.ctx.renderState.session.autoPageRevision = nextRevision;
        this.observePrefetchActivity();
      },
    });
  }

  // ---- Control Presentation, Search & Replace ----

  openControl(page?: ReaderControlPage): void {
    if (!this.isControlInputEnabled()) return;
    const launchPrep = this.ctx.controllers.auxiliarySession.prepareControlOpen(page);
    if (launchPrep.intercepted) return;
    if (this.controlVisible() && page === undefined) return;
    if (page === undefined && !this.isReaderPageInteractionEnabled()) return;
    if (!this.turnController().beginControlOpen()) return;
    const capsuleOrigin = launchPrep.capsuleOrigin;
    const timing = this.controlTiming();
    const current = this.ctx.renderState.chrome.controlSession;
    let next = readerControlHostVisible(current)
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
    this.prepareControlPage(readerControlHostPage(next));
    this.ctx.renderState.chrome.controlOpenRevision += 1;
    this.ctx.shared.controlDirectory.request(next);
    this.hideControlWindowChrome();
  }

  private hideControlWindowChrome(): void {
    this.viewportController().syncControlWindowChrome(false);
  }

  hideControl(): void {
    const current = this.ctx.renderState.chrome.controlSession;
    if (!readerControlHostVisible(current)) return;
    this.ctx.controllers.auxiliarySession.rememberCapsuleOriginOnHide(
      this.isSessionCapsuleVisible(),
      readerControlContentLocation(current),
    );
    const next = dismissReaderControlSession(current, this.controlTiming().dismissDurationMs);
    this.ctx.shared.controlDirectory.request(next);
    this.hideControlWindowChrome();
    this.turnController().advanceRenderRevision();
  }

  toggleControl(): void {
    if (this.controlVisible()) this.hideControl();
    else this.openControl();
  }

  commitSessionLaunchControlHidden(): void {
    this.ctx.shared.controlDirectory.request(dismissReaderControlSession(this.ctx.renderState.chrome.controlSession, 0));
    this.ctx.shared.controlDirectory.copyVisual(this.ctx.renderState.chrome.controlSession);
  }

  requestBack(): boolean {
    if (!this.isControlInputEnabled()) return false;
    const geometry = this.ctx.shared.controlGeometry;
    geometry.invalidateBackdrop();
    if (geometry.consumeKeyboardBack()) return true;
    if (geometry.consumeTemporaryBack()) return true;
    const back = backReaderControlHostSession(this.controlMotionSession(), this.controlTiming());
    if (back.consumed) {
      this.requestControlSession(back.state);
      return true;
    }
    if (this.controlVisible()) return true;
    if (this.recoveryRequestCurrent()) {
      this.retireRecovery();
      return true;
    }
    this.ctx.controllers.chapterSession.requestExit();
    return true;
  }

  switchSource(focusId?: string): void {
    this.ctx.route.onSwitchSource(focusId);
  }

  setControlPage(page: ReaderControlPage): void {
    if (this.ctx.renderState.overlay.sessionLaunch !== undefined) {
      this.ctx.controllers.auxiliarySession.cancel('sourceChanged');
    }
    const timing = this.controlTiming();
    const next = setReaderControlHostPage(this.ctx.shared.controlDirectory.visualSession(), page, timing);
    this.requestControlSession(next);
    this.prepareControlPage(page);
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

  controlPage(): ReaderControlPage {
    return readerControlHostPage(this.ctx.renderState.chrome.controlSession);
  }

  controlMotionVisible(): boolean {
    return readerControlHostVisible(this.controlMotionSession());
  }

  controlMotionPage(): ReaderControlPage {
    return readerControlHostPage(this.controlMotionSession());
  }

  controlTiming(): ReaderControlHostTiming {
    const reduced = this.ctx.route.reduceMotion();
    return {
      showDurationMs: readerMotionValueDurationMs(READER_CONTROL_OPEN_MS, reduced),
      dismissDurationMs: readerMotionValueDurationMs(READER_CONTROL_DISMISS_MS, reduced),
      morphDurationMs: readerMotionValueDurationMs(READER_CONTROL_EXPAND_MS, reduced),
      navigateDurationMs: readerMotionValueDurationMs(READER_CONTROL_MODULE_SWITCH_MS, reduced),
      layerDurationMs: readerMotionValueDurationMs(READER_REDUCED_FADE_MS, reduced),
      directSheetDurationMs: readerMotionValueDurationMs(READER_SHEET_OPEN_MS, reduced),
      directSheetCloseDurationMs: readerMotionValueDurationMs(READER_SHEET_CLOSE_MS, reduced),
    };
  }

  isControlInputEnabled(): boolean {
    return readerControlHostInputEnabled({
      mounted: this.ctx.renderState.session.mounted,
      exitRequested: this.ctx.renderState.session.exitRequested,
      appForeground: this.ctx.route.appForeground(),
      windowChromeActive: this.ctx.route.windowChromeActive(),
      interactionBlocked: this.ctx.route.interactionBlocked(),
      controlObscured: this.ctx.route.controlObscured(),
    }) && this.ctx.route.externalInputCurrent();
  }

  onControlInputActivity(): void {
    this.ctx.shared.controlGeometry.invalidateBackdrop();
  }

  readerInputIsCurrent(): boolean {
    return this.isControlInputEnabled() && !this.recoveryRequestCurrent();
  }

  recoveryInputIsCurrent(): boolean {
    return this.isControlInputEnabled() && !this.ctx.route.sourceSwitchPresentationVisible();
  }

  isReaderPageInteractionEnabled(): boolean {
    return this.readerInputIsCurrent() && !this.controlVisible();
  }

  interactionBlockedOrSelectionActive(): boolean {
    return !this.isReaderPageInteractionEnabled() || this.ctx.renderState.pageTurn.textSelectionActive;
  }

  onControlInputBoundaryChanged(): void {
    if (!this.isReaderPageInteractionEnabled()) {
      const turn = this.turnController();
      turn.retirePointer();
      turn.cancelAutomaticPageStart();
      this.retirePendingStarts();
    }
    this.viewportController().syncControlWindowChrome(true);
    this.observePrefetchActivity();
  }

  onControlObscuredChanged(): void {
    if (this.ctx.route.controlObscured()) {
      this.autoPageCoordinator.pause('touch');
    }
    this.onControlInputBoundaryChanged();
  }

  admitSessionControlClosing(closing: boolean): void {
    this.ctx.renderState.chrome.sessionControlClosing = closing;
  }

  openReplaceRecovery(_generation: number): void {
    this.openControl('quickReplace');
  }

  openQuickReplace(): void {
    this.setControlPage('quickReplace');
  }

  importControlReplace(): Promise<void> {
    return this.ctx.shared.replacePanel.importBundle(() => this.ctx.shared.replaceRuntime.selectRuleBundleJson());
  }

  exportControlReplace(): Promise<void> {
    return this.ctx.shared.replacePanel.exportBundle((json: string): Promise<string | undefined> =>
      this.ctx.shared.replaceRuntime.saveRuleBundleJson(json, 'reader-replace-rules.json'));
  }

  publishQuickSearchState(state: ReaderQuickSearchState): void {
    this.ctx.shared.quickSearchPublication.publish(state);
    this.ctx.renderState.chrome.quickSearchRevision += 1;
  }

  resetQuickSearch(): void {
    this.ctx.shared.quickSearchPublication.cancel();
    this.ctx.renderState.chrome.quickSearchQuery = '';
    this.ctx.renderState.chrome.quickSearchRevision += 1;
  }

  updateQuickSearchQuery(query: string): void {
    this.ctx.renderState.chrome.quickSearchQuery = query;
    this.ctx.renderState.chrome.quickSearchRevision += 1;
  }

  runQuickSearch(): void {
    const gateway = this.ctx.controllers.chapterSession.gatewayOrUndefined();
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

  canRefreshCurrentChapter(): boolean {
    return this.ctx.renderState.published.mounted && !this.ctx.renderState.pageTurn.pageTurnSettlementActive;
  }

  refreshCurrentChapter(): void {
    if (!this.canRefreshCurrentChapter()) return;
    this.ctx.controllers.chapterSession.refreshCurrentChapter();
  }

  dismissTemporaryLayer(): void {
    this.ctx.renderState.chrome.controlTemporaryLayerPresented = '';
    this.ctx.renderState.chrome.dismissControlTemporaryRevision += 1;
  }

  // ---- Auto-page, Prefetch & Capsule Visibility ----

  retirePendingStarts(): void {
    const startPending = this.ttsStartGeneration;
    const autoPending = this.autoPageCoordinator.pendingStart();
    if (autoPending) {
      this.autoPageCoordinator.cancelStart();
    }
    this.ttsStartGeneration += 1;
    const launch = this.ctx.renderState.overlay.sessionLaunch;
    if (launch?.ownership === 'stage' && launch.businessStatus === 'preparing' &&
      ((launch.geometry.type === 'autoPage' && autoPending) ||
        (launch.geometry.type === 'tts' && startPending !== this.ttsStartGeneration))) {
      this.ctx.controllers.auxiliarySession.cancel('leave');
    }
  }

  manualInteraction(): void {
    this.observePrefetchActivity(true, true);
    this.retirePendingStarts();
    this.retireRecovery();
    this.invalidateSpeechFollow();
    this.viewportController().rearmScreenAwake();
    this.autoPageCoordinator.pause('touch');
  }

  toggleAutoPage(): void {
    this.ctx.shared.auxiliaryFlows.toggleAutomaticPaging({
      inputAllowed: (): boolean => this.isControlInputEnabled(),
      retirePendingStarts: (): void => this.turnController().cancelAutomaticPageStart('autoTimer'),
      cancelSpeechStart: (): void => { this.ttsStartGeneration += 1; },
      status: () => this.autoPageCoordinator.snapshot(this.ctx.renderState.session.autoPageRevision).status,
      pause: (): void => this.autoPageCoordinator.pause('manual'),
      canStart: (): boolean => this.ctx.renderState.published.ready &&
        !this.ctx.renderState.pageTurn.pageTurnSettlementActive &&
        !this.autoPageCoordinator.pendingStart(),
      speech: () => this.ttsCoordinatorValue === undefined
        ? undefined
        : { pause: (): Promise<void> => this.ttsCoordinatorValue!.pause() },
      beginStart: (): number => this.autoPageCoordinator.beginStart(),
      speechPauseNeeded: (): boolean =>
        readerTtsSessionBlocksAutoPageStart(this.ctx.renderState.session.ttsState.status),
      speechPauseCurrent: (_speech, start: number): (() => boolean) => (): boolean =>
        this.ctx.renderState.published.mounted && this.autoPageCoordinator.isStartCurrent(start),
      pauseFailed: (error: Error, isCurrent: () => boolean): void => {
        if (isCurrent()) hilog.warn(0x5244, 'Reader', 'Auto-page TTS pause failed: %{public}s', errorMessageOf(error));
      },
      admitStart: (start: number): boolean => this.autoPageCoordinator.admitStart(start),
      start: (resuming: boolean): void => {
        const aux = this.ctx.controllers.auxiliarySession;
        const morphing = this.controlVisible() && aux.beginSessionCapsuleMorph('autoPage');
        if (resuming) this.autoPageCoordinator.resume();
        else this.autoPageCoordinator.start();
        if (morphing) {
          aux.acknowledgeAutoPageLaunch('playing');
        } else if (this.controlVisible()) {
          aux.rememberStaticSessionCapsuleOrigin('autoPage',
            readerControlContentLocation(this.ctx.renderState.chrome.controlSession));
          this.hideControl();
        }
        this.autoPageCoordinator.armPageTimer(true);
        this.autoPageCoordinator.armSessionTimer(!resuming);
      },
    });
  }

  stopAutoPage(): void {
    this.ctx.controllers.auxiliarySession.onSessionStopped('autoPage');
    this.autoPageCoordinator.stop('manual');
  }

  isAutoPageGenerationCurrent(generation: number): boolean {
    const snap = this.autoPageCoordinator.snapshot(this.ctx.renderState.session.autoPageRevision);
    return generation === snap.generation && snap.status === 'running';
  }

  rearmAutomaticAfterRollback(): void {
    const autoState = this.autoPageCoordinator.snapshot(this.ctx.renderState.session.autoPageRevision);
    if (autoState.status === 'running' && !autoState.awaitingPageCommit) {
      this.autoPageCoordinator.armPageTimer(true);
    }
  }

  automaticState(): ReaderAutoPageState {
    return this.autoPageCoordinator.snapshot(this.ctx.renderState.session.autoPageRevision);
  }

  automaticConfiguration(): ReaderAutoPageFullConfiguration {
    return this.autoPageCoordinator.configurationAt(this.ctx.renderState.session.autoPageRevision);
  }

  autoPageHighlightFragment(): ReaderAutoPageHighlightRange | undefined {
    if (!this.automaticConfiguration().followHighlight) return undefined;
    const auto = this.automaticState();
    if (auto.status !== 'running') return undefined;
    const continuous = readerRenderStageKind(
      this.ctx.renderState.chrome.readerSettingsSnapshot.navigationMode,
      this.ctx.renderState.published.continuousRenderContent,
    ) === 'continuous';
    let visible: ReadingSurfacePageFragment[];
    if (continuous) {
      const projection = this.ctx.controllers.pageChromeAndContinuous.continuousProjection;
      visible = projection.fragments.slice(projection.visibleStart, projection.visibleEnd + 1);
    } else {
      visible = this.ctx.renderState.pageTurn.visibleFragments;
    }
    const highlighted = this.autoPageCoordinator.highlightVisibleFragment(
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
    if (!this.autoPageCoordinator.setSpeed(nextSpeed) && onDeclined !== undefined) {
      onDeclined();
    }
  }

  resumeAutomatic(): void {
    this.autoPageCoordinator.resumePendingTurn();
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

  isSessionCapsuleVisible(): boolean {
    const autoStatus = this.autoPageCoordinator.snapshot(this.ctx.renderState.session.autoPageRevision).status;
    const autoVisible = autoStatus === 'running' || autoStatus === 'paused';
    const ttsStatus = this.ctx.renderState.session.ttsState.status;
    return autoVisible || ttsStatus === 'playing' || ttsStatus === 'paused' ||
      ttsStatus === 'preparing' || ttsStatus === 'resuming';
  }

  // ---- TTS Playback & Follow ----

  private ensureTtsCoordinator(): ReaderTtsSessionCoordinator | undefined {
    if (this.ttsBinding !== undefined) return this.ttsBinding.coordinator;
    const chapterCtrl = this.ctx.controllers.chapterSession;
    const gateway = chapterCtrl.gatewayOrUndefined();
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
        this.ctx.controllers.auxiliarySession.syncTtsLaunchState(state.status);
        this.ctx.controllers.viewportAndPrefs.refreshTtsWindowPolicy();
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
                const continuous = (readerRenderStageKind(this.ctx.renderState.chrome.readerSettingsSnapshot.navigationMode, this.ctx.renderState.published.continuousRenderContent) === 'continuous') &&
                  this.ctx.renderState.session.ttsFollowHighlight && range !== undefined;
                chapterCtrl.openChapterByIndex(idx, continuous ? range?.charStart ?? 0 : 0, 'tts');
                return continuous;
              },
            };
          },
          hydrateCatalogIfNeeded: (): Promise<void> | undefined => chapterCtrl.hydrateCatalogIfPending(),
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
        waitForLaunchMotion: (): Promise<void> => this.ctx.controllers.auxiliarySession.waitForLaunchMotion(),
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
        (): Promise<ReaderTtsVoiceOption[]> => this.ctx.shared.replaceRuntime.getTtsHost().listSystemVoices(),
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
    const viewport = this.ctx.controllers.viewportAndPrefs;
    const layout = viewport.layoutSnapshot();
    const appearance = viewport.appearanceSnapshot();
    await this.ctx.controllers.chapterSession.commitTtsProgress(
      chapter,
      anchor,
      createCoreReadingLayout(layout.viewportWidth, layout.viewportHeight, appearance.fontSize, appearance.lineHeightMultiplier),
      current,
      selection,
    );
  }

  ttsFollowLease(): ReaderTtsFollowLease | undefined {
    return this.activeTtsFollowLease;
  }

  ttsFollowActive(): boolean {
    return readerTtsFollowActive(this.ctx.renderState.session.ttsState);
  }

  isTtsFollowCurrent(lease: ReaderTtsFollowLease): boolean {
    return this.activeTtsFollowLease === lease && this.ttsFollowActive();
  }

  invalidateSpeechFollow(): void {
    this.ttsFollow.invalidate(this.ttsFollowScope(), this.ctx.renderState.session.ttsState);
    this.ttsFollow.positioning = undefined;
    this.activeTtsFollowLease = undefined;
    this.ctx.controllers.pageTurn.cancelAutomaticPageStart('ttsFollow');
  }

  scheduleTtsFollow(): void {
    const current = this.captureTtsOwner();
    this.ttsFollow.scheduleResume((callback: () => void): void => {
      this.ctx.route.uiContext().postFrameCallback(new ReaderUIFrameCallback(callback));
    }, (): (() => void) => (): void => { if (current()) this.resumeTtsFollow(); });
  }

  private syncTtsFollowState(state: ReaderTtsState): void {
    if (!this.ctx.renderState.session.ttsFollowHighlight) return;
    this.ttsFollow.offer(this.ttsFollowScope(), state);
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
    const target = this.ttsFollow.pending();
    const turn = this.ctx.controllers.pageTurn;
    const pagination = this.ctx.controllers.pagination;
    const chrome = this.ctx.controllers.pageChromeAndContinuous;
    const chapter = pagination.currentChapterMaybe();
    const visible = pagination.currentReadingPageMaybe();
    const state = this.ctx.renderState.session.ttsState;
    if (target === undefined || chapter === undefined || visible === undefined || !this.isReaderPageInteractionEnabled() ||
      !this.ttsFollow.owns(target, this.ttsFollowScope(), state) || !this.ttsFollow.canAttempt() ||
      this.ctx.renderState.pageTurn.pageTurnSettlementActive || this.ctx.renderState.pageTurn.textSelectionActive ||
      target.chapterIndex !== chapter.chapterIndex || target.contentVersion !== chapter.contentVersion) return;
    this.activeTtsFollowLease = target;
    if (chrome.continuousActive()) {
      if (chrome.followContinuousScalar(target.scalar)) this.ttsFollow.aligned(target);
      return;
    }
    const key = pagination.existingChapterKey(chapter.chapterIndex);
    if (key === undefined) return;
    const index = pagination.physicalPagination.index;
    const current = index.findContainingPage(key, visible.startScalar);
    const destination = index.findContainingPage(key, target.scalar);
    const plan = planReaderTtsFollowPage(target, visible.startScalar, current, destination, (direction) => {
      const prepared = turn.prepared(direction);
      return prepared === undefined ? undefined : { chapterIndex: prepared.context.chapter.chapterIndex,
        startScalar: prepared.page.startScalar, endScalar: prepared.page.endScalar };
    });
    switch (plan.action) {
      case 'aligned': this.ttsFollow.aligned(target); break;
      case 'prepare': turn.enqueuePreparation(plan.direction); break;
      case 'turn': turn.perform(plan.direction, 'ttsFollow', 0, target); break;
      case 'position':
        if (this.ttsFollow.positioning === target || pagination.isMeasurementBusy()) return;
        this.ttsFollow.positioning = target;
        pagination.measureAndPublishFirstPage(chapter, target.scalar, 0, this.ctx.route.chapterSelectionToken(),
          this.ctx.renderState.published.lifecycleGeneration);
        break;
      case 'wait': break;
    }
  }

  syncAfterPageTurn(chapterIndex: number, startScalar: number): void {
    this.ctx.controllers.auxiliarySession.thawPageTurnCapsule();
    this.autoPageCoordinator.pageCommitted();
    this.scheduleTtsFollow();
    this.observePrefetchActivity();
    void chapterIndex;
    void startScalar;
  }

  syncAfterPagePublished(chapterIndex: number, _startScalar: number, _selectionToken: number): void {
    this.onSourceSwitchPagePresented(this.ctx.renderState.pageTurn.pageTurnRenderRevision, false);
    this.ctx.controllers.pageChromeAndContinuous.finishRetainedChapterPresentation(
      this.ctx.renderState.published.lifecycleGeneration,
      this.ctx.route.chapterSelectionToken(),
    );
    this.ttsFollow.positioning = undefined;
    this.scheduleTtsFollow();
    void chapterIndex;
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
    if (this.autoPageCoordinator.pendingStart()) {
      this.autoPageCoordinator.cancelStart();
    }
    const start = ++this.ttsStartGeneration;
    const lifecycle = this.ctx.renderState.published.lifecycleGeneration;
    void this.initializeTts(retryProbe).then(async (available: boolean): Promise<void> => {
      if (!available || start !== this.ttsStartGeneration ||
        lifecycle !== this.ctx.renderState.published.lifecycleGeneration || !this.isControlInputEnabled()) return;
      const resident = this.ctx.renderState.published.currentChapter;
      if (resident?.documentRange !== undefined) await this.ctx.controllers.chapterSession.completeEntryWindow(resident);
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
    const startOffset = (readerRenderStageKind(this.ctx.renderState.chrome.readerSettingsSnapshot.navigationMode, this.ctx.renderState.published.continuousRenderContent) === 'continuous')
      ? this.ctx.controllers.pageChromeAndContinuous.continuousVisibleScalar()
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
    const aux = this.ctx.controllers.auxiliarySession;
    const morphing = this.controlVisible() && aux.beginSessionCapsuleMorph('tts');
    try {
      await coord.start(input, true);
    } catch (error) {
      if (morphing || this.ctx.renderState.overlay.sessionLaunch?.geometry.type === 'tts') aux.cancel('failure');
      const wrapped = error instanceof Error ? error : new Error(errorMessageOf(error as Error));
      throw wrapped;
    }
    if (!morphing && this.controlVisible() &&
      readerControlContentLocation(this.ctx.renderState.chrome.controlSession).module === 'tts') {
      aux.rememberStaticSessionCapsuleOrigin('tts', readerControlContentLocation(this.ctx.renderState.chrome.controlSession));
      this.hideControl();
    }
  }

  pauseTts(): void {
    void this.ttsCoordinatorValue?.pause().catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'TTS pause warning: %{public}s', errorMessageOf(error));
    });
  }

  resumeTts(): void {
    this.stopAutoPage();
    const aux = this.ctx.controllers.auxiliarySession;
    const morphing = this.controlVisible() && aux.beginSessionCapsuleMorph('tts');
    void this.ttsCoordinatorValue?.resume().then((): void => {
      if (!morphing && this.controlVisible() &&
        readerControlContentLocation(this.ctx.renderState.chrome.controlSession).module === 'tts') {
        aux.rememberStaticSessionCapsuleOrigin('tts', readerControlContentLocation(this.ctx.renderState.chrome.controlSession));
        this.hideControl();
      }
    }).catch((error: Error): void => {
      if (morphing || this.ctx.renderState.overlay.sessionLaunch?.geometry.type === 'tts') aux.cancel('failure');
      hilog.warn(0x5244, 'Reader', 'TTS resume warning: %{public}s', errorMessageOf(error));
    });
  }

  private stopTtsSession(source: 'user' | 'screenOff', onFailure: (error: Error) => void): void {
    this.ttsStartGeneration += 1;
    this.ctx.controllers.auxiliarySession.onSessionStopped('tts');
    void this.ttsCoordinatorValue?.stop(source).catch(onFailure);
  }

  stopTts(): void {
    this.invalidateSpeechFollow();
    this.stopTtsSession('user', (error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'TTS stop warning: %{public}s', errorMessageOf(error));
    });
  }

  stopTtsForScreenOff(): void {
    this.stopTtsSession('screenOff', (error: Error): void => this.logTtsFailure('screen-off', error));
  }

  previousTtsParagraph(): void {
    void this.ttsCoordinatorValue?.previous().catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'TTS previous warning: %{public}s', errorMessageOf(error));
    });
  }

  nextTtsParagraph(): void {
    void this.ttsCoordinatorValue?.next().catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'TTS next warning: %{public}s', errorMessageOf(error));
    });
  }

  seekTtsParagraph(index: number): void {
    void this.ttsCoordinatorValue?.seek(index).catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'TTS seek warning: %{public}s', errorMessageOf(error));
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
      this.ctx.controllers.viewportAndPrefs.refreshTtsWindowPolicy();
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

  retryTtsConfigurationRecovery(): void {
    if (!this.recoveryInputIsCurrent()) return;
    void this.ttsConfigHostValue?.reconcilePending().catch((error: Error): void => this.logTtsFailure('configuration confirmation', error));
  }

  retryTtsPreferences(): void {
    if (this.recoveryInputIsCurrent()) this.ttsPreferences?.retryPending();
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
    const host = this.ctx.shared.replaceRuntime.getTtsHost();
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
    this.autoPageCoordinator.pause('manual');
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
    hilog.warn(0x5244, 'Reader', 'TTS %{public}s failed: %{public}s', stage, message);
    this.ctx.renderState.session.ttsState = readerTtsStateWithError(
      this.ctx.renderState.session.ttsState,
      message || ('TTS ' + stage + ' failed'),
    );
  }

  stopReaderTtsAudition(): void {
    void this.ttsCoordinatorValue?.stopAudition().catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'TTS stop audition warning: %{public}s', errorMessageOf(error));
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

  openRecovery(_identity: string): void {
    this.recoveryOpenGeneration += 1;
    this.ctx.renderState.overlay.readerRecoveryRequested = true;
  }

  hasRecoveryContent(): boolean {
    return this.ctx.renderState.overlay.readerRecoveryView.visible ||
      this.ctx.renderState.overlay.readerSettingsRecovery.visible ||
      this.ctx.renderState.overlay.appearanceSaveRecovery.visible ||
      this.ctx.renderState.overlay.ttsPreferencesRecovery.visible ||
      this.ctx.renderState.overlay.ttsConfigurationRecovery.visible ||
      this.ctx.renderState.overlay.replaceRecovery.visible ||
      this.ctx.route.bookmarkRecovery().bookmarks.visible ||
      this.ctx.route.bookmarkRecovery().offline.visible;
  }

  recoveryOverlayId(): string {
    return `reader-recovery:${this.ctx.route.sourceId()}:${this.ctx.route.bookId()}`;
  }

  retireRecovery(): void {
    this.ctx.renderState.overlay.readerRecoveryRequested = false;
    this.ctx.renderState.overlay.readerRecoveryView = {
      message: '',
      visible: false,
      canRetry: false,
      generation: this.ctx.renderState.overlay.readerRecoveryView.generation + 1,
    };
  }

  requestCurrent(): boolean {
    return this.ctx.renderState.overlay.readerRecoveryRequested;
  }

  recoveryRequestCurrent(): boolean {
    return this.ctx.renderState.overlay.readerRecoveryRequested ||
      this.ctx.renderState.overlay.readerRecoveryView.visible;
  }

  recoveryOverlayTop(): number {
    return this.ctx.shared.pageGeometry.sessionLayout(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics()).contentTop;
  }

  recoveryOverlayMaxHeight(): number {
    const layout = this.ctx.shared.pageGeometry.sessionLayout(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
    return Math.max(120, layout.contentBottom - layout.contentTop);
  }

  retryReading(): void {
    this.retireRecovery();
    this.ctx.controllers.chapterSession.retryLoad();
  }

  reconcileBookmarksRecovery(generation: number, presentation: string, continuing: boolean = false): void {
    const recovery = this.ctx.route.bookmarkRecovery();
    if (!this.recoveryInputIsCurrent() || recovery.presentationId !== presentation || recovery.bookmarks.generation !== generation) return;
    if (continuing) this.ctx.route.onContinueBookmarks(generation, presentation);
    else this.ctx.route.onReconcileBookmarks(generation, presentation);
  }

  reconcileOfflineRecovery(generation: number, presentation: string, continuing: boolean = false): void {
    const recovery = this.ctx.route.bookmarkRecovery();
    if (!this.recoveryInputIsCurrent() || recovery.presentationId !== presentation || recovery.offline.generation !== generation) return;
    if (continuing) this.ctx.route.onContinueOffline(generation, presentation);
    else this.ctx.route.onReconcileOffline(generation, presentation);
  }

  // ---- Source Switch Completion Reveal ----

  shouldShowSourceSwitchPreparation(): boolean {
    const tx = this.ctx.route.sourceSwitchTransactionId();
    return (tx !== undefined && tx.length > 0 && this.ctx.renderState.session.phase === 'loading') ||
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
      hilog.warn(0x5244, 'Reader', 'Source switch toast warning: %{public}s', errorMessageOf(error as Error));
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

  sourceSwitchTheme(): ReaderThemeDefinition {
    return readerThemeDefinition(this.ctx.renderState.chrome.appearanceSnapshot.activeTheme);
  }

  // ---- Teardown ----

  dispose(): void {
    this.observePrefetchActivity(false, false, true);
    this.prefetchHost.retire();
    this.autoPageCoordinator.reset();
    this.resetQuickSearch();
    this.invalidateSpeechFollow();
    this.ttsStartGeneration += 1;
    this.ttsPreparation.reset();
    this.ttsPreferences?.retireChoiceObservations();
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
      hilog.warn(0x5244, 'Reader', 'TTS dispose warning: %{public}s', errorMessageOf(error));
    });
    this.ttsBinding = undefined;
    this.ctx.renderState.session.ttsState = createReaderTtsState(false);
  }
}
