import { readerTtsFollowActive } from './ReaderTtsPageFollow';
import { SourceSwitchProgress } from '../../source/ui/SourceSwitchProgress';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import type { ReaderCustomSurfacePaint } from '../../../common/HarmonyCapabilityPolicy';
import { sourceSwitchTriggerFocusId } from '../../../common/SourceSwitchSurfaceLifecycle';
import { MESSAGE_META } from '../../../ui/foundation/ReaderMessageStyle';
import { readerMotionReducedFadeParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { findReaderTheme, readerThemeDefinition } from '../../../ui/foundation/ReaderThemeRegistry';
import { READER_LAYOUT_DEBUG_BUILD, READER_LAYOUT_READING_PAPER } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import { readerLineHeightFp } from '../../../ui/foundation/ReaderTypography';
import {
  readerInteractiveSafeBottom,
  readerInteractiveSafeLeft,
  readerStableInteractiveSafeTop,
  readerVisualSafeTop,
  type ReaderWindowMetricsSnapshot,
} from '../../../ui/foundation/ReaderWindowMetrics';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { ReaderAppearanceTheme } from '../application/ReaderAppearanceState';
import type { ReaderQuoteCardAction } from '../application/ReaderShareActions';
import { ReaderSmartGestureShortcut } from '../application/ReadingPlatformBridge';
import {
  EMPTY_READING_DIRECTORY_RECOVERY,
  type ReadingDirectoryRecovery,
} from '../presentation/ReadingDirectoryRecovery';
import {
  readerBookmarkWellHeight,
  readerBookmarkWellOpacity,
  readerBookmarkWellTint,
} from '../presentation/ReaderBookmarkProjection';
import type { ReaderPageChromeSnapshot } from '../presentation/ReaderPageChromeModel';
import { readerStatusBarTemporarilyVisible } from '../presentation/ReaderPagePresentationModels';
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
} from './ReaderControlDirectoryHost';
import {
  READER_SESSION_CAPSULE_MIN_TARGET_HEIGHT,
  readerEffectiveHideStatusBar,
} from './ReaderPageChromeLayout';
import type {
  ReaderControlBackdropTouchSample,
  ReaderControlGeometryHost,
} from './ReaderControlLayout';
import { readerControlHostVisible, type ReaderControlIntentHandler } from '../presentation/ReaderControlState';
import {
  ReaderContinuousReadingStage,
  type ReaderContinuousRenderFrame,
} from './ReaderContinuousReadingStage';
import type { ReaderDynamicHighlightRect } from './ReaderDynamicHighlight';
import { ReaderFacingChapterColumn } from './ReaderFacingChapter';
import { ReaderPageChrome } from './ReaderPageChrome';
import { ReaderPageInteractionLayer } from './ReaderPageInteractionLayer';
import {
  readerRenderStageKind,
  type ReaderPageGestureState,
  type ReaderPageTapIntent,
  type ReaderPageTurnDirection,
  type ReaderPageTurnOutcome,
} from './ReaderPageGestureState';
import { ReaderPageTurnStage, type ReaderPageTurnRenderPage } from './ReaderPageTurnStage';
import { ReaderReadingFailureSurface, type ReaderSourceSwitchRecoveryTarget } from './ReaderReadingFailureSurface';
import { ReaderRecoveryOverlay } from './ReaderRecoveryOverlay';
import { ReaderSessionCapsule, ReaderSessionCapsuleFrame } from './ReaderSessionCapsule';
import {
  readerSessionCapsuleColor,
  type ReaderSessionCapsuleSnapshot,
  type ReaderSessionCapsuleType,
} from './ReaderSessionCapsuleModel';
import { ReaderSessionLaunchStage } from './ReaderSessionLaunchStage';
import { ReaderStatusBarPaper } from './ReaderStatusBarPaper';
import type { ReaderAuxiliarySessionHost } from './ReaderAuxiliarySessionHost';
import type { ReaderChapterSessionController } from './ReaderChapterSessionController';
import type { ReaderPageChromeAndContinuousController } from './ReaderPageChromeAndContinuousController';
import type { ReaderPageTurnController } from './ReaderPageTurnController';
import type { ReaderPlaybackAndControlController } from './ReaderPlaybackAndControlController';
import type { ReaderViewportAndPrefsController } from './ReaderViewportAndPrefsController';
import {
  ReadingChromeState,
  ReadingOverlayState,
  ReadingPageTurnState,
  ReadingSessionState,
} from './ReadingRenderState';
import type { ReaderControlDirectoryInputs } from './ReadingSessionContext';

export interface ReaderMountedReadingSceneActors {
  readonly turn: ReaderPageTurnController;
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
  readonly resources: ReaderControlDirectoryInputs;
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
  readonly chapterSelectionToken: () => number;
  readonly inputRevision: () => number;
  readonly onRenderStageAttached: (token?: object) => void;
  readonly onRenderStageDetached: (token?: object) => void;
  readonly textSelectionAllowed: () => boolean;
  readonly quoteCard: ReaderQuoteCardAction;
  readonly selectionActivity: (owner: string, active: boolean) => void;
  readonly clearTextSelection: () => void;
  readonly controlIntent: ReaderControlIntentHandler;
  readonly onSwitchSource: (focusId?: string) => void;
  readonly onDismissSourceSwitchFailure: (scope: number) => void;
  readonly onRetryFailedSourceSwitch: (scope: number) => void;
  readonly smartGesturesEnabled: () => boolean;
  readonly onToggleSessionCapsule: () => void;
  readonly onSessionLaunchProxyReady: (generation: number, width: number, height: number) => void;
  readonly currentPage: () => ReaderPageTurnRenderPage;
  readonly preparedPage: (direction: ReaderPageTurnDirection) => ReaderPageTurnRenderPage | undefined;
  readonly onViewportResize: (width: number, height: number) => void;
  readonly onKeyEvent: (event: KeyEvent) => boolean;
}

function windowMetricsForRevision(_revision: number): ReaderWindowMetricsSnapshot {
  return ReaderWindowCoordinator.metrics();
}

/** Mounted reading paper keeping the stage, controls, input overlay and status chrome together. */
@Component
export struct ReaderMountedReadingScene {
  @ObjectLink chrome: ReadingChromeState;
  @ObjectLink pageTurn: ReadingPageTurnState;
  @ObjectLink overlayState: ReadingOverlayState;
  @ObjectLink session: ReadingSessionState;
  actors?: ReaderMountedReadingSceneActors = undefined;
  view?: ReaderMountedReadingSceneView = undefined;
  @StorageProp('readerAppForeground') private appForeground: boolean = true;
  @StorageProp('readerAppScheme') private appScheme: string = 'day';
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;
  @Prop expandedLayout: boolean = false;
  @Prop windowChromeActive: boolean = false;
  @Prop reduceMotion: boolean = false;
  @Prop sourceId: string = '';
  @Prop bookId: string = '';
  @Prop sourceName: string = '';
  @Prop bookTitle: string = '';
  @Prop sourceSwitchTransactionId: string | undefined = undefined;
  @Prop sourceSwitchScopeId: number = 0;
  @Prop sourceSwitchFailureMessage: string = '';
  @Prop sourceSwitchRollbackInFlight: boolean = false;
  @Prop sourceSwitchVisible: boolean = false;
  @Prop controlObscured: boolean = false;
  @Prop interactionBlocked: boolean = false;
  @Prop totalChapters: number = 0;
  @Prop directoryEntries: LocalReadingTocEntry[] = [];
  @Prop bookmarkLoadMessage: string = '';
  @Prop bookmarkRecovery: ReadingDirectoryRecovery = EMPTY_READING_DIRECTORY_RECOVERY;
  @Prop offlineBookOperationActive: boolean = false;
  @Prop chapterStartBookmarkCreationEnabled: boolean = false;

  private isContinuousActive(): boolean {
    return readerRenderStageKind(this.chrome.readerSettingsSnapshot.navigationMode, this.hasContinuousContent()) === 'continuous';
  }

  @Builder private renderStageContent() {
    if (this.isContinuousActive()) {
      this.continuousReadingPaint();
    } else {
      this.pagedReadingPaint();
    }
  }

  private effectiveStatusBarVisible(): boolean {
    return !readerEffectiveHideStatusBar(
      this.chrome.readerSettingsSnapshot.hideStatusBar,
      readerStatusBarTemporarilyVisible({
        controlSession: this.chrome.controlSession,
        sessionControlClosing: this.chrome.sessionControlClosing,
        launchRenderWorkBlocked: this.overlayState.launchRenderWorkBlocked(),
        windowControlsPresented: this.chrome.windowControlsPresented,
      }),
    );
  }

  private hasContinuousContent(): boolean {
    void this.pageTurn.continuousRenderRevision;
    return this.view!.resources.renderState.published.continuousRenderContent;
  }

  private showChapterLoading(): boolean {
    void this.pageTurn.chapterPresentationRevision;
    void this.session.loadingChapterIndex;
    void this.session.phase;
    return this.actors!.pageChrome.shouldShowChapterLoading();
  }

  private switchSourceFocusId(): string | undefined {
    return this.sourceId !== 'local'
      ? sourceSwitchTriggerFocusId(this.sourceId, this.bookId, 'reader-recovery')
      : undefined;
  }

  private showSourceSwitchPreparation(): boolean {
    void this.session.phase;
    void this.sourceSwitchTransactionId;
    void this.sourceSwitchRollbackInFlight;
    return this.actors!.playback.shouldShowSourceSwitchPreparation();
  }

  private readingPageInteractionEnabled(): boolean {
    void this.appForeground;
    void this.windowChromeActive;
    void this.interactionBlocked;
    void this.controlObscured;
    void this.session.mounted;
    void this.session.exitRequested;
    void this.overlayState.readerRecoveryRequested;
    void readerControlHostVisible(this.chrome.controlSession);
    return this.actors!.playback.isReaderPageInteractionEnabled();
  }

  private recoveryOverlayInputEnabled(): boolean {
    void this.appForeground;
    void this.windowChromeActive;
    void this.interactionBlocked;
    void this.controlObscured;
    void this.session.mounted;
    void this.session.exitRequested;
    void this.sourceSwitchVisible;
    return this.actors!.playback.recoveryInputIsCurrent();
  }

  private syncControlFrame(): number {
    void this.appScheme;
    void this.metricsRevision;
    void this.appForeground;
    void this.windowChromeActive;
    void this.reduceMotion;
    void this.controlObscured;
    void this.interactionBlocked;
    void this.totalChapters;
    void this.directoryEntries.length;
    void this.sourceId;
    void this.bookId;
    void this.sourceName;
    void this.bookTitle;
    void this.bookmarkLoadMessage;
    void this.bookmarkRecovery.bookmarks.generation;
    void this.bookmarkRecovery.offline.generation;
    void this.offlineBookOperationActive;
    void this.chapterStartBookmarkCreationEnabled;
    void this.chrome.controlSession;
    void this.chrome.controlOpenRevision;
    void this.chrome.controlDirectoryEntriesRevision;
    void this.chrome.tocEntries.length;
    void this.chrome.chapterTitle;
    void this.chrome.controlTemporaryLayerPresented;
    void this.chrome.dismissControlTemporaryRevision;
    void this.chrome.retireControlTemporaryRevision;
    void this.chrome.quickSearchQuery;
    void this.chrome.quickSearchRevision;
    void this.chrome.controlReplaceState;
    void this.chrome.controlBookmarkLoadFailed;
    void this.chrome.brightnessPercent;
    void this.chrome.brightnessRevision;
    void this.chrome.appearanceSnapshot;
    void this.chrome.chineseConversionMode;
    void this.chrome.readerSettingsSnapshot;
    void this.pageTurn.bookTurnRuntimeFailed;
    void this.pageTurn.pageTurnSettlementActive;
    void this.pageTurn.bookmarkPresentationRevision;
    void this.pageTurn.chapterPresentationRevision;
    void this.pageTurn.pageTurnRenderRevision;
    void this.overlayState.sessionLaunch;
    void this.overlayState.ttsConfigurationRecovery;
    void this.overlayState.ttsConfigurationLoading;
    void this.overlayState.ttsConfigurationLoadFailed;
    void this.overlayState.ttsConfigurationNotice;
    void this.session.phase;
    void this.session.loadingChapterIndex;
    void this.session.mounted;
    void this.session.exitRequested;
    void this.session.entryCatalogLoading;
    void this.session.entryCatalogLoadFailed;
    void this.session.contentMetrics;
    void this.session.autoPageRevision;
    void this.session.autoPageStatus;
    void this.session.autoPageRemainingSeconds;
    void this.session.ttsState;
    void this.session.ttsTimerMode;
    void this.session.ttsTimerMinutes;
    void this.session.ttsTimerSeconds;
    void this.session.ttsEngine;
    void this.session.ttsLanguage;
    void this.session.ttsPerson;
    void this.session.ttsVoiceOptions;
    void this.session.ttsFollowHighlight;
    void this.session.ttsPauseOnInterruption;
    void this.session.ttsAllowMixing;
    void this.session.ttsBackgroundPlayback;
    void this.session.ttsKeepScreenOn;
    void this.session.ttsFailurePolicy;
    void this.session.ttsHttpEngines;
    return this.actors!.controlDirectory.syncPanelFrame(this.view!.resources);
  }

  private presentedSessionCapsule(): ReaderSessionCapsuleSnapshot | undefined {
    void this.session.mounted;
    void this.session.exitRequested;
    void this.session.phase;
    void this.session.autoPageStatus;
    void this.session.autoPageRemainingSeconds;
    void this.session.autoPageRevision;
    void this.session.ttsState;
    void this.pageTurn.pageTurnSettlementActive;
    void this.controlObscured;
    void this.interactionBlocked;
    void this.chrome.controlSession;
    return this.actors!.capsule.presentedSessionCapsule();
  }

  @Builder
  private standingSessionCapsule() {
    ReaderSessionCapsule({
      type: this.presentedSessionCapsule()!.type,
      sessionState: this.presentedSessionCapsule()!.sessionState,
      countdown: this.presentedSessionCapsule()!.countdown,
      themeScheme: this.view!.scheme(),
      fontScale: this.actors!.viewport.layoutSnapshot().systemFontScale,
      measurementIdentity: this.actors!.capsule.sessionCapsuleMeasurementIdentity(this.presentedSessionCapsule()!.type),
      interactionEnabled: !this.pageTurn.pageTurnInputOwned,
      onToggle: (): void => this.view!.onToggleSessionCapsule(),
      onMeasured: (width: number, height: number, identity: string, type: ReaderSessionCapsuleType): void =>
        this.actors!.capsule.onSessionCapsuleMeasured(identity, type, width, height),
    }).position({ x: this.actors!.capsule.sessionCapsuleLayout().sessionX,
      y: this.actors!.capsule.sessionCapsuleLayout().sessionY }).zIndex(8);
  }

  @Builder
  private ttsReturnToPositionButton() {
    Row() {
      Button({ type: ButtonType.Normal, stateEffect: false }) {
        Text('回到朗读位置')
          .fontSize(12)
          .fontWeight(FontWeight.Medium)
          .fontColor(readerSessionCapsuleColor('ink', this.view!.scheme()))
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .padding({ left: 12, right: 12, top: 6, bottom: 6 })
          .borderRadius(14)
          .attributeModifier(new ReaderSessionCapsuleFrame(
            this.view!.scheme(), '', '', '',
            windowMetricsForRevision(this.metricsRevision).densityPixels,
            false,
            this.view!.sessionLaunchMaterial(),
            14,
          ))
      }
      .id('reader-tts-return-to-position')
      .padding(0)
      .height(READER_SESSION_CAPSULE_MIN_TARGET_HEIGHT)
      .backgroundColor(Color.Transparent)
      .hitTestBehavior(!this.pageTurn.pageTurnInputOwned ? HitTestMode.Block : HitTestMode.None)
      .enabled(!this.pageTurn.pageTurnInputOwned)
      .accessibilityText('回到朗读位置')
      .onTouch((event: TouchEvent): void => {
        event.stopPropagation();
      })
      .onClick((): void => {
        this.actors!.playback.returnToTtsPosition();
      })
    }
    .width('100%')
    .padding({
      left: Math.max(16, windowMetricsForRevision(this.metricsRevision).gestureInsets.left),
      right: Math.max(16, windowMetricsForRevision(this.metricsRevision).gestureInsets.right),
    })
    .justifyContent(FlexAlign.End)
    .hitTestBehavior(HitTestMode.None)
    .position({
      x: 0,
      y: Math.max(
        readerVisualSafeTop(windowMetricsForRevision(this.metricsRevision)) + 8,
        this.actors!.capsule.sessionCapsuleLayout().sessionY - READER_SESSION_CAPSULE_MIN_TARGET_HEIGHT - 8,
      ),
    })
    .zIndex(8);
  }

  @Builder
  private sourceSwitchOverlay() {
    if (this.sourceSwitchVisible || this.overlayState.sourceSwitchRevealOpacity > 0) {
      // Keep the wash above page content without changing pagination or snapshots.
      ReaderPaperBackground({
        theme: this.chrome.appearanceSnapshot.activeTheme,
        expanded: this.expandedLayout,
        synchronousImages: true,
      })
        .width('100%').height('100%').opacity(this.overlayState.sourceSwitchRevealOpacity)
        .hitTestBehavior(HitTestMode.None).accessibilityLevel('no');
    }
  }

  @Builder
  private continuousReadingPaint() {
    ReaderContinuousReadingStage({
      inputRevision: this.pageTurn.pageTurnInputRevision,
      inputCurrent: (revision: number): boolean =>
        revision === this.view!.inputRevision() &&
        this.actors!.playback.isReaderPageInteractionEnabled(),
      onInputLost: (revision: number): void => {
        if (revision === this.view!.inputRevision()) this.actors!.turn.retirePointer();
      },
      contentRevision: this.pageTurn.continuousRenderRevision,
      frameProvider: (): ReaderContinuousRenderFrame => this.actors!.pageChrome.continuousRenderFrame(),
      onProgrammaticScrollReady: (begin: (() => void) | undefined, mountToken?: object): void => {
        this.actors!.pageChrome.bindContinuousProgrammaticScroll(begin, mountToken);
      },
      onScrollerReady: (scroller: Scroller | undefined, mountToken?: object): void => {
        this.actors!.pageChrome.bindContinuousScroller(scroller, mountToken);
      },
      onAnchorSamplerReady: (sample: (() => void) | undefined, mountToken?: object): void => {
        this.actors!.viewport.bindContinuousAnchorSampler(sample, mountToken);
      },
      layout: this.actors!.viewport.layoutSnapshot(),
      appearance: this.actors!.viewport.appearanceSnapshot(),
      interactionEnabled:
        this.session.phase !== 'failed' &&
        this.sourceSwitchFailureMessage.length === 0 &&
        !this.showChapterLoading() &&
        !this.showSourceSwitchPreparation() &&
        this.readingPageInteractionEnabled(),
      ttsHighlightStart: this.session.ttsFollowHighlight
        ? this.actors!.pageChrome.continuousTtsHighlight(this.session.ttsState.utteranceGeneration)?.start : undefined,
      ttsHighlightEnd: this.session.ttsFollowHighlight
        ? this.actors!.pageChrome.continuousTtsHighlight(this.session.ttsState.utteranceGeneration)?.end : undefined,
      autoPageHighlightStart: this.actors!.playback.autoPageHighlightFragment()?.startScalar,
      autoPageHighlightEnd: this.actors!.playback.autoPageHighlightFragment()?.endScalar,
      longPressSelectText: this.view!.textSelectionAllowed(),
      textSelectionActive: this.pageTurn.textSelectionActive,
      clearTextSelectionRevision: this.pageTurn.clearTextSelectionRevision,
      selectionInputCurrent: (): boolean => this.view!.textSelectionAllowed(),
      quoteCardAction: this.view!.quoteCard,
      onSelectionActivity: this.view!.selectionActivity,
      onClearTextSelection: this.view!.clearTextSelection,
      onVisibleRangeChanged: (start: number, end: number, progress: number): void => {
        this.actors!.pageChrome.onContinuousVisibleRangeChanged(start, end, progress);
        this.actors!.playback.onSourceSwitchPagePresented(this.pageTurn.continuousRenderRevision, true);
      },
      onScrollStopped: (): void => this.actors!.pageChrome.onContinuousScrollStopped(),
      onReachStart: (): void => this.actors!.pageChrome.onContinuousReachStart(),
      onReachEnd: (): void => this.actors!.pageChrome.onContinuousReachEnd(),
      onViewportLayout: (revision: number): void => this.actors!.pageChrome.onContinuousViewportLayout(revision),
      onBoundaryDrag: (direction: 'previous' | 'next'): void => this.actors!.pageChrome.onContinuousBoundaryDrag(direction),
      onTurn: (direction: ReaderPageTurnDirection): ReaderPageTurnOutcome => this.actors!.turn.request(direction),
      onOpenControl: (): void => this.actors!.playback.openControl(),
      onManualInteraction: (): void => this.actors!.pageChrome.onContinuousManualInteraction(),
      onPointerStart: (pointerId: number): boolean => this.actors!.turn.acquirePointer(pointerId),
      onPointerEnd: (pointerId: number): void => this.actors!.turn.releasePointer(pointerId),
    });
  }

  @Builder
  private pagedReadingPaint() {
    ReaderPageTurnStage({
      contentRevision: this.pageTurn.pageTurnRenderRevision,
      bookmarkPresentationRevision: this.pageTurn.bookmarkPresentationRevision,
      currentPageProvider: (): ReaderPageTurnRenderPage => this.view!.currentPage(),
      currentPageSlot: this.pageTurn.pageTurnCurrentSlot,
      currentPageSnapshotId: this.actors!.turn.usesBookTurnSimulation() ? READER_BOOK_TURN_CURRENT_PAGE_SNAPSHOT_ID : '',
      previousPageProvider: (): ReaderPageTurnRenderPage | undefined => this.view!.preparedPage('previous'),
      nextPageProvider: (): ReaderPageTurnRenderPage | undefined => this.view!.preparedPage('next'),
      pageTurnStyle: this.actors!.turn.effectivePageTurnStyle(),
      turnDirection: this.pageTurn.pageTurnDirection,
      offsetX: this.pageTurn.pageTurnOffsetX,
      viewportWidth: this.actors!.viewport.viewportWidth(),
      layout: this.actors!.viewport.layoutSnapshot(),
      appearance: this.actors!.viewport.appearanceSnapshot(),
      topInfoMovesWithPage: true,
      bookmarkMode: this.actors!.turn.bookmarkFeedbackMode(this.pageTurn.pageTurnRenderRevision),
      bookmarkOpacity: this.actors!.turn.bookmarkFeedbackOpacity(),
      bookmarkRibbon: this.actors!.turn.bookmarkRibbonFrame(this.pageTurn.pageTurnRenderRevision),
      bookmarkRibbonHidden: this.actors!.turn.bookmarkPullMounted(),
      bookmarkPullActive: this.actors!.turn.bookmarkPullMounted(),
      ttsHighlightStart: this.session.ttsFollowHighlight && readerTtsFollowActive(this.session.ttsState) ? this.session.ttsState.charStart : undefined,
      ttsHighlightEnd: this.session.ttsFollowHighlight && readerTtsFollowActive(this.session.ttsState) ? this.session.ttsState.charEnd : undefined,
      autoPageHighlightStart: this.actors!.playback.autoPageHighlightFragment()?.startScalar,
      autoPageHighlightEnd: this.actors!.playback.autoPageHighlightFragment()?.endScalar,
      longPressSelectText: this.view!.textSelectionAllowed(),
      clearTextSelectionRevision: this.pageTurn.clearTextSelectionRevision,
      selectionInputCurrent: (): boolean => this.view!.textSelectionAllowed(),
      quoteCardAction: this.view!.quoteCard,
      onSelectionActivity: this.view!.selectionActivity,
      translateY: this.pageTurn.bookmarkPageOffsetY,
      bookmarkPaperTop: this.actors!.turn.bookmarkPullMounted() ? this.actors!.turn.bookmarkPullPaperTop() : undefined,
      onCurrentPagePresented: (revision: number): void => {
        this.actors!.turn.bridge.onFrameScheduled(revision);
        this.actors!.playback.onPagedChapterPresented(revision);
        this.actors!.playback.onSourceSwitchPagePresented(revision, false);
      },
      onCurrentPageContentReady: (revision: number): void => {
        this.actors!.turn.bridge.onContentReady(revision);
      },
      onDynamicHighlights: (identity: string, rects: ReaderDynamicHighlightRect[]): void => {
        this.actors!.turn.updateDynamicHighlights(identity, rects);
      },
    });
    if (this.actors!.turn.bookmarkPullMounted() &&
      !this.actors!.playback.controlVisible() && !this.controlObscured) {
      ReaderPageBookmarkRibbon({
        x: this.actors!.turn.bookmarkSpineRibbonX(),
        paperTop: this.actors!.turn.bookmarkPullPaperTop(),
        stretchY: this.actors!.turn.bookmarkSpineRibbonFrame(this.pageTurn.bookmarkPresentationRevision).stretchY,
        latchScaleY: this.actors!.turn.bookmarkRibbonLatchScale(),
        offsetY: this.actors!.turn.bookmarkSpineRibbonFrame(this.pageTurn.bookmarkPresentationRevision).y,
        fillHeight: this.actors!.turn.bookmarkSpineRibbonFrame(this.pageTurn.bookmarkPresentationRevision).fillHeight,
        alpha: this.actors!.turn.bookmarkSpineRibbonFrame(this.pageTurn.bookmarkPresentationRevision).opacity,
        bookmarked: this.actors!.turn.bookmarkFeedbackFilled(),
        night: this.actors!.turn.bookmarkMarkerNight(),
      });
    }
    if (this.actors!.turn.shouldMountBookTurnSurface()) {
      ReaderBookTurnSurface({
        componentId: this.view!.bookTurnSurfaceId,
        surfaceOpacity: this.actors!.turn.usesBookTurnSimulation() ? this.pageTurn.bookTurnSurfaceOpacity : 0,
        onSurfaceLoaded: (): void => this.actors!.turn.surfaceLoaded(),
      });
    }
  }

  @Builder
  private mountedReadingGestures() {
    ReaderPageInteractionLayer({
      inputRevision: this.pageTurn.pageTurnInputRevision,
      inputCurrent: (revision: number): boolean =>
        revision === this.view!.inputRevision() &&
        this.actors!.playback.isReaderPageInteractionEnabled(),
      onInputLost: (revision: number): void => {
        if (revision === this.view!.inputRevision()) this.actors!.turn.retirePointer();
      },
      onRegrab: (
        width: number,
        height: number,
        x: number,
        y: number,
        time: number,
        direction: ReaderPageTurnDirection,
      ): ReaderPageGestureState | undefined => this.actors!.turn.regrab(width, height, x, y, time, direction),
      readinessRevision: this.pageTurn.pageTurnReadinessRevision + this.pageTurn.pageTurnRenderRevision,
      onPreparationNeeded: (direction: ReaderPageTurnDirection): void => this.actors!.turn.prepareHeldDirection(direction),
      interactionEnabled: !this.pageTurn.textSelectionActive &&
        this.session.phase !== 'failed' &&
        this.sourceSwitchFailureMessage.length === 0 &&
        !this.showChapterLoading() &&
        !this.showSourceSwitchPreparation() &&
        (this.chrome.readerSettingsSnapshot.navigationMode === 'paged' || !this.hasContinuousContent()) &&
        this.readingPageInteractionEnabled(),
      tapOnly: this.actors!.turn.tapOnlyInput(),
      currentTapOnly: (): boolean => this.actors!.turn.tapOnlyInput(),
      viewportWidth: this.chrome.viewportWidth,
      viewportHeight: this.chrome.viewportHeight,
      allowTextSelection: this.view!.textSelectionAllowed(),
      textSelectionActive: this.pageTurn.textSelectionActive,
      selectionClearCurrent: (): boolean =>
        this.pageTurn.textSelectionActive &&
        this.session.phase !== 'failed' &&
        this.sourceSwitchFailureMessage.length === 0 &&
        !this.showChapterLoading() &&
        !this.showSourceSwitchPreparation() &&
        (this.chrome.readerSettingsSnapshot.navigationMode === 'paged' || !this.hasContinuousContent()) &&
        this.readingPageInteractionEnabled(),
      onClearTextSelection: this.view!.clearTextSelection,
      systemGestureLeftInset: this.actors!.viewport.readerSystemGestureLeftInset(),
      systemGestureRightInset: this.actors!.viewport.readerSystemGestureRightInset(),
      systemGestureBottomInset: this.actors!.viewport.readerSystemGestureBottomInset(),
      onTurn: (direction: ReaderPageTurnDirection): ReaderPageTurnOutcome => this.actors!.turn.request(direction),
      canStartTurn: (direction: ReaderPageTurnDirection): boolean => this.actors!.turn.canStart(direction),
      canStartBookmark: (): boolean => this.actors!.turn.canStartBookmarkGesture(),
      onBookmarkStateChange: (state: ReaderPageGestureState): void => this.actors!.turn.updateBookmarkGesture(state),
      onBookmarkRelease: (changed: boolean): void => this.actors!.turn.releaseBookmarkGesture(changed),
      onBookmarkUnavailable: (reason: 'busy' | 'unavailable'): void => this.actors!.turn.gestureUnavailable(reason),
      onOpenControl: (): void => this.actors!.playback.openControl(),
      onManualInteraction: (): void => this.actors!.playback.manualInteraction(),
      onPointerStart: (pointer: number): boolean => this.actors!.turn.acquirePointer(pointer),
      onPointerEnd: (pointer: number): void => this.actors!.turn.releasePointer(pointer),
      onDeferredSegmentStart: (): boolean => this.actors!.turn.reserveDeferred(),
      onDeferredSegmentResolve: (intent: ReaderPageTapIntent | undefined): void => this.actors!.turn.resolveDeferred(intent),
      onDeferredSegmentPromote: (): void => this.actors!.turn.promoteDeferred(),
      onGestureStateChange: (state: ReaderPageGestureState): void => this.actors!.turn.gestureChanged(state),
    });
  }

  private pinnedChromeSnapshot(): ReaderPageChromeSnapshot {
    return this.isContinuousActive()
      ? this.actors!.pageChrome.continuousSnapshot(this.pageTurn.continuousRenderRevision,
        this.actors!.pageChrome.continuousVisibleScalar(), 0, this.chrome.continuousChromeProgressText)
      : this.actors!.pageChrome.currentBodyChrome();
  }

  @Builder
  private pinnedChrome() {
    ReaderPageChrome({
      isSessionOverlay: this.overlayState.launchChromeOverlayActive(),
      topStartText: this.pinnedChromeSnapshot().topStartText,
      topEndText: this.chrome.pageChromeClockText,
      batteryPercent: this.chrome.pageChromeBatteryPercent,
      bottomStartText: this.pinnedChromeSnapshot().bottomStartText,
      bottomEndText: this.pinnedChromeSnapshot().bottomEndText,
      sessionVisible: this.overlayState.launchChromeOverlayActive() || this.pinnedChromeSnapshot().sessionVisible,
      sessionWidth: this.overlayState.launchChromeOverlayActive() && this.overlayState.sessionLaunchFooterCapsuleWidth > 0
        ? this.overlayState.sessionLaunchFooterCapsuleWidth
        : this.pinnedChromeSnapshot().sessionWidth,
      sessionHeight: this.overlayState.launchChromeOverlayActive() && this.overlayState.sessionLaunchFooterCapsuleHeight > 0
        ? this.overlayState.sessionLaunchFooterCapsuleHeight
        : this.pinnedChromeSnapshot().sessionHeight,
      layout: this.actors!.viewport.layoutSnapshot(),
      appearance: this.actors!.viewport.appearanceSnapshot(),
      incomingOpacity: 1,
      footerOpacity: this.overlayState.sessionLaunchFooterOpacity,
      footerTranslateX: this.overlayState.sessionLaunchFooterOffset,
      sessionExitProgress: this.overlayState.sessionLaunchFooterExitProgress,
    })
      .opacity(1)
      .zIndex(this.overlayState.launchChromeOverlayActive() ? 8 : 1)
      .hitTestBehavior(HitTestMode.None)
      .transition(this.reduceMotion
        ? TransitionEffect.asymmetric(
            TransitionEffect.OPACITY.animation(readerMotionReducedFadeParam()),
            TransitionEffect.IDENTITY,
          )
        : TransitionEffect.IDENTITY);
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      if (this.chrome.appearanceSnapshot.activeTheme !== undefined) {
        ReaderBookmarkPaperWell({
          paperTop: this.actors!.turn.bookmarkPullPaperTop(),
          offset: this.pageTurn.bookmarkPageOffsetY,
          paperColor: readerAppearanceThemeStyle(this.chrome.appearanceSnapshot.activeTheme).paperStart,
          day: readerThemeDefinition(this.chrome.appearanceSnapshot.activeTheme).scheme === 'day',
          theme: this.chrome.appearanceSnapshot.activeTheme,
          viewportWidth: this.actors!.viewport.layoutSnapshot().viewportWidth,
          viewportHeight: this.actors!.viewport.layoutSnapshot().viewportHeight,
          expanded: this.expandedLayout,
        });
      }

      if (this.pageTurn.renderStageVisible) {
        ReaderRenderStageLifecycleBoundary({
          onStageAttached: (token: object): void => this.view!.onRenderStageAttached(token),
          onStageDetached: (token: object): void => this.view!.onRenderStageDetached(token),
          content: (): void => { this.renderStageContent(); },
        });
      }

      if (this.expandedLayout && !this.isContinuousActive()) {
        ReaderFacingChapterColumn({
          chapter: this.actors!.pageChrome.currentFacing(this.pageTurn.pageTurnRenderRevision),
          layout: this.actors!.viewport.layoutSnapshot(),
          appearance: this.actors!.viewport.appearanceSnapshot(),
        });
      }

      this.mountedReadingGestures();

      if (this.isContinuousActive() || this.overlayState.launchChromeOverlayActive()) {
        this.pinnedChrome();
      }

      ReaderBookmarkCornerFeedback({
        paperWell: true,
        visible: this.actors!.turn.bookmarkPullMounted(),
        continuous: this.isContinuousActive(),
        reducedMotion: this.reduceMotion,
        revision: this.pageTurn.bookmarkPresentationRevision,
        host: this.actors!.turn,
      });

      ReaderBookmarkCornerFeedback({
        paperWell: false,
        visible: this.actors!.turn.bookmarkPullMounted() || this.actors!.turn.bookmarkUnavailableCurrent(this.pageTurn.bookmarkPresentationRevision),
        continuous: this.isContinuousActive(),
        controlVisible: this.actors!.playback.controlVisible() || this.controlObscured,
        reducedMotion: this.reduceMotion,
        revision: this.pageTurn.bookmarkPresentationRevision,
        host: this.actors!.turn,
      });

      ReaderControlDirectoryHost({
        owner: this.actors!.controlDirectory,
        frameSync: this.syncControlFrame(),
        onIntent: this.view!.controlIntent,
      }).zIndex(this.overlayState.sessionLaunch !== undefined ? 8 : 7)
        .hitTestBehavior(HitTestMode.Transparent);

      if (this.overlayState.sessionLaunch !== undefined) {
        ReaderSessionLaunchStage({
          fontScale: this.actors!.viewport.layoutSnapshot().systemFontScale,
          generation: this.overlayState.sessionLaunch.generation,
          sample: this.overlayState.sessionLaunch.sample,
          sessionState: this.actors!.capsule.sessionLaunchBusinessStatus(),
          desiredPlaying: this.overlayState.sessionLaunch.desiredPlaying,
          countdown: this.actors!.playback.automaticState().remainingSeconds,
          interactionEnabled: !this.pageTurn.pageTurnInputOwned &&
            this.overlayState.sessionLaunch.ownership === 'stage' &&
            this.overlayState.sessionLaunch.sourceTransfer === 'presenting',
          ownsSourceRegion: this.overlayState.sessionLaunch.ownership === 'stage' ||
            this.overlayState.sessionLaunch.ownership === 'handoffPending',
          material: this.view!.sessionLaunchMaterial(),
          themeScheme: this.view!.scheme(),
          sharpSource: {
            generation: this.overlayState.sessionLaunch?.generation ?? 0,
            source: this.overlayState.sessionLaunchControlSource,
            chapterTitle: this.chrome.chapterTitle,
            reduceMotion: this.reduceMotion,
            automatic: {
              status: this.actors!.capsule.sourceAutoStatus,
              speedSeconds: this.actors!.playback.automaticState().speedSeconds,
              timerSummary: formatReaderAutoPageFullTimerSummary(this.actors!.playback.automaticConfiguration()),
              timerMinutes: this.actors!.playback.automaticConfiguration().timerMinutes,
              timerSeconds: this.actors!.playback.automaticConfiguration().timerSeconds,
              followHighlight: this.actors!.playback.automaticConfiguration().followHighlight,
            },
            speech: {
              state: this.actors!.capsule.sourceTtsState,
              timerMode: this.session.ttsTimerMode,
              timerMinutes: this.session.ttsTimerMinutes,
              timerSeconds: this.session.ttsTimerSeconds,
              engine: this.session.ttsEngine,
              language: this.session.ttsLanguage,
              person: this.session.ttsPerson,
              followHighlight: this.session.ttsFollowHighlight,
            },
          },
          onToggle: (): void => this.view!.onToggleSessionCapsule(),
          onProxyLayoutReady: (generation: number, width: number, height: number): void =>
            this.view!.onSessionLaunchProxyReady(generation, width, height),
        })
          .id('reader-session-launch-fade-owner')
          .opacity(this.overlayState.sessionLaunch.sourceTransfer === 'presenting' ? this.overlayState.sessionLaunchStageOpacity : 0)
          .zIndex(8)
          .hitTestBehavior(HitTestMode.Transparent);
      }

      this.sourceSwitchOverlay();

      if (this.effectiveStatusBarVisible()) {
        ReaderStatusBarPaper({
          theme: this.chrome.appearanceSnapshot.activeTheme,
          fallbackColor: readerAppearanceThemeStyle(this.chrome.appearanceSnapshot.activeTheme).paperStart,
          viewportWidth: this.actors!.viewport.layoutSnapshot().viewportWidth,
          viewportHeight: this.actors!.viewport.layoutSnapshot().viewportHeight,
          statusRect: windowMetricsForRevision(this.metricsRevision).statusBarRect,
          expanded: this.actors!.viewport.layoutSnapshot().widthClass === 'expanded',
          overlayTintColor: !this.chrome.windowControlsPresented && this.actors!.turn.bookmarkPullMounted()
            ? readerBookmarkWellTint(readerThemeDefinition(this.chrome.appearanceSnapshot.activeTheme).scheme === 'day')
            : '',
          overlayOpacity: !this.chrome.windowControlsPresented && this.actors!.turn.bookmarkPullMounted()
            ? readerBookmarkWellOpacity(this.pageTurn.bookmarkPageOffsetY)
            : 0,
        }).id('reader-status-bar-underlay')
          .zIndex(readerControlHostVisible(this.chrome.controlSession) || this.chrome.windowControlsPresented ? 6 : 10)
          .hitTestBehavior(HitTestMode.None);
      }

      if (this.showChapterLoading()) {
        ReaderChapterLoadingState({
          theme: this.chrome.appearanceSnapshot.activeTheme,
          expanded: this.expandedLayout,
          chapterTitle: this.chrome.chapterTitle || this.bookTitle,
          active: this.appForeground,
          reduceMotion: this.reduceMotion,
          topInset: readerVisualSafeTop(windowMetricsForRevision(this.metricsRevision)),
          leftInset: readerInteractiveSafeLeft(windowMetricsForRevision(this.metricsRevision)),
          onBack: (): void => {
            if (this.actors!.playback.readerInputIsCurrent()) this.actors!.chapterSession.requestExit();
          },
          onToggleControl: (): void => this.actors!.playback.openControl(),
          onSwitchSource: this.sourceId !== 'local'
            ? (): void => this.view!.onSwitchSource(sourceSwitchTriggerFocusId(this.sourceId, this.bookId, 'reader-loading'))
            : undefined,
          switchSourceFocusId: this.sourceId !== 'local'
            ? sourceSwitchTriggerFocusId(this.sourceId, this.bookId, 'reader-loading')
            : '',
        }).zIndex(6);
      }

      if (this.overlayState.sessionLaunch === undefined && this.presentedSessionCapsule() !== undefined) {
        this.standingSessionCapsule();
      }

      if (this.overlayState.sessionLaunch === undefined &&
        this.presentedSessionCapsule()?.type === 'tts' &&
        this.session.ttsFollowHighlight &&
        this.session.ttsFollowDetached) {
        this.ttsReturnToPositionButton();
      }

      if (this.showSourceSwitchPreparation()) {
        SourceSwitchProgress({
          sourceName: this.sourceName,
          chapterTitle: this.view!.resources.renderState.published.currentChapter?.chapterTitle || this.chrome.chapterTitle,
          statusText: '正在载入章节…',
          reduceMotion: this.reduceMotion,
          active: this.windowChromeActive,
          topInset: readerStableInteractiveSafeTop(windowMetricsForRevision(this.metricsRevision)),
          bottomInset: readerInteractiveSafeBottom(windowMetricsForRevision(this.metricsRevision)),
          rollbackBusy: this.sourceSwitchRollbackInFlight,
          focusId: this.switchSourceFocusId() ?? '',
          onToggleControl: (): void => this.actors!.playback.openControl(),
          onSwitchSource: this.sourceId !== 'local'
            ? (): void => this.view!.onSwitchSource(
              sourceSwitchTriggerFocusId(this.sourceId, this.bookId, 'reader-recovery') + ':switch')
            : undefined,
          onBack: (): void => {
            if (this.actors!.playback.readerInputIsCurrent()) this.actors!.chapterSession.requestExit();
          },
          onRollback: this.sourceSwitchTransactionId !== undefined
            ? (): void => {
                const transactionId = this.sourceSwitchTransactionId;
                if (transactionId !== undefined) {
                  this.actors!.playback.rollbackSourceSwitch(transactionId, this.sourceSwitchScopeId);
                }
              }
            : undefined,
        }).zIndex(6);
      }

      if (this.session.phase === 'failed' || this.sourceSwitchFailureMessage.length > 0) {
        ReaderReadingFailureSurface({
          theme: this.chrome.appearanceSnapshot.activeTheme,
          layout: {
            width: this.actors!.controlGeometry.layout(this.metricsRevision).topBarWidth,
            height: this.actors!.playback.recoveryOverlayMaxHeight(),
            left: (this.chrome.viewportWidth - this.actors!.controlGeometry.layout(this.metricsRevision).topBarWidth) / 2,
            top: this.actors!.viewport.layoutSnapshot().contentTop,
          },
          sourceSwitchFailureMessage: this.sourceSwitchFailureMessage,
          failureHint: this.overlayState.failureHint,
          sourceSwitchScopeId: this.sourceSwitchScopeId,
          recoveryGeneration: this.overlayState.readerRecoveryView.generation,
          recoveryActionLabel: this.overlayState.readerRecoveryActionLabel,
          canRetryRecovery: this.overlayState.readerRecoveryView.canRetry,
          rollbackInFlight: this.sourceSwitchRollbackInFlight,
          rollbackTarget: this.sourceSwitchTransactionId !== undefined
            ? {
                transactionId: this.sourceSwitchTransactionId,
                scopeId: this.sourceSwitchScopeId,
                selectionToken: this.view!.chapterSelectionToken(),
              } as ReaderSourceSwitchRecoveryTarget
            : undefined,
          switchSourceFocusId: this.switchSourceFocusId(),
          onRetryFailedSourceSwitch: (scopeId: number): void => this.view!.onRetryFailedSourceSwitch(scopeId),
          onRetryRecovery: (generation: number): void => this.actors!.playback.retryReading(generation),
          onRetryReading: (): void => this.actors!.playback.retryReading(),
          onOpenSettings: (): void => this.actors!.playback.openControl(),
          onDismissSourceSwitchFailure: (scopeId: number): void => this.view!.onDismissSourceSwitchFailure(scopeId),
          onRollbackSourceSwitch: (target: ReaderSourceSwitchRecoveryTarget): void => {
            if (target.transactionId !== undefined) {
              this.actors!.playback.rollbackSourceSwitch(target.transactionId, target.scopeId);
            }
          },
          onSwitchSource: (): void => this.view!.onSwitchSource(this.switchSourceFocusId()),
        }).zIndex(6);
      }

      if (!this.sourceSwitchVisible && !readerControlHostVisible(this.chrome.controlSession) &&
        this.overlayState.readerRecoveryRequested) {
        ReaderRecoveryOverlay({
          overlayId: `reader-recovery:${this.sourceId}:${this.bookId}`,
          widthVp: this.actors!.controlGeometry.layout(this.metricsRevision).topBarWidth,
          maxHeightVp: this.actors!.playback.recoveryOverlayMaxHeight(),
          leftVp: (this.chrome.viewportWidth - this.actors!.controlGeometry.layout(this.metricsRevision).topBarWidth) / 2,
          topVp: this.actors!.playback.recoveryOverlayTop(),
          interactionEnabled: this.recoveryOverlayInputEnabled(),
          bookmarkRecovery: this.bookmarkRecovery,
          bookmarkIdentity: this.bookmarkRecovery.presentationId,
          offlineIdentity: this.bookmarkRecovery.presentationId,
          readerNotice: this.overlayState.readerRecoveryView,
          readerNoticeActionLabel: this.overlayState.readerRecoveryActionLabel,
          settingsNotice: this.overlayState.readerSettingsRecovery,
          settingsNoticeBusy: this.overlayState.readerSettingsRecoveryBusy,
          appearanceNotice: this.overlayState.appearanceSaveRecovery,
          appearanceNoticeBusy: this.overlayState.appearanceSaveRecoveryBusy,
          ttsPreferencesNotice: this.overlayState.ttsPreferencesRecovery,
          ttsPreferencesNoticeBusy: this.overlayState.ttsPreferencesRecoveryBusy,
          ttsConfigurationNotice: this.overlayState.ttsConfigurationRecovery,
          replaceNotice: this.overlayState.replaceRecovery,
          replaceNoticeVisible: this.overlayState.replaceRecovery.visible,
          inputCurrent: (): boolean => this.actors!.playback.recoveryInputIsCurrent(),
          bookmarkCurrent: (id: string): boolean => id === this.bookmarkRecovery.presentationId,
          offlineCurrent: (id: string): boolean => id === this.bookmarkRecovery.presentationId,
          selectionToken: (): number => this.view!.chapterSelectionToken(),
          onBookmarkAction: (id: string, continuing: boolean, generation?: number, selectionToken?: number): void => {
            if (id !== this.bookmarkRecovery.presentationId) return;
            this.actors!.playback.reconcileBookmarksRecovery(
              generation ?? this.bookmarkRecovery.originalBookmarks?.generation ?? this.bookmarkRecovery.bookmarks.generation,
              id, continuing, selectionToken);
          },
          onOfflineAction: (id: string, gen: number, pres: string, continuing: boolean, selectionToken?: number): void => {
            if (id !== this.bookmarkRecovery.presentationId) return;
            this.actors!.playback.reconcileOfflineRecovery(gen, pres, continuing, selectionToken);
          },
          onReaderNoticeAction: (generation: number): void => {
            const notice = this.overlayState.readerRecoveryView;
            if (notice.visible && generation === notice.generation) this.actors!.playback.retryReading(generation);
          },
          onPreferenceNoticeAction: (domain, generation: number): void => {
            const notice = domain === 'settings' ? this.overlayState.readerSettingsRecovery : this.overlayState.ttsPreferencesRecovery;
            if (generation !== notice.generation || !notice.visible) return;
            if (domain === 'settings') this.actors!.viewport.retryReaderSettingsRecovery();
            else this.actors!.playback.retryTtsPreferences(generation);
          },
          onAppearanceNoticeAction: (gen: number): void => {
            const notice = this.overlayState.appearanceSaveRecovery;
            if (!notice.visible || gen !== notice.generation) return;
            this.actors!.viewport.retryAppearanceSaveRecovery(gen);
          },
          onTtsConfigurationNoticeAction: (generation: number): void =>
            this.actors!.playback.retryTtsConfigurationRecovery(generation),
          onReplaceNoticeAction: (gen: number): void => this.actors!.playback.openReplaceRecovery(gen),
        }).zIndex(12)
          .hitTestBehavior(this.recoveryOverlayInputEnabled() ? HitTestMode.Transparent : HitTestMode.None);
      }
    }
    .width('100%')
    .height('100%')
    .backgroundColor(readerAppearanceThemeStyle(this.chrome.appearanceSnapshot.activeTheme).paperStart)
    .focusable(true)
    .defaultFocus(true)
    .onTouch((event: TouchEvent): void => {
      const kind = event.type === TouchType.Down ? 'down'
        : event.type === TouchType.Up ? 'up'
          : event.type === TouchType.Cancel ? 'cancel'
            : 'move';
      const source = event.changedTouches.length > 0 ? event.changedTouches : event.touches;
      this.actors!.controlGeometry.onBackdropTouch({
        kind,
        pointers: source.map((pointer: TouchObject): ReaderControlBackdropTouchSample => ({
          id: pointer.id,
          windowX: pointer.windowX,
          windowY: pointer.windowY,
        })),
      });
    })
    .onAreaChange((_prev: Area, next: Area): void => {
      const w = typeof next.width === 'number' ? next.width : 0;
      const h = typeof next.height === 'number' ? next.height : 0;
      this.view!.onViewportResize(w, h);
    })
    .onKeyEvent((event: KeyEvent): boolean => this.view!.onKeyEvent(event))
    .attributeModifier(new ReaderSmartGestureShortcut(this.view!.smartGesturesEnabled()))
    .id('reader-reading-stage')
    .customProperty(READER_LAYOUT_READING_PAPER, READER_LAYOUT_DEBUG_BUILD ? this.chrome.appearanceSnapshot.activeTheme : undefined);
  }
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
  readonly controlVisible?: boolean;
  readonly reducedMotion: boolean;
  readonly revision: number;
  readonly host: ReaderPageTurnController;
}

@Builder
export function ReaderBookmarkCornerFeedback($$: ReaderBookmarkCornerFeedbackInput) {
  if (!$$.paperWell && $$.visible && $$.continuous && $$.controlVisible !== true) {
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

/** Per-mount lifecycle boundary ensuring overlapping or rebuilt stages never share a mutable token. */
@Component
struct ReaderRenderStageLifecycleBoundary {
  onStageAttached: (token: object) => void = (_token: object): void => {};
  onStageDetached: (token: object) => void = (_token: object): void => {};
  @BuilderParam content: () => void = this.emptySlot;
  private stageToken: object | undefined = undefined;
  @Builder private emptySlot() {}

  aboutToAppear(): void {
    this.stageToken = new Object();
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      this.content();
    }
    .width('100%')
    .height('100%')
    .onAttach((): void => {
      if (this.stageToken === undefined) this.stageToken = new Object();
      this.onStageAttached(this.stageToken);
    })
    .onDisAppear((): void => {
      const token = this.stageToken;
      this.stageToken = undefined;
      if (token !== undefined) this.onStageDetached(token);
    });
  }
}
