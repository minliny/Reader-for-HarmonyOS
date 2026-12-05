import { hilog } from '@kit.PerformanceAnalysisKit';
import { errorMessageOf } from '../../../common/ErrorMessage';
import {
  READER_CONTROL_DISMISS_MS,
  READER_CONTROL_EXPAND_MS,
  READER_CONTROL_MODULE_SWITCH_MS,
  READER_CONTROL_OPEN_MS,
  READER_REDUCED_FADE_MS,
  READER_SHEET_CLOSE_MS,
  READER_SHEET_OPEN_MS,
} from '../../../ui/foundation/ProductMotionTiming';
import { readerMotionValueDurationMs } from '../../../ui/foundation/ReaderMotionDurationPolicy';
import { readerMotionReducedFadeParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { readerThemeDefinition, type ReaderThemeDefinition } from '../../../ui/foundation/ReaderThemeRegistry';
import { ReadingPrefetchHost, type ReadingPrefetchActivity } from '../application/ReadingPrefetchHost';
import type { ReadingContentSearchResult } from '../application/ReadingSessionContracts';
import {
  ReaderTtsConfigurationHost,
  type ReaderTtsConfigurationDraft,
} from '../application/ReaderTtsConfigurationHost';
import type { ReaderTtsChapterRef } from '../application/ReaderTtsGateway';
import {
  ReaderTtsRuntimeBinding,
  ReaderTtsSessionCoordinator,
  loadNextReaderTtsChapter,
  type ReaderTtsChapterAdvanceInput,
  type ReaderTtsProgressCommit,
  type ReaderTtsStartInput,
} from '../application/ReaderTtsSessionCoordinator';
import {
  type ReaderTtsState,
  type ReaderTtsTimerMode,
} from '../application/ReaderTtsState';
import type { ReadingExitSpeech } from '../application/ReadingProgressCoordinator';
import type { ReadingSessionChapter } from '../application/ReadingChapterWindow';
import type { ReaderQuickSearchState } from '../presentation/ReaderContentSearchPublication';
import type { ReaderTtsFollowLease, ReaderTtsFollowScope } from '../presentation/ReaderReadingFollowTypes';
import { ReaderSourceSwitchReveal } from '../presentation/ReaderSourceSwitchReveal';
import { ReaderAutoPageCoordinator } from './ReaderAutoPageCoordinator';
import {
  dismissReaderControlSession,
  openReaderControlSession,
  readerControlHostClosing,
  readerControlHostInputEnabled,
  readerControlHostPage,
  readerControlHostVisible,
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
import { ReaderTtsPageFollow, readerTtsFollowActive } from './ReaderTtsPageFollow';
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
  readonly prefetchHost: ReadingPrefetchHost = new ReadingPrefetchHost();

  private ttsBinding: ReaderTtsRuntimeBinding | undefined = undefined;
  private ttsConfigHostValue: ReaderTtsConfigurationHost | undefined = undefined;

  private autoPageGeneration: number = 0;
  private ttsFollowGeneration: number = 0;
  private activeTtsFollowLease: ReaderTtsFollowLease | undefined = undefined;
  private sourceSwitchFadeTimer: number = -1;
  private quickSearchScope: number = 0;
  private recoveryOpenGeneration: number = 0;

  private get ttsCoordinatorValue(): ReaderTtsSessionCoordinator | undefined {
    return this.ttsBinding?.coordinator;
  }

  constructor(ctx: ReadingSessionContext) {
    this.ctx = ctx;
    this.autoPageCoordinator = new ReaderAutoPageCoordinator({
      now: (): number => Date.now(),
      schedule: (callback: () => void, delayMs: number): number => setTimeout(callback, delayMs),
      cancel: (handle: number): void => clearTimeout(handle),
      active: (): boolean =>
        this.ctx.controllers.chapterSession.mounted() &&
        !this.ctx.controllers.chapterSession.exiting(),
      ready: (): boolean => this.ctx.controllers.chapterSession.ready(),
      canResumeTurn: (): boolean => this.isReaderPageInteractionEnabled(),
      turn: () => {
        this.autoPageGeneration += 1;
        return this.ctx.controllers.pageTurn.perform('next', 'autoTimer', this.autoPageGeneration);
      },
      changed: (): void => {
        this.ctx.renderState.session.autoPageRevision += 1;
      },
    });
  }

  // ---- Control Presentation, Search & Replace ----

  openControl(page?: ReaderControlPage, focusId?: string): void {
    if (!this.readerInputIsCurrent()) return;
    if (this.controlVisible() && page === undefined) return;
    this.autoPageCoordinator.pause('manual');
    const timing = this.controlTiming();
    const current = this.ctx.renderState.chrome.controlSession;
    let next = readerControlHostVisible(current)
      ? current
      : openReaderControlSession(current, timing.showDurationMs);
    if (page !== undefined && page !== 'home') {
      next = setReaderControlHostPage(next, page, timing);
    }
    this.prepareControlPage(readerControlHostPage(next));
    this.ctx.renderState.chrome.controlOpenRevision += 1;
    this.ctx.shared.controlDirectory.request(next);
    this.ctx.controllers.viewportAndPrefs.requestReaderWindowChrome();
    void this.ctx.controllers.viewportAndPrefs.applyReaderWindowPolicy();
    if (focusId !== undefined) {
      // Focus routing stays owned by the directory host once visible.
    }
  }

  hideControl(): void {
    const current = this.ctx.renderState.chrome.controlSession;
    if (!readerControlHostVisible(current)) return;
    const next = dismissReaderControlSession(current, this.controlTiming().dismissDurationMs);
    this.ctx.shared.controlDirectory.request(next);
    this.ctx.controllers.viewportAndPrefs.requestReaderWindowChrome();
    void this.ctx.controllers.viewportAndPrefs.applyReaderWindowPolicy();
    this.ctx.controllers.pageTurn.advanceRenderRevision();
  }

  toggleControl(): void {
    if (this.controlVisible()) this.hideControl();
    else this.openControl();
  }

  commitSessionLaunchControlHidden(): void {
    this.ctx.shared.controlDirectory.request(dismissReaderControlSession(this.ctx.renderState.chrome.controlSession, 0));
    this.ctx.shared.controlDirectory.copyVisual(this.ctx.renderState.chrome.controlSession);
  }

  switchSource(focusId?: string): void {
    this.ctx.route.onSwitchSource(focusId);
  }

  setControlPage(page: ReaderControlPage): void {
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
    const reduced = this.ctx.controllers.viewportAndPrefs.reduceMotion();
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
      mounted: this.ctx.controllers.chapterSession.mounted(),
      exitRequested: this.ctx.controllers.chapterSession.exiting(),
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
    return this.ctx.controllers.chapterSession.mounted() &&
      !this.ctx.controllers.chapterSession.exiting() &&
      !this.ctx.route.interactionBlocked() &&
      !this.ctx.route.controlObscured() &&
      this.ctx.route.externalInputCurrent() &&
      !this.recoveryRequestCurrent();
  }

  isReaderPageInteractionEnabled(): boolean {
    return this.readerInputIsCurrent() && !this.controlVisible();
  }

  interactionBlockedOrSelectionActive(): boolean {
    return !this.isReaderPageInteractionEnabled() || this.ctx.renderState.pageTurn.textSelectionActive;
  }

  onControlInputBoundaryChanged(): void {
    if (!this.isReaderPageInteractionEnabled()) {
      this.ctx.controllers.pageTurn.retirePointer();
    }
    this.ctx.controllers.viewportAndPrefs.requestReaderWindowChrome();
  }

  onControlObscuredChanged(): void {
    this.onControlInputBoundaryChanged();
  }

  admitSessionControlClosing(closing: boolean): void {
    this.ctx.renderState.chrome.sessionControlClosing = closing;
  }

  openReplaceRecovery(_generation: number): void {
    this.prepareControlReplacePage();
    this.openControl('quickReplace');
  }

  openQuickReplace(): void {
    this.prepareControlReplacePage();
    this.setControlPage('quickReplace');
  }

  importControlReplace(): Promise<void> {
    return Promise.resolve();
  }

  exportControlReplace(): Promise<void> {
    return Promise.resolve();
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
    if (!this.ctx.controllers.chapterSession.hasGateway()) return;
    const keyword = this.ctx.renderState.chrome.quickSearchQuery.trim();
    if (keyword.length === 0) {
      this.resetQuickSearch();
      return;
    }
    this.quickSearchScope += 1;
    const scope = this.quickSearchScope;
    const gateway = this.ctx.controllers.chapterSession.progressGateway();
    this.ctx.shared.quickSearchPublication.run(
      gateway,
      this.ctx.route.bookId(),
      keyword,
      30,
      (): boolean =>
        this.ctx.controllers.chapterSession.mounted() && scope === this.quickSearchScope,
      (): void => {
        this.ctx.renderState.chrome.quickSearchRevision += 1;
      },
    );
  }

  loadMoreQuickSearch(automatic: boolean = false): void {
    const scope = this.quickSearchScope;
    const active = (): boolean =>
      this.ctx.controllers.chapterSession.mounted() && scope === this.quickSearchScope;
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
    this.ctx.controllers.chapterSession.openChapterByIndex(result.chapterIndex, result.chapterOffset, 'search');
  }

  canRefreshCurrentChapter(): boolean {
    return this.ctx.controllers.chapterSession.mounted() && !this.ctx.renderState.pageTurn.pageTurnSettlementActive;
  }

  refreshCurrentChapter(): void {
    if (!this.canRefreshCurrentChapter()) return;
    this.ctx.controllers.chapterSession.reloadCurrentChapter('manual-refresh');
  }

  dismissTemporaryLayer(): void {
    this.ctx.renderState.chrome.controlTemporaryLayerPresented = '';
    this.ctx.renderState.chrome.dismissControlTemporaryRevision += 1;
  }

  // ---- Auto-page, Prefetch & Capsule Visibility ----

  toggleAutoPage(): void {
    const chapterSession = this.ctx.controllers.chapterSession;
    this.ctx.shared.auxiliaryFlows.toggleAutomaticPaging({
      inputAllowed: (): boolean => this.isReaderPageInteractionEnabled(),
      retirePendingStarts: (): void => this.ctx.controllers.pageTurn.cancelAutomaticPageStart('autoTimer'),
      cancelSpeechStart: (): void => {},
      status: () => this.autoPageCoordinator.snapshot(this.ctx.renderState.session.autoPageRevision).status,
      pause: (): void => this.autoPageCoordinator.pause('manual'),
      canStart: (): boolean => chapterSession.ready() && !this.ctx.renderState.pageTurn.pageTurnSettlementActive,
      speech: () => this.ttsCoordinatorValue === undefined
        ? undefined
        : { pause: (): Promise<void> => this.ttsCoordinatorValue!.pause() },
      beginStart: (): number => this.autoPageCoordinator.beginStart(),
      speechPauseNeeded: (): boolean => this.ctx.renderState.session.ttsState.status === 'playing',
      speechPauseCurrent: (_speech, start: number): (() => boolean) => (): boolean =>
        this.ctx.controllers.chapterSession.mounted() && this.autoPageCoordinator.isStartCurrent(start),
      pauseFailed: (error: Error, isCurrent: () => boolean): void => {
        if (isCurrent()) hilog.warn(0x5244, 'Reader', 'Auto-page TTS pause failed: %{public}s', errorMessageOf(error));
      },
      admitStart: (start: number): boolean => this.autoPageCoordinator.admitStart(start),
      start: (resuming: boolean): void => {
        if (resuming) this.autoPageCoordinator.resume();
        else this.autoPageCoordinator.start();
      },
    });
  }

  stopAutoPage(): void {
    this.autoPageCoordinator.stop('manual');
  }

  isAutoPageGenerationCurrent(generation: number): boolean {
    return generation === this.autoPageGeneration &&
      this.autoPageCoordinator.snapshot(this.ctx.renderState.session.autoPageRevision).status === 'running';
  }

  rearmAutomaticAfterRollback(): void {
    const autoState = this.autoPageCoordinator.snapshot(this.ctx.renderState.session.autoPageRevision);
    if (autoState.status === 'running') {
      this.autoPageCoordinator.resume();
    }
  }

  automaticState(): ReaderAutoPageState {
    return this.autoPageCoordinator.snapshot(this.ctx.renderState.session.autoPageRevision);
  }

  automaticConfiguration(): ReaderAutoPageFullConfiguration {
    return this.autoPageCoordinator.configurationAt(this.ctx.renderState.session.autoPageRevision);
  }

  autoPageHighlightFragment(): ReaderAutoPageHighlightRange | undefined {
    const auto = this.automaticState();
    const fragments = this.ctx.renderState.pageTurn.visibleFragments;
    if (auto.status !== 'running' || fragments.length === 0) return undefined;
    const first = fragments[0];
    return { startScalar: first.startScalar, endScalar: first.endScalar };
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

  observePrefetchActivity(): void {
    // Prefetch updates remain bounded by ReadingPrefetchHost.
  }

  isSessionCapsuleVisible(): boolean {
    const autoRunning = this.autoPageCoordinator.snapshot(this.ctx.renderState.session.autoPageRevision).status === 'running';
    const ttsStatus = this.ctx.renderState.session.ttsState.status;
    return autoRunning || ttsStatus === 'playing' || ttsStatus === 'paused' ||
      ttsStatus === 'preparing' || ttsStatus === 'resuming';
  }

  // ---- TTS Playback & Follow ----

  private ensureTtsCoordinator(): ReaderTtsSessionCoordinator | undefined {
    if (this.ttsBinding !== undefined) return this.ttsBinding.coordinator;
    if (!this.ctx.controllers.chapterSession.hasGateway()) return undefined;
    const runtime = this.ctx.shared.replaceRuntime;
    const lifecycle = this.ctx.controllers.chapterSession.lifecycleGeneration();
    const active = (): boolean =>
      this.ctx.controllers.chapterSession.mounted() &&
      lifecycle === this.ctx.controllers.chapterSession.lifecycleGeneration();
    this.ttsBinding = new ReaderTtsRuntimeBinding(
      runtime,
      async (_progress: ReaderTtsProgressCommit): Promise<void> => {},
      (state: ReaderTtsState): void => {
        if (!active()) return;
        this.ctx.renderState.session.ttsState = state;
        this.syncTtsFollowState(state);
      },
      (chapterRef: ReaderTtsChapterRef): Promise<ReaderTtsChapterAdvanceInput | undefined> =>
        loadNextReaderTtsChapter(this.ctx.shared.chapterWindow, {
          capture: () => ({
            current: (): boolean => active() && this.ctx.route.isReaderIdentityCurrent(),
            select: (idx: number): boolean => {
              this.ctx.controllers.chapterSession.openChapterByIndex(idx, 0, 'tts');
              return true;
            },
          }),
          hydrateCatalogIfNeeded: (): Promise<void> | undefined => undefined,
          nextChapterIndex: (): number | undefined =>
            this.ctx.shared.chapterWindow.adjacentChapterIndex(chapterRef.chapterIndex, 1),
          load: (idx: number, current: () => boolean): Promise<ReadingSessionChapter> =>
            this.ctx.controllers.chapterSession.progressGateway().loadChapter(this.ctx.route.bookId(), idx, current),
          admit: (loaded: ReadingSessionChapter): void => {
            this.ctx.shared.chapterWindow.admitNeighbour(loaded);
          },
          chapterRef: (loaded: ReadingSessionChapter): ReaderTtsChapterRef => ({
            sourceId: loaded.sourceId,
            bookId: loaded.bookId,
            chapterIndex: loaded.chapterIndex,
            chapterTitle: loaded.chapterTitle,
            chapterUrl: loaded.chapterUrl,
          }),
        }),
      {
        waitForLaunchMotion: (): Promise<void> => this.ctx.controllers.auxiliarySession.waitForLaunchMotion(),
        onMediaRate: (rate: number): void => {
          if (active()) this.setTtsRate(rate);
        },
        admitHostResume: (): boolean => active(),
      },
    );
    return this.ttsBinding.coordinator;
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
    this.ttsFollowGeneration += 1;
    this.activeTtsFollowLease = undefined;
  }

  scheduleTtsFollow(): void {
    this.syncTtsFollowState(this.ctx.renderState.session.ttsState);
  }

  private syncTtsFollowState(state: ReaderTtsState): void {
    const chapter = this.ctx.controllers.pagination.currentChapterMaybe();
    if (chapter === undefined || !this.ctx.renderState.session.ttsFollowHighlight) return;
    if (!readerTtsFollowActive(state)) return;
    const scope: ReaderTtsFollowScope = {
      sourceId: this.ctx.route.sourceId(),
      bookId: this.ctx.route.bookId(),
      lifecycleToken: this.ctx.controllers.chapterSession.lifecycleGeneration(),
    };
    this.ttsFollow.offer(scope, state);
  }

  syncAfterPageTurn(chapterIndex: number, startScalar: number): void {
    this.ctx.controllers.auxiliarySession.thawPageTurnCapsule();
    void chapterIndex;
    void startScalar;
  }

  syncAfterPagePublished(chapterIndex: number, _startScalar: number, _selectionToken: number): void {
    this.onSourceSwitchPagePresented(this.ctx.renderState.pageTurn.pageTurnRenderRevision, false);
    this.ctx.controllers.pageChromeAndContinuous.finishRetainedChapterPresentation(
      this.ctx.controllers.chapterSession.lifecycleGeneration(),
      this.ctx.route.chapterSelectionToken(),
    );
    void chapterIndex;
  }

  toggleTts(): void {
    const state = this.ctx.renderState.session.ttsState;
    if (state.status === 'playing') {
      this.pauseTts();
    } else if (state.status === 'paused') {
      this.resumeTts();
    } else {
      this.playTts();
    }
  }

  playTts(): void {
    const coord = this.ensureTtsCoordinator();
    const chapter = this.ctx.controllers.pagination.currentChapterMaybe();
    if (coord === undefined || chapter === undefined) return;
    this.autoPageCoordinator.stop('manual');
    const startOffset = this.ctx.controllers.pageChromeAndContinuous.continuousActive()
      ? this.ctx.controllers.pageChromeAndContinuous.continuousVisibleScalar()
      : this.ctx.controllers.pagination.visiblePageStartScalar();
    const input: ReaderTtsStartInput = {
      chapter: {
        sourceId: this.ctx.route.sourceId(),
        bookId: this.ctx.route.bookId(),
        chapterIndex: chapter.chapterIndex,
        chapterTitle: chapter.chapterTitle,
        chapterUrl: chapter.chapterUrl,
      },
      content: chapter.content,
      contentVersion: chapter.contentVersion,
      scalarPosition: Math.max(0, startOffset),
      rate: this.ctx.renderState.session.ttsState.rate,
      language: this.ctx.renderState.session.ttsLanguage,
      person: this.ctx.renderState.session.ttsPerson,
      pauseOnInterruption: this.ctx.renderState.session.ttsPauseOnInterruption,
      allowMixing: this.ctx.renderState.session.ttsAllowMixing,
      backgroundPlayback: this.ctx.renderState.session.ttsBackgroundPlayback,
      failurePolicy: this.ctx.renderState.session.ttsFailurePolicy,
      bookTitle: this.ctx.route.bookTitle(),
      bookAuthor: this.ctx.route.bookAuthor(),
      coverUri: this.ctx.route.bookCoverUrl(),
    };
    void coord.start(input, true).catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'TTS start failed: %{public}s', errorMessageOf(error));
    });
  }

  pauseTts(): void {
    void this.ttsCoordinatorValue?.pause().catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'TTS pause warning: %{public}s', errorMessageOf(error));
    });
  }

  resumeTts(): void {
    void this.ttsCoordinatorValue?.resume().catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'TTS resume warning: %{public}s', errorMessageOf(error));
    });
  }

  stopTts(): void {
    this.invalidateSpeechFollow();
    void this.ttsCoordinatorValue?.stop('user').catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'TTS stop warning: %{public}s', errorMessageOf(error));
    });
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

  setTtsRate(rate: number): void {
    void this.ttsCoordinatorValue?.setRate(rate).catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'TTS setRate warning: %{public}s', errorMessageOf(error));
    });
  }

  setTtsTimer(mode: ReaderTtsTimerMode, minutes: number): void {
    this.ctx.renderState.session.ttsTimerMode = mode;
    this.ctx.renderState.session.ttsTimerMinutes = minutes;
    this.ttsCoordinatorValue?.setTimer(minutes > 0 ? minutes * 60_000 : undefined);
  }

  setTtsFollowHighlight(enabled: boolean): void {
    this.ctx.renderState.session.ttsFollowHighlight = enabled;
  }

  setTtsKeepScreenOn(enabled: boolean): void {
    this.ctx.renderState.session.ttsKeepScreenOn = enabled;
    this.ctx.controllers.viewportAndPrefs.rearmScreenAwake();
  }

  setTtsAllowMixing(enabled: boolean): void {
    this.ctx.renderState.session.ttsAllowMixing = enabled;
    void this.ttsCoordinatorValue?.setAllowMixing(enabled);
  }

  setTtsBackgroundPlayback(enabled: boolean): void {
    this.ctx.renderState.session.ttsBackgroundPlayback = enabled;
    this.ttsCoordinatorValue?.setBackgroundPlayback(enabled);
  }

  setTtsFailurePolicy(policy: 'skip' | 'stop'): void {
    this.ctx.renderState.session.ttsFailurePolicy = policy;
    this.ttsCoordinatorValue?.setFailurePolicy(policy);
  }

  setTtsPauseOnInterruption(enabled: boolean): void {
    this.ctx.renderState.session.ttsPauseOnInterruption = enabled;
    this.ttsCoordinatorValue?.setPauseOnInterruption(enabled);
  }

  refreshTtsConfig(): void {
    if (this.ttsConfigHostValue === undefined) return;
    void this.ttsConfigHostValue.refreshMetadata().catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'TTS config refresh warning: %{public}s', errorMessageOf(error));
    });
  }

  changeTtsEngine(engine: string): void {
    this.ctx.renderState.session.ttsEngine = engine;
    void this.ttsConfigHostValue?.changeEngine(engine).catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'TTS engine change warning: %{public}s', errorMessageOf(error));
    });
  }

  saveTtsConfig(draft: ReaderTtsConfigurationDraft): void {
    void this.ttsConfigHostValue?.save(draft).catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'TTS config save warning: %{public}s', errorMessageOf(error));
    });
  }

  deleteTtsConfig(id: number): void {
    void this.ttsConfigHostValue?.delete(id).catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'TTS config delete warning: %{public}s', errorMessageOf(error));
    });
  }

  retryTtsConfigurationMetadataOnOpen(): void {
    this.refreshTtsConfig();
  }

  changeTtsVoice(language: string, person: number): void {
    this.ctx.renderState.session.ttsLanguage = language;
    this.ctx.renderState.session.ttsPerson = person;
    void this.ttsCoordinatorValue?.setVoice(language, person).catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'TTS voice change warning: %{public}s', errorMessageOf(error));
    });
  }

  auditionReaderTtsVoice(language: string, person: number): Promise<void> {
    const coord = this.ensureTtsCoordinator();
    if (coord === undefined) return Promise.resolve();
    return coord.auditionVoice({
      rate: this.ctx.renderState.session.ttsState.rate,
      language,
      person,
    }).catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'TTS audition warning: %{public}s', errorMessageOf(error));
    });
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
    return this.ctx.controllers.viewportAndPrefs.layoutSnapshot().contentTop;
  }

  recoveryOverlayMaxHeight(): number {
    const layout = this.ctx.controllers.viewportAndPrefs.layoutSnapshot();
    return Math.max(120, layout.contentBottom - layout.contentTop);
  }

  retryReading(): void {
    this.retireRecovery();
    this.ctx.controllers.chapterSession.retryLoad();
  }

  reconcileBookmarksRecovery(generation: number, presentation: string): void {
    this.ctx.route.onReconcileBookmarks(generation, presentation);
  }

  reconcileOfflineRecovery(generation: number, presentation: string): void {
    this.ctx.route.onReconcileOffline(generation, presentation);
  }

  // ---- Source Switch Completion Reveal ----

  shouldShowSourceSwitchPreparation(): boolean {
    const tx = this.ctx.route.sourceSwitchTransactionId();
    return (tx !== undefined && tx.length > 0 && !this.ctx.controllers.chapterSession.ready()) ||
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
      this.ctx.controllers.chapterSession.lifecycleGeneration(),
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
    if (!this.sourceSwitchReveal.matches(
      completion,
      this.ctx.route.chapterSelectionToken(),
      this.ctx.controllers.chapterSession.lifecycleGeneration(),
      revision,
      continuous,
    )) {
      return;
    }
    this.sourceSwitchReveal.present(revision, this.ctx.route.chapterSelectionToken(), continuous);
    this.ctx.renderState.overlay.sourceSwitchRevealOpacity = 1;
    this.ctx.route.uiContext().postFrameCallback(new ReaderUIFrameCallback((): void => {
      this.finishSourceSwitchWash();
    }));
  }

  finishSourceSwitchWash(): void {
    if (this.sourceSwitchFadeTimer >= 0) clearTimeout(this.sourceSwitchFadeTimer);
    if (this.ctx.controllers.viewportAndPrefs.reduceMotion()) {
      this.ctx.renderState.overlay.sourceSwitchRevealOpacity = 0;
      this.retireSourceSwitch(true);
      return;
    }
    const param = readerMotionReducedFadeParam((): void => {
      this.retireSourceSwitch(true);
    });
    this.ctx.route.uiContext().animateTo(param, (): void => {
      this.ctx.renderState.overlay.sourceSwitchRevealOpacity = 0;
    });
    this.sourceSwitchFadeTimer = setTimeout((): void => {
      this.sourceSwitchFadeTimer = -1;
      this.retireSourceSwitch(true);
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
    return readerThemeDefinition(this.ctx.controllers.viewportAndPrefs.appearanceSnapshot().activeTheme);
  }

  // ---- Teardown ----

  dispose(): void {
    this.autoPageCoordinator.dispose();
    if (this.sourceSwitchFadeTimer >= 0) {
      clearTimeout(this.sourceSwitchFadeTimer);
      this.sourceSwitchFadeTimer = -1;
    }
    this.ttsConfigHostValue?.retire();
    void this.ttsBinding?.coordinator.dispose().catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'TTS dispose warning: %{public}s', errorMessageOf(error));
    });
    this.ttsBinding = undefined;
  }
}
