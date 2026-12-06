import { SourceSwitchCompletionOverlay } from '../../source/ui/SourceSwitchCompletionOverlay';
import { SourceSwitchProgress } from '../../source/ui/SourceSwitchProgress';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import type { ReaderCustomSurfacePaint } from '../../../common/HarmonyCapabilityPolicy';
import { sourceSwitchTriggerFocusId } from '../../../common/SourceSwitchSurfaceLifecycle';
import { MESSAGE_META } from '../../../ui/foundation/ReaderMessageStyle';
import { readerMotionReducedFadeParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { findReaderTheme, readerAppColor, readerThemeDefinition } from '../../../ui/foundation/ReaderThemeRegistry';
import { READER_LAYOUT_DEBUG_BUILD, READER_LAYOUT_READING_PAPER } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { readerLineHeightFp } from '../../../ui/foundation/ReaderTypography';
import {
  readerInteractiveSafeBottom,
  readerInteractiveSafeLeft,
  readerVisualSafeTop,
  type ReaderWindowMetricsSnapshot,
} from '../../../ui/foundation/ReaderWindowMetrics';
import type { ReaderAppearanceTheme } from '../application/ReaderAppearanceState';
import type { ReaderQuoteCardAction } from '../application/ReaderShareActions';
import type { ReadingDirectoryRecovery } from '../presentation/ReadingDirectoryRecovery';
import {
  readerBookmarkWellHeight,
  readerBookmarkWellOpacity,
  readerBookmarkWellTint,
} from '../presentation/ReaderBookmarkProjection';
import type { ReaderPageChromeSnapshot } from '../presentation/ReaderPageChromeModel';
import { readerAppearanceThemeStyle } from './ReaderAppearanceRenderStyle';
import { formatReaderAutoPageFullTimerSummary } from './ReaderAutoPageState';
import { READER_BOOK_TURN_CURRENT_PAGE_SNAPSHOT_ID } from './BookTurnNativeBridge';
import { ReaderBookTurnSurface } from './ReaderBookTurnSurface';
import { ReaderPaperBackground } from './ReaderPaperBackground';
import { ReaderPageBookmarkRibbon } from './ReaderPageBookmarkRibbon';
import { ReaderChapterLoadingState } from './ReaderChapterLoadingState';
import {
  ReaderControlDirectoryHost,
  type ReaderControlDirectorySession,
  type ReaderNativeControlFrameInput,
} from './ReaderControlDirectoryHost';
import type { ReaderControlGeometryHost } from './ReaderControlLayout';
import type { ReaderControlIntentHandler } from './ReaderControlState';
import {
  ReaderContinuousReadingStage,
  type ReaderContinuousRenderFrame,
} from './ReaderContinuousReadingStage';
import type { ReaderDynamicHighlightRect } from './ReaderDynamicHighlight';
import { ReaderFacingChapterColumn } from './ReaderFacingChapter';
import { ReaderPageChrome } from './ReaderPageChrome';
import { ReaderPageInteractionLayer } from './ReaderPageInteractionLayer';
import type {
  ReaderPageGestureState,
  ReaderPageTapIntent,
  ReaderPageTurnDirection,
  ReaderPageTurnOutcome,
} from './ReaderPageGestureState';
import { ReaderPageTurnStage, type ReaderPageTurnRenderPage } from './ReaderPageTurnStage';
import { ReaderReadingFailureSurface, type ReaderSourceSwitchRecoveryTarget } from './ReaderReadingFailureSurface';
import { ReaderRecoveryOverlay } from './ReaderRecoveryOverlay';
import { ReaderSessionCapsule } from './ReaderSessionCapsule';
import type { ReaderSessionCapsuleType } from './ReaderSessionCapsuleModel';
import { ReaderSessionLaunchStage } from './ReaderSessionLaunchStage';
import { ReaderStatusBarPaper } from './ReaderStatusBarPaper';
import type { ReaderAuxiliarySessionHost } from './ReaderAuxiliarySessionHost';
import type { ReaderChapterSessionController } from './ReaderChapterSessionController';
import type { ReaderPageChromeAndContinuousController } from './ReaderPageChromeAndContinuousController';
import type { ReaderPageTurnController } from './ReaderPageTurnController';
import type { ReaderPaginationController } from './ReaderPaginationController';
import type { ReaderPlaybackAndControlController } from './ReaderPlaybackAndControlController';
import type { ReaderViewportAndPrefsController } from './ReaderViewportAndPrefsController';
import type {
  ReadingChromeState,
  ReadingOverlayState,
  ReadingPageTurnState,
  ReadingSessionState,
} from './ReadingRenderState';

export interface ReaderMountedReadingSceneActors {
  readonly turn: ReaderPageTurnController;
  readonly pagination: ReaderPaginationController;
  readonly chapterSession: ReaderChapterSessionController;
  readonly viewport: ReaderViewportAndPrefsController;
  readonly pageChrome: ReaderPageChromeAndContinuousController;
  readonly playback: ReaderPlaybackAndControlController;
  readonly capsule: ReaderAuxiliarySessionHost;
  readonly controlDirectory: ReaderControlDirectorySession;
  readonly controlGeometry: ReaderControlGeometryHost;
}

export interface ReaderMountedReadingSceneView {
  readonly bookTurnSurfaceId: string;
  readonly expanded: () => boolean;
  readonly foreground: () => boolean;
  readonly windowChromeActive: () => boolean;
  readonly reduceMotion: () => boolean;
  readonly windowMetricsRevision: () => number;
  readonly sourceId: () => string;
  readonly bookId: () => string;
  readonly sourceName: () => string;
  readonly loadingTitle: () => string;
  readonly scheme: () => string;
  readonly sessionLaunchMaterial: () => ReaderCustomSurfacePaint;
  readonly bookmarkRecovery: () => ReadingDirectoryRecovery;
  readonly sourceSwitchTransaction: () => string | undefined;
  readonly sourceSwitchScopeId: () => number;
  readonly sourceSwitchFailure: () => string;
  readonly sourceSwitchRollingBack: () => boolean;
  readonly sourceSwitchVisible: () => boolean;
  readonly inputRevision: () => number;
  readonly textSelectionAllowed: () => boolean;
  readonly quoteCard: ReaderQuoteCardAction;
  readonly selectionActivity: (owner: string, active: boolean) => void;
  readonly controlFrame: () => ReaderNativeControlFrameInput;
  readonly controlIntent: () => ReaderControlIntentHandler;
  readonly onSwitchSource: (focusId?: string) => void;
  readonly onDismissSourceSwitchFailure: (scope: number) => void;
  readonly onRetryFailedSourceSwitch: (scope: number) => void;
  readonly onViewportResize: (width: number, height: number) => void;
  readonly onKeyEvent: (event: KeyEvent) => boolean;
}

export interface ReaderMountedReadingSceneInput {
  readonly chrome: ReadingChromeState;
  readonly pageTurn: ReadingPageTurnState;
  readonly overlay: ReadingOverlayState;
  readonly session: ReadingSessionState;
  readonly actors: ReaderMountedReadingSceneActors;
  readonly view: ReaderMountedReadingSceneView;
  readonly renderRevision: number;
  readonly offsetX: number;
  readonly bookTurnOpacity: number;
  readonly currentSlot: 'a' | 'b';
  readonly continuousRevision: number;
  readonly bookmarkOffsetY: number;
  readonly clockText: string;
  readonly batteryPercent: number;
}

export interface ReaderSourceSwitchOverlayInput {
  readonly visible: boolean;
  readonly opacity: number;
  readonly theme: ReaderAppearanceTheme;
  readonly expanded: boolean;
}

@Builder
export function ReaderSourceSwitchOverlay($$: ReaderSourceSwitchOverlayInput) {
  if ($$.visible || $$.opacity > 0) {
    SourceSwitchCompletionOverlay({ washOpacity: $$.opacity, paperTheme: $$.theme, expanded: $$.expanded });
  }
}

function windowMetricsForRevision(_revision: number): ReaderWindowMetricsSnapshot {
  return ReaderWindowCoordinator.metrics();
}

@Builder
export function ReaderContinuousReadingPaint($$: ReaderMountedReadingSceneInput) {
  ReaderContinuousReadingStage({
    inputRevision: $$.pageTurn.pageTurnInputRevision,
    inputCurrent: (revision: number): boolean =>
      revision === $$.view.inputRevision() && !$$.pageTurn.textSelectionActive &&
      $$.actors.playback.isReaderPageInteractionEnabled(),
    onInputLost: (revision: number): void => {
      if (revision === $$.view.inputRevision()) $$.actors.turn.retirePointer();
    },
    contentRevision: $$.continuousRevision,
    frameProvider: (): ReaderContinuousRenderFrame => $$.actors.pageChrome.continuousRenderFrame(),
    onProgrammaticScrollReady: (begin: (() => void) | undefined): void => {
      $$.actors.pageChrome.bindContinuousProgrammaticScroll(begin);
    },
    onAnchorSamplerReady: (sample: (() => void) | undefined): void => {
      $$.actors.pageChrome.bindContinuousAnchorSampler(sample);
    },
    onScrollerReady: (scroller: Scroller | undefined): void => {
      $$.actors.pageChrome.bindContinuousScroller(scroller);
    },
    layout: $$.actors.viewport.layoutSnapshot(),
    appearance: $$.actors.viewport.appearanceSnapshot(),
    interactionEnabled: !$$.pageTurn.textSelectionActive && $$.session.phase !== 'failed' &&
      $$.view.sourceSwitchFailure().length === 0 && !$$.actors.pageChrome.shouldShowChapterLoading() &&
      !$$.actors.playback.shouldShowSourceSwitchPreparation() && $$.actors.playback.isReaderPageInteractionEnabled(),
    ttsHighlightStart: $$.session.ttsFollowHighlight
      ? $$.actors.pageChrome.continuousTtsHighlight($$.session.ttsState.utteranceGeneration)?.start : undefined,
    ttsHighlightEnd: $$.session.ttsFollowHighlight
      ? $$.actors.pageChrome.continuousTtsHighlight($$.session.ttsState.utteranceGeneration)?.end : undefined,
    autoPageHighlightStart: $$.actors.playback.autoPageHighlightFragment()?.startScalar,
    autoPageHighlightEnd: $$.actors.playback.autoPageHighlightFragment()?.endScalar,
    longPressSelectText: $$.view.textSelectionAllowed(),
    selectionInputCurrent: (): boolean => $$.view.textSelectionAllowed(),
    quoteCardAction: $$.view.quoteCard,
    onSelectionActivity: $$.view.selectionActivity,
    onVisibleRangeChanged: (start: number, end: number, progress: number): void => {
      $$.actors.pageChrome.onContinuousVisibleRangeChanged(start, end, progress);
      $$.actors.playback.onSourceSwitchPagePresented($$.continuousRevision, true);
    },
    onScrollStopped: (): void => $$.actors.pageChrome.onContinuousScrollStopped(),
    onReachStart: (): void => $$.actors.pageChrome.onContinuousReachStart(),
    onReachEnd: (): void => $$.actors.pageChrome.onContinuousReachEnd(),
    onBoundaryDrag: (direction: 'previous' | 'next'): void => $$.actors.pageChrome.onContinuousBoundaryDrag(direction),
    onTurn: (direction: ReaderPageTurnDirection): ReaderPageTurnOutcome => $$.actors.turn.request(direction),
    onOpenControl: (): void => $$.actors.playback.openControl(),
    onManualInteraction: (): void => $$.actors.pageChrome.onContinuousManualInteraction(),
    onPointerStart: (pointerId: number): boolean => $$.actors.turn.acquirePointer(pointerId),
    onPointerEnd: (pointerId: number): void => $$.actors.turn.releasePointer(pointerId),
  });
}

@Builder
export function ReaderPagedReadingPaint($$: ReaderMountedReadingSceneInput) {
  ReaderPageTurnStage({
    contentRevision: $$.renderRevision,
    bookmarkPresentationRevision: $$.pageTurn.bookmarkPresentationRevision,
    currentPageProvider: (): ReaderPageTurnRenderPage => $$.actors.pageChrome.currentPage(),
    currentPageSlot: $$.currentSlot,
    currentPageSnapshotId: $$.actors.turn.usesBookTurnSimulation() ? READER_BOOK_TURN_CURRENT_PAGE_SNAPSHOT_ID : '',
    previousPageProvider: (): ReaderPageTurnRenderPage | undefined => $$.actors.pageChrome.preparedPage('previous'),
    nextPageProvider: (): ReaderPageTurnRenderPage | undefined => $$.actors.pageChrome.preparedPage('next'),
    pageTurnStyle: $$.actors.turn.effectivePageTurnStyle(),
    turnDirection: $$.pageTurn.pageTurnDirection,
    offsetX: $$.offsetX,
    viewportWidth: $$.actors.viewport.viewportWidth(),
    layout: $$.actors.viewport.layoutSnapshot(),
    appearance: $$.actors.viewport.appearanceSnapshot(),
    topInfoMovesWithPage: true,
    bookmarkMode: $$.actors.turn.bookmarkFeedbackMode($$.renderRevision),
    bookmarkOpacity: $$.actors.turn.bookmarkFeedbackOpacity(),
    bookmarkRibbon: $$.actors.turn.bookmarkRibbonFrame($$.renderRevision),
    bookmarkRibbonHidden: $$.actors.turn.bookmarkPullMounted(),
    bookmarkPullActive: $$.actors.turn.bookmarkPullMounted(),
    ttsHighlightStart: $$.session.ttsFollowHighlight && $$.actors.playback.ttsFollowActive() ? $$.session.ttsState.charStart : undefined,
    ttsHighlightEnd: $$.session.ttsFollowHighlight && $$.actors.playback.ttsFollowActive() ? $$.session.ttsState.charEnd : undefined,
    autoPageHighlightStart: $$.actors.playback.autoPageHighlightFragment()?.startScalar,
    autoPageHighlightEnd: $$.actors.playback.autoPageHighlightFragment()?.endScalar,
    longPressSelectText: $$.view.textSelectionAllowed(),
    selectionInputCurrent: (): boolean => $$.view.textSelectionAllowed(),
    quoteCardAction: $$.view.quoteCard,
    onSelectionActivity: $$.view.selectionActivity,
    translateY: $$.bookmarkOffsetY,
    bookmarkPaperTop: $$.actors.turn.bookmarkPullMounted() ? $$.actors.turn.bookmarkPullPaperTop() : undefined,
    onCurrentPagePresented: (revision: number): void => {
      $$.actors.turn.bridge.onFrameScheduled(revision);
      $$.actors.playback.onSourceSwitchPagePresented(revision, false);
    },
    onCurrentPageContentReady: (revision: number): void => {
      $$.actors.turn.bridge.onContentReady(revision);
    },
    onDynamicHighlights: (identity: string, rects: ReaderDynamicHighlightRect[]): void => {
      $$.actors.turn.updateDynamicHighlights(identity, rects);
    },
  });
  if ($$.actors.turn.shouldMountBookTurnSurface()) {
    ReaderBookTurnSurface({
      componentId: $$.view.bookTurnSurfaceId,
      surfaceOpacity: $$.actors.turn.usesBookTurnSimulation() ? $$.bookTurnOpacity : 0,
      onSurfaceLoaded: (): void => $$.actors.turn.surfaceLoaded(),
    });
  }
}

@Builder
export function ReaderMountedReadingGestures($$: ReaderMountedReadingSceneInput) {
  ReaderPageInteractionLayer({
    inputRevision: $$.pageTurn.pageTurnInputRevision,
    inputCurrent: (revision: number): boolean =>
      revision === $$.view.inputRevision() && !$$.pageTurn.textSelectionActive &&
      $$.actors.playback.isReaderPageInteractionEnabled(),
    onInputLost: (revision: number): void => {
      if (revision === $$.view.inputRevision()) $$.actors.turn.retirePointer();
    },
    onRegrab: (
      width: number,
      height: number,
      x: number,
      y: number,
      time: number,
      direction: ReaderPageTurnDirection,
    ): ReaderPageGestureState | undefined => $$.actors.turn.regrab(width, height, x, y, time, direction),
    readinessRevision: $$.pageTurn.pageTurnReadinessRevision + $$.renderRevision,
    onPreparationNeeded: (direction: ReaderPageTurnDirection): void => $$.actors.turn.prepareHeldDirection(direction),
    interactionEnabled: !$$.pageTurn.textSelectionActive &&
      $$.session.phase !== 'failed' &&
      $$.view.sourceSwitchFailure().length === 0 &&
      !$$.actors.pageChrome.shouldShowChapterLoading() &&
      !$$.actors.playback.shouldShowSourceSwitchPreparation() &&
      ($$.chrome.readerSettingsSnapshot.navigationMode === 'paged' || !$$.actors.pageChrome.hasContinuousRenderContent()) &&
      $$.actors.playback.isReaderPageInteractionEnabled(),
    tapOnly: $$.actors.turn.tapOnlyInput(),
    currentTapOnly: (): boolean => $$.actors.turn.tapOnlyInput(),
    viewportWidth: $$.chrome.viewportWidth,
    viewportHeight: $$.chrome.viewportHeight,
    allowTextSelection: $$.view.textSelectionAllowed(),
    systemGestureLeftInset: $$.actors.viewport.readerSystemGestureLeftInset(),
    systemGestureRightInset: $$.actors.viewport.readerSystemGestureRightInset(),
    systemGestureBottomInset: $$.actors.viewport.readerSystemGestureBottomInset(),
    onTurn: (direction: ReaderPageTurnDirection): ReaderPageTurnOutcome => $$.actors.turn.request(direction),
    canStartTurn: (direction: ReaderPageTurnDirection): boolean => $$.actors.turn.canStart(direction),
    canStartBookmark: (): boolean => $$.actors.turn.canStartBookmarkGesture(),
    onBookmarkStateChange: (state: ReaderPageGestureState): void => $$.actors.turn.updateBookmarkGesture(state),
    onBookmarkRelease: (changed: boolean): void => $$.actors.turn.releaseBookmarkGesture(changed),
    onBookmarkUnavailable: (_reason: 'busy' | 'unavailable'): void => {},
    onOpenControl: (): void => $$.actors.playback.openControl(),
    onManualInteraction: (): void => $$.actors.turn.clearAutomaticStart(),
    onPointerStart: (pointer: number): boolean => $$.actors.turn.acquirePointer(pointer),
    onPointerEnd: (pointer: number): void => $$.actors.turn.releasePointer(pointer),
    onDeferredSegmentStart: (): boolean => $$.actors.turn.reserveDeferred(),
    onDeferredSegmentResolve: (intent: ReaderPageTapIntent | undefined): void => $$.actors.turn.resolveDeferred(intent),
    onDeferredSegmentPromote: (): void => {},
    onGestureStateChange: (state: ReaderPageGestureState): void => $$.actors.turn.gestureChanged(state),
  });
}

interface ReaderReadingPinnedChromeInput {
  readonly snapshot: ReaderPageChromeSnapshot;
  readonly clockText: string;
  readonly batteryPercent: number;
  readonly viewport: ReaderViewportAndPrefsController;
  readonly overlay: ReadingOverlayState;
  readonly reduceMotion: boolean;
}

@Builder
function ReaderReadingPinnedChrome($$: ReaderReadingPinnedChromeInput) {
  ReaderPageChrome({
    isSessionOverlay: $$.overlay.sessionLaunch !== undefined,
    topStartText: $$.snapshot.topStartText,
    topEndText: $$.clockText,
    batteryPercent: $$.batteryPercent,
    bottomStartText: $$.snapshot.bottomStartText,
    bottomEndText: $$.snapshot.bottomEndText,
    sessionVisible: $$.overlay.sessionLaunch !== undefined || $$.snapshot.sessionVisible,
    sessionWidth: $$.snapshot.sessionWidth,
    sessionHeight: $$.snapshot.sessionHeight,
    layout: $$.viewport.layoutSnapshot(),
    appearance: $$.viewport.appearanceSnapshot(),
    incomingOpacity: 1,
    footerOpacity: $$.overlay.sessionLaunchFooterOpacity,
    footerTranslateX: $$.overlay.sessionLaunchFooterOffset,
    sessionExitProgress: $$.overlay.sessionLaunchFooterExitProgress,
  })
    .opacity(1)
    .zIndex($$.overlay.sessionLaunch === undefined ? 1 : 8)
    .hitTestBehavior(HitTestMode.None)
    .transition($$.reduceMotion
      ? TransitionEffect.asymmetric(
          TransitionEffect.OPACITY.animation(readerMotionReducedFadeParam()),
          TransitionEffect.IDENTITY,
        )
      : TransitionEffect.IDENTITY);
}

/** Mounted reading paper keeping the stage, controls, input overlay and status chrome together. */
@Builder
export function ReaderMountedReadingScene($$: ReaderMountedReadingSceneInput) {
  Stack({ alignContent: Alignment.TopStart }) {
    if ($$.chrome.appearanceSnapshot.activeTheme !== undefined) {
      ReaderBookmarkPaperWell({
        paperTop: $$.actors.turn.bookmarkPullPaperTop(),
        offset: $$.bookmarkOffsetY,
        paperColor: readerAppearanceThemeStyle($$.chrome.appearanceSnapshot.activeTheme).paperStart,
        day: readerThemeDefinition($$.chrome.appearanceSnapshot.activeTheme).scheme === 'day',
        theme: $$.chrome.appearanceSnapshot.activeTheme,
        viewportWidth: $$.actors.viewport.layoutSnapshot().viewportWidth,
        viewportHeight: $$.actors.viewport.layoutSnapshot().viewportHeight,
        expanded: $$.view.expanded(),
      });
    }

    if ($$.actors.pageChrome.renderStageKind($$.continuousRevision) === 'continuous') {
      ReaderContinuousReadingPaint($$);
    } else {
      ReaderPagedReadingPaint($$);
    }

    if ($$.actors.viewport.expandedLayout() && !$$.actors.pageChrome.continuousActive()) {
      ReaderFacingChapterColumn({
        chapter: $$.actors.pageChrome.currentFacing($$.renderRevision),
        layout: $$.actors.viewport.layoutSnapshot(),
        appearance: $$.actors.viewport.appearanceSnapshot(),
      });
    }

    ReaderMountedReadingGestures($$);

    if ($$.actors.pageChrome.renderStageKind($$.continuousRevision) === 'continuous' ||
      $$.overlay.sessionLaunch !== undefined) {
      ReaderReadingPinnedChrome({
        snapshot: $$.actors.pageChrome.renderStageKind($$.continuousRevision) === 'continuous'
          ? $$.actors.pageChrome.continuousSnapshot($$.continuousRevision,
            $$.actors.pageChrome.continuousVisibleScalar(), 0, $$.chrome.continuousChromeProgressText)
          : $$.actors.pageChrome.currentBodyChrome(),
        clockText: $$.clockText,
        batteryPercent: $$.batteryPercent,
        viewport: $$.actors.viewport,
        overlay: $$.overlay,
        reduceMotion: $$.view.reduceMotion(),
      });
    }

    ReaderBookmarkCornerFeedback({
      paperWell: true,
      visible: $$.actors.turn.bookmarkPullMounted(),
      continuous: $$.actors.pageChrome.continuousActive(),
      reducedMotion: $$.view.reduceMotion(),
      revision: $$.pageTurn.bookmarkPresentationRevision,
      host: $$.actors.turn,
    });

    ReaderBookmarkCornerFeedback({
      paperWell: false,
      visible: $$.actors.turn.bookmarkPullMounted() || $$.actors.turn.bookmarkUnavailableCurrent($$.pageTurn.bookmarkPresentationRevision),
      continuous: $$.actors.pageChrome.continuousActive(),
      reducedMotion: $$.view.reduceMotion(),
      revision: $$.pageTurn.bookmarkPresentationRevision,
      host: $$.actors.turn,
    });

    ReaderControlDirectoryHost({
      owner: $$.actors.controlDirectory,
      frameSync: $$.actors.controlDirectory.syncPanelFrame($$.view.controlFrame() as ReaderNativeControlFrameInput),
      onIntent: $$.view.controlIntent(),
    }).zIndex($$.overlay.sessionLaunch !== undefined ? 8 : 7)
      .hitTestBehavior(HitTestMode.Transparent);

    if ($$.overlay.sessionLaunch !== undefined) {
      ReaderSessionLaunchStage({
        fontScale: $$.actors.viewport.layoutSnapshot().systemFontScale,
        sample: $$.overlay.sessionLaunch.sample,
        sessionState: $$.actors.capsule.sessionLaunchBusinessStatus(),
        desiredPlaying: $$.overlay.sessionLaunch.desiredPlaying,
        countdown: $$.actors.playback.automaticState().remainingSeconds,
        interactionEnabled: !$$.pageTurn.pageTurnInputOwned &&
          $$.overlay.sessionLaunch.ownership === 'stage' &&
          $$.overlay.sessionLaunch.sourceTransfer === 'presenting',
        ownsSourceRegion: $$.overlay.sessionLaunch.ownership === 'stage' ||
          $$.overlay.sessionLaunch.ownership === 'handoffPending',
        material: $$.view.sessionLaunchMaterial(),
        sourceSurfaceColor: readerAppColor('TOK_READ_CARD_EMPHASIS', $$.view.scheme()),
        sourceBorderColor: readerAppColor('TOK_LINE_STRONG', $$.view.scheme()),
        sourceBorderWidth: TOK_BORDER_W,
        themeScheme: $$.view.scheme(),
        sharpSource: {
          generation: $$.overlay.sessionLaunch?.generation ?? 0,
          source: $$.overlay.sessionLaunchControlSource,
          reduceMotion: $$.view.reduceMotion(),
          automatic: {
            status: $$.actors.capsule.sourceAutoStatus,
            speedSeconds: $$.actors.playback.automaticState().speedSeconds,
            timerSummary: formatReaderAutoPageFullTimerSummary($$.actors.playback.automaticConfiguration()),
            timerMinutes: $$.actors.playback.automaticConfiguration().timerMinutes,
            timerSeconds: $$.actors.playback.automaticConfiguration().timerSeconds,
            followHighlight: $$.actors.playback.automaticConfiguration().followHighlight,
          },
          speech: {
            state: $$.actors.capsule.sourceTtsState,
            timerMode: $$.session.ttsTimerMode,
            timerMinutes: $$.session.ttsTimerMinutes,
            timerSeconds: $$.session.ttsTimerSeconds,
            engine: $$.session.ttsEngine,
            language: $$.session.ttsLanguage,
            person: $$.session.ttsPerson,
            voiceOptions: $$.session.ttsVoiceOptions,
            followHighlight: $$.session.ttsFollowHighlight,
          },
        },
        onToggle: (): void => $$.actors.capsule.toggleSessionCapsule(),
      })
        .id('reader-session-launch-fade-owner')
        .opacity($$.overlay.sessionLaunch.sourceTransfer === 'presenting' ? $$.overlay.sessionLaunchStageOpacity : 0)
        .zIndex(8);
    }

    ReaderSourceSwitchOverlay({
      visible: $$.view.sourceSwitchVisible(),
      opacity: $$.overlay.sourceSwitchRevealOpacity,
      theme: $$.chrome.appearanceSnapshot.activeTheme,
      expanded: $$.view.expanded(),
    });

    if ($$.chrome.readerSettingsSnapshot.hideStatusBar !== true) {
      ReaderStatusBarPaper({
        theme: $$.chrome.appearanceSnapshot.activeTheme,
        fallbackColor: readerAppearanceThemeStyle($$.chrome.appearanceSnapshot.activeTheme).paperStart,
        viewportWidth: $$.actors.viewport.layoutSnapshot().viewportWidth,
        viewportHeight: $$.actors.viewport.layoutSnapshot().viewportHeight,
        statusRect: windowMetricsForRevision($$.view.windowMetricsRevision()).statusBarRect,
        expanded: $$.actors.viewport.layoutSnapshot().widthClass === 'expanded',
        overlayTintColor: !$$.chrome.windowControlsPresented && $$.actors.turn.bookmarkPullMounted()
          ? readerBookmarkWellTint(readerThemeDefinition($$.chrome.appearanceSnapshot.activeTheme).scheme === 'day')
          : '',
        overlayOpacity: !$$.chrome.windowControlsPresented && $$.actors.turn.bookmarkPullMounted()
          ? readerBookmarkWellOpacity($$.bookmarkOffsetY)
          : 0,
      }).id('reader-status-bar-underlay').zIndex(10).hitTestBehavior(HitTestMode.None);
    }

    if ($$.actors.pageChrome.shouldShowChapterLoading()) {
      ReaderChapterLoadingState({
        theme: $$.chrome.appearanceSnapshot.activeTheme,
        expanded: $$.view.expanded(),
        chapterTitle: $$.view.loadingTitle(),
        active: $$.view.foreground(),
        reduceMotion: $$.view.reduceMotion(),
        topInset: readerVisualSafeTop(windowMetricsForRevision($$.view.windowMetricsRevision())),
        leftInset: readerInteractiveSafeLeft(windowMetricsForRevision($$.view.windowMetricsRevision())),
        onBack: (): void => {
          if ($$.actors.playback.readerInputIsCurrent()) $$.actors.chapterSession.requestExit();
        },
        onToggleControl: (): void => $$.actors.playback.openControl(),
        onSwitchSource: $$.view.sourceId() !== 'local'
          ? (): void => $$.view.onSwitchSource(sourceSwitchTriggerFocusId($$.view.sourceId(), $$.view.bookId(), 'reader-loading'))
          : undefined,
      }).zIndex(7);
    }

    if ($$.overlay.sessionLaunch === undefined &&
      !$$.actors.playback.controlVisible() && $$.actors.capsule.shouldShowSessionCapsule()) {
      ReaderSessionCapsule({
        type: $$.actors.capsule.sessionCapsuleType(),
        sessionState: $$.actors.capsule.sessionCapsuleState(),
        countdown: $$.actors.capsule.sessionCapsuleCountdown(),
        themeScheme: $$.view.scheme(),
        fontScale: $$.actors.viewport.layoutSnapshot().systemFontScale,
        measurementIdentity: $$.actors.capsule.sessionCapsuleMeasurementIdentity($$.actors.capsule.sessionCapsuleType()),
        interactionEnabled: !$$.pageTurn.pageTurnInputOwned,
        onToggle: (): void => $$.actors.capsule.toggleSessionCapsule(),
        onMeasured: (width: number, height: number, identity: string, type: ReaderSessionCapsuleType): void =>
          $$.actors.capsule.onSessionCapsuleMeasured(identity, type, width, height),
      }).position({ x: $$.actors.capsule.sessionCapsuleLayout().sessionX,
        y: $$.actors.capsule.sessionCapsuleLayout().sessionY }).zIndex(8);
    }

    if ($$.actors.playback.shouldShowSourceSwitchPreparation()) {
      SourceSwitchProgress({
        sourceName: $$.view.sourceName(),
        chapterTitle: $$.actors.pagination.currentChapterMaybe()?.chapterTitle || $$.chrome.chapterTitle,
        statusText: '正在载入章节…',
        reduceMotion: $$.view.reduceMotion(),
        active: $$.view.windowChromeActive(),
        topInset: readerVisualSafeTop(windowMetricsForRevision($$.view.windowMetricsRevision())),
        bottomInset: readerInteractiveSafeBottom(windowMetricsForRevision($$.view.windowMetricsRevision())),
        rollbackBusy: $$.view.sourceSwitchRollingBack(),
        onToggleControl: (): void => $$.actors.playback.openControl(),
        onSwitchSource: $$.view.sourceId() !== 'local'
          ? (): void => $$.view.onSwitchSource(sourceSwitchTriggerFocusId($$.view.sourceId(), $$.view.bookId(), 'reader-recovery'))
          : undefined,
        onRollback: $$.view.sourceSwitchTransaction() !== undefined
          ? (): void => {
              const transactionId = $$.view.sourceSwitchTransaction();
              if (transactionId !== undefined) {
                $$.actors.playback.rollbackSourceSwitch(transactionId, $$.view.sourceSwitchScopeId());
              }
            }
          : undefined,
      }).zIndex(8);
    }

    if ($$.session.phase === 'failed' || $$.view.sourceSwitchFailure().length > 0) {
      ReaderReadingFailureSurface({
        theme: $$.chrome.appearanceSnapshot.activeTheme,
        layout: {
          width: $$.actors.controlGeometry.layout($$.view.windowMetricsRevision()).topBarWidth,
          height: Math.max(120, $$.actors.viewport.layoutSnapshot().contentBottom - $$.actors.viewport.layoutSnapshot().contentTop),
          left: ($$.chrome.viewportWidth - $$.actors.controlGeometry.layout($$.view.windowMetricsRevision()).topBarWidth) / 2,
          top: $$.actors.viewport.layoutSnapshot().contentTop,
        },
        sourceSwitchFailureMessage: $$.view.sourceSwitchFailure(),
        failureHint: $$.overlay.failureHint,
        sourceSwitchScopeId: $$.view.sourceSwitchScopeId(),
        recoveryGeneration: $$.overlay.readerRecoveryView.generation,
        recoveryActionLabel: $$.overlay.readerRecoveryActionLabel,
        rollbackInFlight: $$.view.sourceSwitchRollingBack(),
        rollbackTarget: $$.view.sourceSwitchTransaction() !== undefined
          ? {
              transactionId: $$.view.sourceSwitchTransaction(),
              scopeId: $$.view.sourceSwitchScopeId(),
              selectionToken: $$.view.sourceSwitchScopeId(),
            } as ReaderSourceSwitchRecoveryTarget
          : undefined,
        onRetryFailedSourceSwitch: (scopeId: number): void => $$.view.onRetryFailedSourceSwitch(scopeId),
        onRetryRecovery: (): void => $$.actors.playback.retryReading(),
        onRetryReading: (): void => $$.actors.playback.retryReading(),
        onOpenSettings: (): void => $$.actors.playback.openControl(),
        onDismissSourceSwitchFailure: (scopeId: number): void => $$.view.onDismissSourceSwitchFailure(scopeId),
        onRollbackSourceSwitch: (target: ReaderSourceSwitchRecoveryTarget): void => {
          if (target.transactionId !== undefined) {
            $$.actors.playback.rollbackSourceSwitch(target.transactionId, target.scopeId);
          }
        },
        onSwitchSource: (): void => $$.view.onSwitchSource(),
      }).zIndex(9);
    }

    if ($$.actors.playback.recoveryRequestCurrent() ||
      $$.overlay.readerSettingsRecovery.visible ||
      $$.overlay.appearanceSaveRecovery.visible ||
      $$.overlay.ttsPreferencesRecovery.visible ||
      $$.overlay.ttsConfigurationRecovery.visible ||
      $$.overlay.replaceRecovery.visible) {
      ReaderRecoveryOverlay({
        overlayId: `reader-recovery:${$$.view.sourceId()}:${$$.view.bookId()}`,
        widthVp: $$.actors.controlGeometry.layout($$.view.windowMetricsRevision()).topBarWidth,
        maxHeightVp: $$.actors.playback.recoveryOverlayMaxHeight(),
        leftVp: ($$.chrome.viewportWidth - $$.actors.controlGeometry.layout($$.view.windowMetricsRevision()).topBarWidth) / 2,
        topVp: $$.actors.playback.recoveryOverlayTop(),
        interactionEnabled: $$.actors.playback.recoveryInputIsCurrent(),
        bookmarkRecovery: $$.view.bookmarkRecovery(),
        bookmarkIdentity: $$.view.bookmarkRecovery().presentationId,
        offlineIdentity: $$.view.bookmarkRecovery().presentationId,
        readerNotice: $$.overlay.readerRecoveryView,
        readerNoticeActionLabel: $$.overlay.readerRecoveryActionLabel,
        settingsNotice: $$.overlay.readerSettingsRecovery,
        settingsNoticeBusy: $$.overlay.readerSettingsRecoveryBusy,
        appearanceNotice: $$.overlay.appearanceSaveRecovery,
        appearanceNoticeBusy: $$.overlay.appearanceSaveRecoveryBusy,
        ttsPreferencesNotice: $$.overlay.ttsPreferencesRecovery,
        ttsPreferencesNoticeBusy: $$.overlay.ttsPreferencesRecoveryBusy,
        ttsConfigurationNotice: $$.overlay.ttsConfigurationRecovery,
        replaceNotice: $$.overlay.replaceRecovery,
        replaceNoticeVisible: $$.overlay.replaceRecovery.visible,
        inputCurrent: (): boolean => $$.actors.playback.recoveryInputIsCurrent(),
        bookmarkCurrent: (id: string): boolean => id === $$.view.bookmarkRecovery().presentationId,
        offlineCurrent: (id: string): boolean => id === $$.view.bookmarkRecovery().presentationId,
        onBookmarkAction: (id: string, continuing: boolean): void =>
          $$.actors.playback.reconcileBookmarksRecovery($$.view.bookmarkRecovery().bookmarks.generation, id, continuing),
        onOfflineAction: (_id: string, gen: number, pres: string, continuing: boolean): void =>
          $$.actors.playback.reconcileOfflineRecovery(gen, pres, continuing),
        onReaderNoticeAction: (generation: number): void => {
          if (generation === $$.overlay.readerRecoveryView.generation) $$.actors.playback.retryReading();
        },
        onPreferenceNoticeAction: (domain, generation: number): void => {
          const notice = domain === 'settings' ? $$.overlay.readerSettingsRecovery : $$.overlay.ttsPreferencesRecovery;
          if (generation !== notice.generation) return;
          if (domain === 'settings') $$.actors.viewport.retryReaderSettingsRecovery();
          else $$.actors.playback.retryTtsPreferences();
        },
        onAppearanceNoticeAction: (gen: number): void => $$.actors.viewport.retryAppearanceSaveRecovery(gen),
        onTtsConfigurationNoticeAction: (): void => $$.actors.playback.retryTtsConfigurationRecovery(),
        onReplaceNoticeAction: (gen: number): void => $$.actors.playback.openReplaceRecovery(gen),
      }).zIndex(9);
    }
  }
  .width('100%')
  .height('100%')
  .backgroundColor(readerAppearanceThemeStyle($$.chrome.appearanceSnapshot.activeTheme).paperStart)
  .focusable(true)
  .defaultFocus(true)
  .onTouch((event: TouchEvent): void => $$.actors.controlGeometry.onBackdropTouch(event))
  .onAreaChange((_prev: Area, next: Area): void => {
    const w = typeof next.width === 'number' ? next.width : 0;
    const h = typeof next.height === 'number' ? next.height : 0;
    $$.view.onViewportResize(w, h);
  })
  .onKeyEvent((event: KeyEvent): boolean => $$.view.onKeyEvent(event))
  .id('reader-reading-stage')
  .customProperty(READER_LAYOUT_READING_PAPER, READER_LAYOUT_DEBUG_BUILD ? $$.chrome.appearanceSnapshot.activeTheme : undefined);
}

export interface ReaderBookmarkPaperWellInput {
  paperTop: number;
  offset: number;
  paperColor: string;
  day: boolean;
  theme: string;
  viewportWidth: number;
  viewportHeight: number;
  expanded: boolean;
}

@Builder
export function ReaderBookmarkPaperWell($$: ReaderBookmarkPaperWellInput) {
  Stack({ alignContent: Alignment.TopStart }) {
    if (findReaderTheme($$.theme) !== undefined && $$.viewportWidth > 0 && $$.viewportHeight > 0) {
      ReaderPaperBackground({
        theme: readerThemeDefinition($$.theme).id,
        expanded: $$.expanded,
      })
        .width($$.viewportWidth).height($$.viewportHeight);
    }
  }
    .width('100%').height(readerBookmarkWellHeight($$.paperTop, $$.offset))
    .position({ x: 0, y: 0 })
    .backgroundColor($$.paperColor)
    .clip(true)
    .id('reader-bookmark-paper-base').hitTestBehavior(HitTestMode.None).accessibilityLevel('no');
  Stack()
    .width('100%').height(readerBookmarkWellHeight($$.paperTop, $$.offset))
    .position({ x: 0, y: 0 })
    .backgroundColor(readerBookmarkWellTint($$.day))
    .opacity(readerBookmarkWellOpacity($$.offset))
    .id('reader-bookmark-paper-well').hitTestBehavior(HitTestMode.None).accessibilityLevel('no');
  Stack()
    .width('100%').height(Math.min(12, $$.offset))
    .position({ x: 0, y: $$.paperTop + Math.max(0, $$.offset - 12) })
    .linearGradient({ direction: GradientDirection.Bottom, colors:
      $$.day ?
        [['#002B241D', 0], ['#1F2B241D', 1]] : [['#00000000', 0], ['#6B000000', 1]] })
    .opacity(Math.min(1, $$.offset / 18))
    .id('reader-bookmark-paper-shadow').hitTestBehavior(HitTestMode.None).accessibilityLevel('no');
}

export interface ReaderBookmarkPullFeedbackInput {
  alpha: number;
  text: string;
  ink: string;
  offset: number;
  paperTop: number;
  hintTopInset?: number;
}

@Builder
export function ReaderBookmarkPullFeedback($$: ReaderBookmarkPullFeedbackInput) {
  Column() {
    Text($$.text)
      .fontFamily(MESSAGE_META.fontFamily).fontWeight(MESSAGE_META.fontWeight)
      .fontSize(MESSAGE_META.fontSizeFp).lineHeight(readerLineHeightFp(MESSAGE_META.lineHeightFp, MESSAGE_META.fontSizeFp))
      .fontColor($$.ink)
      .textAlign(TextAlign.Center).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
      .constraintSize({ maxWidth: '100%' })
      .opacity($$.alpha);
  }
  .width('100%').height($$.offset)
  .padding({ top: Math.min($$.hintTopInset ?? 0, Math.max(0, $$.offset - 20)), left: 16, right: 16 })
  .justifyContent(FlexAlign.Center).alignItems(HorizontalAlign.Center).clip(true)
  .position({ x: 0, y: $$.paperTop })
  .id('reader-bookmark-pull-feedback').hitTestBehavior(HitTestMode.None);
}

export interface ReaderBookmarkQuietFeedbackInput {
  text: string;
  ink: string;
  width: number;
  height: number;
  x: number;
  y: number;
  alpha: number;
}

@Builder
export function ReaderBookmarkQuietFeedback($$: ReaderBookmarkQuietFeedbackInput) {
  Row() {
    Text($$.text)
      .fontFamily(MESSAGE_META.fontFamily).fontWeight(MESSAGE_META.fontWeight)
      .fontSize(MESSAGE_META.fontSizeFp).lineHeight(readerLineHeightFp(MESSAGE_META.lineHeightFp, MESSAGE_META.fontSizeFp))
      .fontColor($$.ink)
      .textAlign(TextAlign.Center).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
  }
    .width($$.width).height($$.height).justifyContent(FlexAlign.Center)
    .position({ x: $$.x, y: $$.y })
    .opacity($$.alpha)
    .accessibilityLevel($$.alpha > 0 ? 'auto' : 'no-hide-descendants')
    .clip(true).zIndex(9).hitTestBehavior(HitTestMode.None);
}

export interface ReaderBookmarkCornerFeedbackInput {
  readonly paperWell: boolean;
  readonly visible: boolean;
  readonly continuous: boolean;
  readonly reducedMotion: boolean;
  readonly revision: number;
  readonly host: ReaderPageTurnController;
}

@Builder
export function ReaderBookmarkCornerFeedback($$: ReaderBookmarkCornerFeedbackInput) {
  if (!$$.paperWell && $$.visible && $$.continuous) {
    // Paged slots own their own ribbons; the continuous List uses this marker.
    ReaderPageBookmarkRibbon({
      x: $$.host.bookmarkSpineRibbonX(),
      paperTop: $$.host.bookmarkPullPaperTop(),
      stretchY: $$.host.bookmarkContinuousMarkerFrame($$.revision).stretchY,
      latchScaleY: $$.host.bookmarkRibbonLatchScale(),
      offsetY: $$.host.bookmarkContinuousMarkerFrame($$.revision).y,
      fillHeight: $$.host.bookmarkContinuousMarkerFrame($$.revision).fillHeight,
      alpha: $$.host.bookmarkContinuousMarkerFrame($$.revision).opacity,
      bookmarked: $$.host.bookmarkFeedbackFilled(),
      night: $$.host.bookmarkMarkerNight(),
    });
  }
  if ($$.paperWell && $$.visible && !$$.host.bookmarkUnavailableCurrent($$.revision)) {
    ReaderBookmarkPullFeedback({
      alpha: $$.host.bookmarkHintAlpha($$.revision),
      text: $$.host.bookmarkHintLabel(),
      ink: $$.host.bookmarkPullHintInk(),
      offset: $$.host.bookmarkPullOffset(),
      paperTop: $$.host.bookmarkPullPaperTop(),
      hintTopInset: $$.host.bookmarkPullHintTopInset(),
    });
  }
  // Reduced-motion alpha interpolation needs this node to remain mounted.
  if (!$$.paperWell && $$.visible && ($$.reducedMotion || $$.host.bookmarkUnavailableCurrent($$.revision))) {
    ReaderBookmarkQuietFeedback({
      text: $$.host.bookmarkQuietHintText($$.revision),
      ink: $$.host.bookmarkFeedbackTheme().chromeMeta,
      width: $$.host.bookmarkHintGeometry().bookmarkHintWidth,
      height: $$.host.bookmarkHintGeometry().bookmarkHintHeight,
      x: $$.host.bookmarkHintGeometry().bookmarkHintX,
      y: $$.host.bookmarkHintGeometry().bookmarkHintY,
      alpha: $$.host.bookmarkHintAlpha($$.revision),
    });
  }
}
