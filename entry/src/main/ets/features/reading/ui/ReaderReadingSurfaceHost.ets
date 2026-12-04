import type { ReaderReadingPageChromeHost } from './ReaderReadingPageChromeHost';
import { sourceSwitchTriggerFocusId } from '../../../common/SourceSwitchSurfaceLifecycle';
import { ReaderRecoveryOverlay } from './ReaderRecoveryOverlay';
import { ReaderReadingFailureSurface, type ReaderSourceSwitchRecoveryTarget } from './ReaderReadingFailureSurface';
import { SourceSwitchProgress } from '../../../app/composition/SourceSwitchProgressBridge';
import { ReaderPageChrome } from './ReaderPageChrome';
import { ReaderStatusBarPaper } from './ReaderStatusBarPaper';
import { readerBookmarkWellOpacity, readerBookmarkWellTint } from '../presentation/ReaderBookmarkWellPaint';
import { ReaderChapterLoadingState } from './ReaderChapterLoadingState';
import { READER_LAYOUT_DEBUG_BUILD, READER_LAYOUT_READING_PAPER } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import { readerVisualSafeTop, readerInteractiveSafeBottom, readerInteractiveSafeLeft,
  type ReaderWindowMetricsSnapshot } from '../../../ui/foundation/ReaderWindowMetrics';
import { readerAppearanceLineHeight, readerAppearanceParagraphIndent, readerAppearanceSnapshotFontFamily,
  readerAppearanceThemeStyle, readerAppearanceUsesJustify } from './ReaderAppearanceRenderStyle';
import { ReaderSessionCapsule } from './ReaderSessionCapsule';
import { ReaderSessionLaunchStage } from './ReaderSessionLaunchStage';
import { formatReaderAutoPageFullTimerSummary } from './ReaderAutoPageState';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import type { ReaderCustomSurfacePaint } from '../../../common/HarmonyCapabilityPolicy';
import { type ReaderSessionCapsuleType, readerTtsSessionBlocksAutoPageStart } from './ReaderSessionCapsuleModel';
import { readerMotionReducedFadeParam } from '../../../ui/foundation/ReaderMotionPolicy';
import {
  ReaderControlDirectoryHost, type ReaderNativeControlFrameInput, type ReaderControlDirectorySession,
} from './ReaderControlDirectoryHost';
import type { ReaderControlIntentHandler } from './ReaderControlPanelNativeContract';
import { ReaderSourceSwitchOverlay, type ReadingSourceSwitchOverlayHost } from './ReadingSourceSwitchOverlayHost';
import type { ReaderReadingControlInteractionHost } from './ReaderReadingControlInteractionHost';
import type { ReaderReadingSpeechHost } from './ReaderReadingSpeechHost';
import type { ReadingDirectoryRecovery } from '../presentation/ReadingDirectoryRecovery';
import type { ReaderTextSelectionActivity } from '../application/ReaderKeyboardShortcuts';
import type { ReaderReadingChapterPresentationHost } from './ReaderReadingChapterPresentationHost';
import type { ReaderControlGeometryHost } from './ReaderControlGeometryHost';
import type { ReaderReadingRecoveryHost } from './ReaderReadingRecoveryHost';
import type { ReaderReadingProgressHost } from './ReaderReadingProgressHost';
import type { ReaderControlDirectoryOperationsHost } from './ReaderControlDirectoryOperationsHost';
import type { ReaderReadingMountHost } from './ReaderReadingMountHost';
import type { ReaderReadingPlaybackFlowHost } from './ReaderReadingPlaybackFlowHost';
import type { ReaderPageTurnRuntimeHost } from './ReaderPageTurnRuntimeHost';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import type { ReaderAuxiliarySessionHost } from './ReaderAuxiliarySessionHost';
import type { ReaderReadingPreferencesHost } from './ReaderReadingPreferencesHost';
import { readerAppColor, readerThemeDefinition } from '../../../ui/foundation/ReaderThemeRegistry';
import { ReaderMeasuredPagePublication } from './ReaderMeasuredPagePublication';
import type { UIContext } from '@ohos.arkui.UIContext';
import { readerNativeParagraphKey, type ReaderNativeParagraphRecipe } from './ReaderNativeParagraph';
import { READER_CHAPTER_TITLE_FONT_SIZE_FP } from './ReaderNativeTextMeasurement';
import { readerRegisteredFontFamily } from '../../../ui/foundation/ReaderFonts';
import { readerRenderStageKind,
  type ReaderPageGestureDecision, type ReaderPageGestureState, type ReaderPageTapIntent,
  type ReaderPageTurnDirection, type ReaderPageTurnOutcome
} from './ReaderPageGestureState';
import { ReaderContinuousReadingStage, type ReaderContinuousRenderFrame } from './ReaderContinuousReadingStage';
import { ReaderContinuousReadingProjection, type ReaderContinuousHighlight } from './ReaderContinuousReadingProjection';
import { ReaderPageChromeSnapshot } from '../presentation/ReaderPageChromeModel';
import { hasKnownReadingImageGeometry, type ReadingSessionImage } from '../application/ReadingChapterWindow';
import { ReaderReadingLayoutSnapshot } from './ReaderLayoutGeometry';
import { ReaderBookmarkCornerFeedback, type ReaderBookmarkInteractionHost } from './ReaderBookmarkInteractionHost';
import { ReadingSurfacePageFragment } from './ReadingSurface';
import { type ReaderAppearanceSnapshot } from '../application/ReaderAppearanceState';
import type { ReaderTtsState } from '../application/ReaderTtsState';
import {
  HarmonySmartGestureHost,
  ReaderSmartGestureShortcut,
  readerHardwareKeyboardShortcut,
} from '../application/ReadingPlatformBridge';
import { readerControlKeyboardVisible } from '../../../ui/foundation/ReaderKeyboardBack';
import { ReaderNativeAlertWindow } from '../../../ui/platform/ReaderNativeAlertWindow';
import { READER_SMART_GESTURE_VIEWPORT_FRACTION, readerSmartGestureAction, type ReaderSmartGesture,
  type ReaderSmartGestureAction, type ReaderSmartGestureSettings } from '../application/ReaderSmartGesturePolicy';
import { readerControlContentLocation } from './ReaderControlSessionState';
import { readerTextSelectionEnabled } from './ReaderTextSelectionPolicy';
import {
  ReadingChromeRenderSnapshot,
  ReadingOverlayRenderSnapshot,
  ReadingPageTurnRenderSnapshot,
  ReadingSessionRenderSnapshot,
  type ReadingChromeRenderUpdate,
  type ReadingOverlayRenderUpdate,
  type ReadingPageTurnRenderUpdate,
  type ReadingSessionRenderUpdate,
} from './ReadingRenderSnapshots';
import { ReaderBookTurnSurface } from './ReaderBookTurnSurface';
import { ReaderBookmarkPaperWell } from './ReaderBookmarkFeedbackPaint';
import { ReaderPageBookmarkRibbon } from './ReaderPageBookmarkRibbon';
import { ReaderFacingChapterColumn } from './ReaderFacingChapter';
import { ReaderPageInteractionLayer } from './ReaderPageInteractionLayer';
import type { ReaderQuoteCardAction } from '../application/ReaderShareActions';
import type { ReaderDynamicHighlightRect } from './ReaderDynamicHighlight';
import { READER_BOOK_TURN_CURRENT_PAGE_SNAPSHOT_ID } from './ReaderPageTurnNativeHost';
import { ReaderPageTurnStage, type ReaderPageTurnRenderPage } from './ReaderPageTurnStage';
import type { ReaderReadingViewportHost } from './ReaderReadingViewportHost';
import type { ReaderReadingSurfaceHostPort } from './ReaderReadingHostContracts';

export {
  ReadingChromeRenderSnapshot,
  ReadingOverlayRenderSnapshot,
  ReadingPageTurnRenderSnapshot,
  ReadingSessionRenderSnapshot,
};
export type { ReaderChineseConversionMode } from '../../../common/reading/ReaderChineseConversionTypes';
export type { ReaderHttpTtsConfig } from '../../../common/tts/ReaderHttpTtsTypes';
export type {
  ReadingChromeRenderUpdate,
  ReadingOverlayRenderUpdate,
  ReadingPageTurnRenderUpdate,
  ReadingSessionRenderUpdate,
};

export interface ReaderContinuousSurfaceView {
  readonly retainedChrome: () => ReaderPageChromeSnapshot | undefined;
  readonly currentChapterIndex: () => number;
  readonly liveChrome: (revision: number, offset: number, count: number) => ReaderPageChromeSnapshot;
  readonly continuous: () => boolean;
  readonly revision: () => number;
  readonly progressText: () => string;
  readonly hasPartialEntryWindow: () => boolean;
  readonly inFlightDirection: () => ReaderPageTurnDirection | undefined;
  readonly lifecycle: () => number;
  readonly selection: () => number;
  readonly turnSerial: () => number;
  readonly mountedToken: (lifecycle: number) => boolean;
  readonly exiting: () => boolean;
  readonly adjacentChapterIndex: (chapterIndex: number, delta: number) => number | undefined;
  readonly appearance: () => ReaderAppearanceSnapshot;
  readonly measurementTextWidth: () => number;
  readonly context: () => UIContext;
  readonly imageAt: (startScalar: number) => ReadingSessionImage | undefined;
  readonly visibleFragments: () => ReadingSurfacePageFragment[];
  readonly layout: () => ReaderReadingLayoutSnapshot;
  readonly layoutSignature: () => string;
  readonly scaledImageHeight: (image: ReadingSessionImage, capacity: number) => number;
  readonly ttsState: () => ReaderTtsState;
  readonly ttsFollowHighlight: () => boolean;
  readonly mounted: () => boolean;
  readonly controlVisible: () => boolean;
  readonly ready: () => boolean;
  readonly progressInFlight: () => boolean;
  readonly isUnknownCatalogEdge: (chapterIndex: number, direction: ReaderPageTurnDirection) => boolean;
  readonly viewportHeight: () => number;
  readonly reducedMotion: () => boolean;
}

export interface ReaderContinuousSurfaceEffects {
  readonly publishSelectionActive: (active: boolean) => void;
  readonly retirePagePointer: () => void;
  readonly retireRecovery: () => void;
  readonly manualInteraction: () => void;
  readonly publishProgressText: (text: string) => void;
  readonly resolveContinuousImage: (startScalar: number) => void;
  readonly scheduleEntryWindowHydration: () => void;
  readonly commitProgress: (lifecycle: number) => Promise<void>;
  readonly completeRapid: (direction: ReaderPageTurnDirection) => void;
  readonly turnToPreviousChapter: (target: number, from: number, offset: number) => boolean;
  readonly openPageTurnChapter: (chapterIndex: number, offset: number) => boolean;
  readonly bumpRevision: () => void;
  readonly requestCatalogForTurn: () => void;
}

/** Owns the live continuous List frame and its scalar cursor. Every rebuild
 * publishes a whole frame under one revision; scroll/progress never recreates
 * the resident fragment list merely because the first visible scalar changed. */
export class ReaderReadingSurfaceHost implements ReaderReadingSurfaceHostPort {
  private readonly measuredPage: ReaderMeasuredPagePublication;
  private readonly view: ReaderContinuousSurfaceView;
  private readonly effects: ReaderContinuousSurfaceEffects;

  constructor(measured: ReaderMeasuredPagePublication, view: ReaderContinuousSurfaceView, effects: ReaderContinuousSurfaceEffects) {
    this.measuredPage = measured;
    this.view = view;
    this.effects = effects;
  }

  readonly continuousProjection: ReaderContinuousReadingProjection<ReadingSurfacePageFragment> =
    new ReaderContinuousReadingProjection<ReadingSurfacePageFragment>();
  continuousEntryPositionReady: boolean = false;
  continuousTitleRecipe: ReaderNativeParagraphRecipe | undefined;
  continuousChangedFragmentIndex: number = -1;
  continuousInitialFragmentIndex: number = 0;
  continuousInitialFragmentProgress: number = 0;
  continuousInitialAnchorRevision: number = 0;
  continuousProgrammaticScrollIntent: (() => void) | undefined = undefined;
  continuousScroller: Scroller | undefined = undefined;
  continuousVisibleScalar: number = 0;
  continuousProgressRevision: number = 0;
  continuousAnchorSampler: (() => void) | undefined = undefined;
  continuousUserInteractionActive: boolean = false;

  continuousPageChromeSnapshot(contentRevision: number,
    _progressText: string): ReaderPageChromeSnapshot {
    const retained = this.view.retainedChrome();
    if (retained !== undefined) return retained;
    return this.view.liveChrome(contentRevision, this.continuousVisibleScalar, this.measuredPage.chapterLayoutMap?.scalarCount() ?? 0);
  }

  admitTextSelectionActivity(activity: ReaderTextSelectionActivity, owner: string, active: boolean): void {
    const previous = activity.active();
    activity.change(owner, active);
    const selected = activity.active();
    if (previous === selected) return;
    this.effects.publishSelectionActive(selected);
    if (!selected) return;
    if (this.view.continuous()) this.effects.retireRecovery();
    else this.effects.retirePagePointer();
  }

  onContinuousManualInteraction(): void {
    this.effects.retireRecovery();
    this.continuousUserInteractionActive = true;
    this.effects.manualInteraction();
  }

  onContinuousVisibleRangeChanged(start: number, end: number, startProgress: number): void {
    if (!this.view.continuous()) return;
    const visible = this.continuousProjection.admitVisibleRange(start, end, startProgress);
    if (visible === undefined) return;
    this.continuousVisibleScalar = visible.scalar;
    this.measuredPage.desiredChapterOffset = this.continuousVisibleScalar;
    const scalarCount = this.measuredPage.chapterLayoutMap?.scalarCount() ?? 0;
    this.measuredPage.desiredChapterProgress = scalarCount === 0 ? 0 : this.continuousVisibleScalar / scalarCount;
    this.continuousProgressRevision += 1;
    const chromeProgress = this.continuousPageChromeSnapshot(this.view.revision(), '').bottomEndText;
    if (chromeProgress !== this.view.progressText()) this.effects.publishProgressText(chromeProgress);
    this.continuousProjection.resolveVisibleImages(visible.startIndex, visible.endIndex,
      (startScalar: number): void => this.effects.resolveContinuousImage(startScalar));
    this.continuousEntryPositionReady = true;
    if (this.view.hasPartialEntryWindow()) this.effects.scheduleEntryWindowHydration();
  }

  onContinuousScrollStopped(): void {
    this.continuousUserInteractionActive = false;
    const direction = this.view.inFlightDirection();
    const lifecycle = this.view.lifecycle();
    const selection = this.view.selection();
    const serial = this.view.turnSerial();
    void this.effects.commitProgress(lifecycle)
      .then((): void => {
        if (!this.view.mountedToken(lifecycle) || selection !== this.view.selection() ||
          serial !== this.view.turnSerial() || this.view.exiting()) return;
        if (direction !== undefined) {
          this.effects.completeRapid(direction);
        }
      }).catch((): void => {
        // The progress owner retains the failure and logs it through
        // continuousProgressDependencies.failed. Automatic retries stay silent.
      });
  }

  onContinuousReachStart(): void {
    this.continuousBoundary('previous', false);
  }

  onContinuousReachEnd(): void {
    this.continuousBoundary('next', false);
  }

  onContinuousBoundaryDrag(direction: ReaderPageTurnDirection): void {
    this.continuousBoundary(direction, true);
  }

  private continuousBoundary(direction: ReaderPageTurnDirection, drag: boolean): void {
    if (this.view.hasPartialEntryWindow()) {
      this.effects.scheduleEntryWindowHydration();
      return;
    }
    if (!this.continuousUserInteractionActive || (drag && !this.view.continuous())) return;
    const forward = direction === 'next';
    if (forward ? !this.isContinuousScrollerAtEnd() :
      (!drag && this.continuousProjection.visibleStart > 0) || !this.isContinuousScrollerAtStart()) return;
    const chapter = this.measuredPage.chapter;
    if (chapter === undefined) return;
    const adjacent = this.view.adjacentChapterIndex(chapter.chapterIndex, forward ? 1 : -1);
    if (adjacent === undefined) return;
    this.continuousUserInteractionActive = false;
    if (forward) this.effects.openPageTurnChapter(adjacent, 0);
    else this.effects.turnToPreviousChapter(adjacent, chapter.chapterIndex, this.continuousVisibleScalar);
  }

  isContinuousScrollerAtStart(): boolean {
    const offset = this.continuousScroller?.currentOffset();
    return offset === undefined || offset.yOffset <= 0.5;
  }

  isContinuousScrollerAtEnd(): boolean {
    try {
      return this.continuousScroller?.isAtEnd() ?? false;
    } catch (_) {
      return false;
    }
  }

  hasContinuousRenderContent(): boolean {
    // Both the mode branch and input overlay must observe the projection's
    // revision even before a continuous child exists. Reading only the plain
    // array length leaves cold restores permanently on the paged fallback.
    return this.view.revision() >= 0 && this.continuousProjection.fragments.length > 0;
  }

  continuousRenderFrame(): ReaderContinuousRenderFrame {
    return { chapterIdentity: this.continuousProjection.chapterIdentity,
      chapterIndex: this.continuousProjection.chapterIndex,
      chapterTitle: this.continuousProjection.chapterTitle, geometryKey: this.continuousProjection.geometryKey,
      titleRecipe: this.continuousTitleRecipe, fragments: this.continuousProjection.fragments,
      changedFragmentIndex: this.continuousChangedFragmentIndex, initialFragmentIndex: this.continuousInitialFragmentIndex,
      initialFragmentProgress: this.continuousInitialFragmentProgress, initialAnchorRevision: this.continuousInitialAnchorRevision };
  }

  rebuildContinuousFragments(preserveExisting: boolean = false, initialScalar?: number): void {
    const chapter = this.measuredPage.chapter;
    const chapterMap = this.measuredPage.chapterLayoutMap;
    if (chapter === undefined || chapterMap === undefined || this.measuredPage.nativeMeasurement.chapterRanges.length === 0) {
      this.clearContinuousRenderProjection();
      return;
    }
    const appearance = this.view.appearance();
    const punctuationOverflow = this.measuredPage.nativeMeasurement.punctuationOverflow;
    const fragments = this.continuousProjection.project(chapter, this.measuredPage.nativeMeasurement.chapterRanges, preserveExisting,
      (startScalar: number): ReadingSessionImage | undefined => this.view.imageAt(startScalar),
      (id: string, image: ReadingSessionImage): ReadingSurfacePageFragment =>
        this.materializeContinuousImage(id, image, appearance),
      (id: string, text: string, startScalar: number, endScalar: number): ReadingSurfacePageFragment =>
        this.materializeContinuousText(id, text, startScalar, endScalar, appearance, punctuationOverflow));
    this.continuousTitleRecipe = this.materializeContinuousTitle(chapter.chapterTitle,
      this.measuredPage.nativeMeasurement.title(), appearance);
    this.continuousProjection.commit(chapter, fragments, initialScalar ?? this.continuousVisibleScalar,
      (): string => this.view.layoutSignature());
    if (initialScalar !== undefined) {
      this.continuousEntryPositionReady = false;
      this.continuousVisibleScalar = initialScalar;
      const anchor = this.continuousProjection.anchor(initialScalar);
      this.continuousInitialFragmentIndex = anchor.index;
      this.continuousInitialFragmentProgress = anchor.progress;
      this.continuousInitialAnchorRevision += 1;
    }
    this.continuousChangedFragmentIndex = -1;
    this.effects.bumpRevision();
  }

  private materializeContinuousText(id: string, text: string, startScalar: number, endScalar: number,
    appearance: ReaderAppearanceSnapshot, punctuationOverflow: boolean): ReadingSurfacePageFragment {
    const measured = this.measuredPage.selection === this.view.selection() ?
      this.view.visibleFragments().find((visible: ReadingSurfacePageFragment): boolean =>
        visible.nativeParagraph?.startScalar === startScalar && visible.nativeParagraph.text === text)?.nativeParagraph :
      undefined;
    const fragment = new ReadingSurfacePageFragment(id, text, true, startScalar, endScalar);
    // A semantic paragraph remains whole. ArkUI owns wrapping and exact line coordinates.
    fragment.nativeParagraph = { key: measured?.key ?? readerNativeParagraphKey(), text: fragment.text,
      startScalar: startScalar, firstLine: 0, lastLine: 0, wholeParagraph: true,
      style: { widthVp: this.view.measurementTextWidth(),
        fontFamily: readerAppearanceSnapshotFontFamily(appearance),
        fontSize: appearance.fontSize, fontWeight: FontWeight.Regular,
        lineHeight: readerAppearanceLineHeight(appearance), letterSpacing: appearance.letterSpacing,
        color: readerAppearanceThemeStyle(appearance.activeTheme).ink,
        alignment: readerAppearanceUsesJustify(appearance.alignment) ? TextAlign.JUSTIFY : TextAlign.Start,
        breakAll: false, bookBody: true, punctuationOverflow: punctuationOverflow,
        indentVp: this.view.context().px2vp(this.view.context().fp2px(
          readerAppearanceParagraphIndent(appearance.fontSize, appearance.indent))) } };
    fragment.nativeParagraphFirst = true;
    return fragment;
  }

  private materializeContinuousTitle(title: string, measured: ReaderNativeParagraphRecipe | undefined,
    appearance: ReaderAppearanceSnapshot): ReaderNativeParagraphRecipe {
    return measured?.text === title ? measured : {
      key: readerNativeParagraphKey(), text: title, startScalar: 0,
      firstLine: 0, lastLine: 0, wholeParagraph: true,
      style: { widthVp: this.view.measurementTextWidth(), color: readerAppearanceThemeStyle(appearance.activeTheme).ink,
        fontFamily: readerRegisteredFontFamily(this.view.context().getFont(),
          readerAppearanceSnapshotFontFamily(appearance)), fontWeight: FontWeight.Bold,
        fontSize: READER_CHAPTER_TITLE_FONT_SIZE_FP, lineHeight: this.view.layout().titleLineHeightFp,
        letterSpacing: 0, alignment: TextAlign.Center, breakAll: true },
    };
  }

  private materializeContinuousImage(id: string, image: ReadingSessionImage,
    appearance: ReaderAppearanceSnapshot): ReadingSurfacePageFragment {
    const capacity = Math.max(readerAppearanceLineHeight(appearance), this.view.layout().bodyHeight(false));
    const imageHeight = image.state === 'ready' || hasKnownReadingImageGeometry(image) ?
      this.view.scaledImageHeight(image, capacity) : readerAppearanceLineHeight(appearance);
    return new ReadingSurfacePageFragment(id, '', true, image.startScalar, image.endScalar,
      image.state === 'ready' ? image.pixelMap : undefined, imageHeight,
      image.state === 'ready' ? image.fileUri : undefined, imageHeight, image.imageWidthBasisPoints);
  }

  refreshContinuousImageFragment(image: ReadingSessionImage): boolean {
    const index = this.continuousProjection.replaceResolvedImage(this.measuredPage.chapter, image,
      (id: string, resolved: ReadingSessionImage): ReadingSurfacePageFragment =>
        this.materializeContinuousImage(id, resolved, this.view.appearance()));
    if (index === undefined) return false;
    this.continuousChangedFragmentIndex = index;
    this.effects.bumpRevision();
    return true;
  }

  retireSelection(retainFrame: boolean): void {
    if (!retainFrame) {
      this.clearContinuousRenderProjection();
      this.continuousInitialFragmentIndex = 0;
      this.continuousInitialFragmentProgress = 0;
      this.continuousProjection.focus(0);
      this.continuousVisibleScalar = 0;
      this.continuousProgressRevision += 1;
    }
    this.continuousUserInteractionActive = false;
  }

  clearContinuousRenderProjection(): void {
    this.continuousEntryPositionReady = false;
    this.continuousProjection.clear();
    this.continuousTitleRecipe = undefined;
    this.continuousChangedFragmentIndex = -1;
    this.effects.bumpRevision();
  }

  continuousTtsHighlight(_renderRevision: number): ReaderContinuousHighlight | undefined {
    return this.continuousProjection.ttsHighlight(this.view.ttsState(), this.view.ttsFollowHighlight());
  }

  performContinuousPageTurn(direction: ReaderPageTurnDirection, viewportFraction: number = 1): ReaderPageTurnOutcome {
    if (!this.view.mounted() || this.view.exiting() || this.view.controlVisible() || !this.view.ready() ||
      this.measuredPage.chapter === undefined || this.continuousScroller === undefined ||
      this.continuousProjection.fragments.length === 0 || this.view.progressInFlight()) {
      return { kind: 'busy' };
    }
    const chapter = this.measuredPage.chapter;
    // A completed pointer can leave the manual-scroll flag set until the
    // List's stop callback. A queued tap/key/Auto Page now owns this scroll;
    // reaching its endpoint must not synthesize another manual chapter turn.
    this.continuousUserInteractionActive = false;
    try {
      if (direction === 'previous' && this.isContinuousScrollerAtStart()) {
        const previousChapter = this.view.adjacentChapterIndex(chapter.chapterIndex, -1);
        if (previousChapter === undefined) {
          if (this.view.isUnknownCatalogEdge(chapter.chapterIndex, 'previous')) {
            this.effects.requestCatalogForTurn(); return { kind: 'preparing' };
          }
          return { kind: 'boundary', edge: 'start' };
        }
        return this.effects.turnToPreviousChapter(previousChapter, chapter.chapterIndex, this.continuousVisibleScalar) ?
          { kind: 'started' } : { kind: 'busy' };
      }
      if (direction === 'next' && this.isContinuousScrollerAtEnd()) {
        const nextChapter = this.view.adjacentChapterIndex(chapter.chapterIndex, 1);
        if (nextChapter === undefined) {
          if (this.view.isUnknownCatalogEdge(chapter.chapterIndex, 'next')) {
            this.effects.requestCatalogForTurn(); return { kind: 'preparing' };
          }
          return { kind: 'boundary', edge: 'end' };
        }
        return this.effects.openPageTurnChapter(nextChapter, 0) ? { kind: 'started' } : { kind: 'busy' };
      }
      this.continuousProgrammaticScrollIntent?.();
      if (viewportFraction < 1) {
        this.continuousScroller.scrollBy(0, this.view.viewportHeight() * viewportFraction * (direction === 'next' ? 1 : -1));
      } else {
        this.continuousScroller.scrollPage({ next: direction === 'next', animation: !this.view.reducedMotion() });
      }
      return { kind: 'started' };
    } catch (_) {
      return { kind: 'busy' };
    }
  }
}

export interface ReaderReadingInputDeviceActors {
  readonly sourceSwitch: ReadingSourceSwitchOverlayHost;
  readonly chapterPresentation: ReaderReadingChapterPresentationHost;
  readonly geometry: ReaderControlGeometryHost;
  readonly recovery: ReaderReadingRecoveryHost;
  readonly selection: ReaderTextSelectionActivity;
  readonly progress: ReaderReadingProgressHost;
  readonly turn: ReaderPageTurnRuntimeHost;
  readonly control: ReaderControlDirectorySession;
  readonly directory: ReaderControlDirectoryOperationsHost;
  readonly mount: ReaderReadingMountHost;
  readonly playback: ReaderReadingPlaybackFlowHost;
  readonly surface: ReaderReadingSurfaceHost;
}

export interface ReaderReadingInputDeviceView {
  readonly session: () => ReadingSessionRenderSnapshot;
  readonly overlay: () => ReadingOverlayRenderSnapshot;
  readonly projection: () => ReadingPageTurnRenderSnapshot;
  readonly chrome: () => ReadingChromeRenderSnapshot;
  readonly foreground: () => boolean;
  readonly settings: () => ReaderSmartGestureSettings;
  readonly windowActive: () => boolean;
  readonly windowOverlay: () => boolean;
  readonly identityCurrent: () => boolean;
  readonly context: () => UIContext;
  readonly readerInputCurrent: () => boolean;
  readonly pageInputCurrent: () => boolean;
  readonly controlVisible: () => boolean;
  readonly controlObscured: () => boolean;
  readonly interactionBlocked: () => boolean;
  readonly sourceSwitchVisible: () => boolean;
  readonly sourceSwitchFailure: () => string;
  readonly sourceSwitchRollingBack: () => boolean;
  readonly openControl: (shortcut?: 'search' | 'directory') => void;
}

/** Registers the mounted native gesture source and admits hardware shortcuts
 * only while the reader's paper has input authority. */
export class ReaderReadingInputDevices {
  readonly native: HarmonySmartGestureHost = new HarmonySmartGestureHost();
  private readonly actors: ReaderReadingInputDeviceActors;
  private readonly view: ReaderReadingInputDeviceView;

  constructor(actors: ReaderReadingInputDeviceActors, view: ReaderReadingInputDeviceView) {
    this.actors = actors;
    this.view = view;
  }

  key(event: KeyEvent): boolean {
    const loading = this.actors.sourceSwitch.shouldShowPreparation() ||
      this.actors.chapterPresentation.shouldShowChapterLoading() || this.view.session().phase !== 'ready';
    const action = readerHardwareKeyboardShortcut(event, {
      bodyOwnsInput: this.view.pageInputCurrent() && !this.view.windowOverlay() &&
        !this.view.sourceSwitchVisible() && this.view.sourceSwitchFailure().length === 0 &&
        !this.view.sourceSwitchRollingBack() &&
        this.actors.geometry.temporaryLayer.length === 0 && !ReaderNativeAlertWindow.isPresented() &&
        this.view.overlay().sessionLaunch === undefined && !this.actors.recovery.requestCurrent(),
      inputFocused: readerControlKeyboardVisible(ReaderWindowCoordinator.metrics()),
      selectionActive: this.actors.selection.active(),
    });
    if (action === undefined) return false;
    if (loading && (action === 'next' || action === 'previous')) return false;
    if (action === 'back') this.actors.progress.requestExit();
    else if (action === 'next' || action === 'previous') this.actors.turn.input.request(action);
    else this.view.openControl(action);
    return true;
  }

  sync(): void {
    if (!this.view.session().mounted || !this.view.foreground() || !this.view.windowActive() || !this.view.settings().enabled ||
      !this.view.identityCurrent()) {
      this.native.detach();
      return;
    }
    try {
      this.native.attach(this.view.context(), {
        decide: (gesture: ReaderSmartGesture): ReaderSmartGestureAction => this.smartGestureDecision(gesture),
        dispatch: (action: ReaderSmartGestureAction): void => this.dispatchSmartGesture(action),
      });
    } catch (_) { this.native.detach(); }
  }

  private smartGestureDecision(gesture: ReaderSmartGesture): ReaderSmartGestureAction {
    const control = readerControlContentLocation(this.actors.control.visualSession());
    return readerSmartGestureAction(gesture, this.view.settings(), {
      foreground: this.view.readerInputCurrent(),
      controlsOpen: this.view.controlVisible() || this.view.overlay().sessionLaunch !== undefined,
      directoryOpen: control.level === 'secondary' && control.module === 'directory',
      sourceSwitchOpen: this.view.sourceSwitchVisible() || this.view.windowOverlay(),
      settingsOpen: control.level === 'secondary' && (control.module === 'settings' || control.module === 'appearance'),
      dialogOpen: this.actors.geometry.temporaryLayer.length > 0 || this.actors.recovery.requestCurrent() ||
        ReaderNativeAlertWindow.isPresented(),
      selectionActive: this.actors.selection.active(),
      zoomed: false,
      chapterLoading: this.view.session().phase !== 'ready' || this.actors.chapterPresentation.shouldShowChapterLoading() ||
        this.actors.directory.selection.ticket !== undefined || this.actors.turn.inputPhase() !== 'idle',
      sourceSwitching: this.view.sourceSwitchRollingBack() || this.view.sourceSwitchFailure().length > 0 ||
        this.actors.mount.gateway?.hasPendingSourceSwitch() === true,
      continuous: this.view.chrome().readerSettingsSnapshot.navigationMode === 'continuous',
    });
  }

  private dispatchSmartGesture(action: ReaderSmartGestureAction): void {
    if (action === 'back') this.actors.progress.requestExit();
    else if (action === 'toggleControls') this.view.openControl();
    else if (action === 'pageNext') this.actors.turn.input.request('next');
    else if (action === 'scrollNext') {
      this.actors.playback.manualInteraction();
      this.actors.surface.performContinuousPageTurn('next', READER_SMART_GESTURE_VIEWPORT_FRACTION);
    }
  }

  textSelectionEnabled(): boolean {
    if (!this.view.readerInputCurrent()) return false;
    return readerTextSelectionEnabled({
      configured: this.view.chrome().readerSettingsSnapshot.longPressSelectText,
      mounted: this.view.session().mounted,
      exitRequested: this.view.session().exitRequested,
      pageReady: this.view.session().phase === 'ready',
      controlVisible: this.view.controlVisible(),
      controlObscured: this.view.controlObscured(),
      interactionBlocked: this.view.interactionBlocked(),
      pageTurnActive: this.view.projection().pageTurnSettlementActive || this.actors.turn.prepared.prepared !== undefined ||
        this.actors.turn.pageTurn.gesture.phase === 'dragging' || this.actors.turn.pageTurn.gesture.phase === 'settling' ||
        this.actors.turn.pageTurn.hasRapidWork(),
      autoPageActive: this.actors.playback.automaticState().status !== 'stopped',
      ttsActive: readerTtsSessionBlocksAutoPageStart(this.view.session().ttsState.status),
    });
  }
}

export interface ReaderMountedReadingSceneActors {
  readonly surface: ReaderReadingSurfaceHost;
  readonly viewport: ReaderReadingViewportHost;
  readonly input: ReaderReadingInputDevices;
  readonly controls: ReaderReadingControlInteractionHost;
  readonly controlDirectory: ReaderControlDirectorySession;
  readonly controlGeometry: ReaderControlGeometryHost;
  readonly playback: ReaderReadingPlaybackFlowHost;
  readonly chapterPresentation: ReaderReadingChapterPresentationHost;
  readonly pageChrome: ReaderReadingPageChromeHost;
  readonly sourceSwitch: ReadingSourceSwitchOverlayHost;
  readonly bookmark: ReaderBookmarkInteractionHost;
  readonly turn: ReaderPageTurnRuntimeHost;
  readonly recovery: ReaderReadingRecoveryHost;
  readonly capsule: ReaderAuxiliarySessionHost;
  readonly preferences: ReaderReadingPreferencesHost;
  readonly speech: ReaderReadingSpeechHost;
  readonly mount: ReaderReadingMountHost;
  readonly progress: ReaderReadingProgressHost;
  readonly measured: ReaderMeasuredPagePublication;
}

export interface ReaderMountedReadingSceneView {
  readonly bookTurnSurfaceId: string;
  readonly inputRevision: () => number;
  readonly gestureDecision: (decision: ReaderPageGestureDecision) => ReaderPageGestureDecision;
  readonly selectionActivity: (owner: string, active: boolean) => void;
  readonly quoteCard: ReaderQuoteCardAction;
  readonly controlFrame: () => ReaderNativeControlFrameInput;
  readonly controlIntent: () => ReaderControlIntentHandler;
  readonly sessionLaunchMaterial: () => ReaderCustomSurfacePaint;
  readonly preferenceModule: () => string;
  readonly loadingTitle: () => string;
  readonly scheme: () => string;
  readonly reduceMotion: () => boolean;
  readonly windowChromeActive: () => boolean;
  readonly sourceSwitchFailure: () => string;
  readonly sourceSwitchScope: () => number;
  readonly sourceSwitchVisible: () => boolean;
  readonly sourceSwitchRollingBack: () => boolean;
  readonly sourceSwitchTransaction: () => string | undefined;
  readonly dismissSourceSwitchFailure: (scope: number) => void;
  readonly retrySourceSwitch: (scope: number) => void;
  readonly switchSource: (focus?: string) => void;
  readonly selection: () => number;
  readonly windowMetricsRevision: () => number;
  readonly bookmarkRecovery: () => ReadingDirectoryRecovery;
  readonly smartGesturesEnabled: () => boolean;
  readonly controlObscured: () => boolean;
  readonly expanded: () => boolean;
  readonly foreground: () => boolean;
  readonly sourceName: () => string;
  readonly sourceId: () => string;
  readonly bookId: () => string;
}

export interface ReaderMountedReadingSceneInput {
  readonly actors: ReaderMountedReadingSceneActors;
  readonly view: ReaderMountedReadingSceneView;
  readonly chrome: ReadingChromeRenderSnapshot;
  readonly session: ReadingSessionRenderSnapshot;
  readonly overlay: ReadingOverlayRenderSnapshot;
  readonly projection: ReadingPageTurnRenderSnapshot;
}

function readingStageWindowMetrics(_revision: number): ReaderWindowMetricsSnapshot {
  return ReaderWindowCoordinator.metrics();
}

function readingStageTtsHighlightCurrent(measured: ReaderMeasuredPagePublication, session: ReadingSessionRenderSnapshot,
  view: ReaderMountedReadingSceneView): boolean {
    const page = measured.page;
    if (!session.ttsFollowHighlight || page === undefined) return false;
    const key = page.paginationKey;
    if (key !== undefined) {
      return key.sourceId === view.sourceId() && key.bookId === view.bookId() &&
        session.ttsState.chapterIndex === key.chapterIndex && session.ttsState.contentVersion === key.contentVersion;
    }
    // An unindexed page can use the materialized chapter only while both
    // still belong to the same selection.
    return measured.selection === measured.materializedChapterSelectionToken &&
      measured.chapter !== undefined && session.ttsState.chapterIndex === measured.chapter.chapterIndex &&
      session.ttsState.contentVersion === measured.materializedContentVersion;
  }

@Builder
export function ReaderContinuousReadingPaint($$: ReaderMountedReadingSceneInput) {
  ReaderContinuousReadingStage({
    inputRevision: $$.projection.pageTurnInputRevision,
    inputCurrent: (revision: number): boolean =>
      revision === $$.view.inputRevision() && !$$.projection.textSelectionActive && $$.actors.controls.isReaderPageInteractionEnabled(),
    onInputLost: (revision: number): void => {
      if (revision === $$.view.inputRevision()) $$.actors.turn.input.retirePointer();
    },
    contentRevision: $$.projection.continuousRenderRevision,
    frameProvider: (): ReaderContinuousRenderFrame => $$.actors.surface.continuousRenderFrame(),
    onProgrammaticScrollReady: (begin: (() => void) | undefined): void => {
      $$.actors.surface.continuousProgrammaticScrollIntent = begin;
    },
    layout: $$.actors.viewport.readingLayout(),
    appearance: $$.actors.viewport.visibleReadingAppearance(),
    ttsHighlightStart: $$.actors.surface.continuousTtsHighlight($$.projection.continuousRenderRevision)?.start,
    ttsHighlightEnd: $$.actors.surface.continuousTtsHighlight($$.projection.continuousRenderRevision)?.end,
    autoPageHighlightStart: $$.actors.playback.autoPageHighlightFragment()?.startScalar,
    autoPageHighlightEnd: $$.actors.playback.autoPageHighlightFragment()?.endScalar,
    longPressSelectText: $$.actors.input.textSelectionEnabled(),
    selectionInputCurrent: (): boolean => $$.actors.input.textSelectionEnabled(),
    quoteCardAction: $$.view.quoteCard,
    onSelectionActivity: $$.view.selectionActivity,
    interactionEnabled: $$.actors.controls.isReaderPageInteractionEnabled(),
    onVisibleRangeChanged: $$.actors.sourceSwitch.observeContinuousRange($$.projection.continuousRenderRevision),
    onScrollStopped: (): void => $$.actors.surface.onContinuousScrollStopped(),
    onReachStart: (): void => $$.actors.surface.onContinuousReachStart(),
    onReachEnd: (): void => $$.actors.surface.onContinuousReachEnd(),
    onBoundaryDrag: (direction: ReaderPageTurnDirection): void => $$.actors.surface.onContinuousBoundaryDrag(direction),
    onTurn: (direction: ReaderPageTurnDirection): ReaderPageTurnOutcome => $$.actors.turn.input.request(direction),
    onOpenControl: (): void => $$.actors.controls.openReaderControl('continuous-tap'),
    onManualInteraction: (): void => $$.actors.surface.onContinuousManualInteraction(),
    onPointerStart: (pointer: number): boolean => $$.actors.turn.input.acquirePointer(pointer),
    onPointerEnd: (pointer: number): void => $$.actors.turn.input.releasePointer(pointer),
    onAnchorSamplerReady: (sample: (() => void) | undefined): void => {
      $$.actors.surface.continuousAnchorSampler = sample;
    },
    onScrollerReady: (scroller: Scroller | undefined): void => {
      $$.actors.surface.continuousScroller = scroller;
    },
  });
  ReaderFacingChapterColumn({ chapter: $$.actors.pageChrome.currentFacing($$.projection.pageTurnRenderRevision), layout: $$.actors.viewport.readingLayout(), appearance: $$.actors.viewport.visibleReadingAppearance() });
}

@Builder
export function ReaderPagedReadingPaint($$: ReaderMountedReadingSceneInput) {
  if ($$.actors.bookmark.pullMounted()) {
    ReaderBookmarkPaperWell({
      paperTop: $$.actors.bookmark.pullPaperTop(), offset: $$.actors.bookmark.pullOffset(),
      paperColor: readerThemeDefinition($$.actors.viewport.visibleReadingAppearance().activeTheme).paperStart,
      day: readerThemeDefinition($$.actors.viewport.visibleReadingAppearance().activeTheme).scheme === 'day',
      theme: $$.actors.viewport.visibleReadingAppearance().activeTheme,
      viewportWidth: $$.actors.viewport.readingLayout().viewportWidth,
      viewportHeight: $$.actors.viewport.readingLayout().viewportHeight,
      expanded: $$.actors.viewport.readingLayout().widthClass === 'expanded',
    });
    ReaderBookmarkCornerFeedback({
      host: $$.actors.bookmark, paperWell: true, visible: (!$$.actors.controls.controlVisible() && !$$.view.controlObscured()),
      continuous: false, reducedMotion: $$.view.reduceMotion(), revision: $$.projection.pageTurnRenderRevision,
    });
  }
  ReaderPageTurnStage({
    contentRevision: $$.projection.pageTurnRenderRevision,
    bookmarkPresentationRevision: $$.projection.bookmarkPresentationRevision,
    currentPageProvider: (): ReaderPageTurnRenderPage => $$.actors.pageChrome.currentPage(),
    currentPageSlot: $$.projection.pageTurnCurrentSlot,
    currentPageSnapshotId: $$.actors.turn.usesBookTurnSimulation() ? READER_BOOK_TURN_CURRENT_PAGE_SNAPSHOT_ID : '',
    previousPageProvider: (): ReaderPageTurnRenderPage | undefined => $$.actors.pageChrome.preparedPage('previous'),
    nextPageProvider: (): ReaderPageTurnRenderPage | undefined => $$.actors.pageChrome.preparedPage('next'),
    pageTurnStyle: $$.actors.turn.effectivePageTurnStyle(),
    turnDirection: $$.projection.pageTurnDirection,
    offsetX: $$.projection.pageTurnOffsetX,
    viewportWidth: $$.actors.viewport.pageTurnStageViewportWidth(),
    layout: $$.actors.viewport.readingLayout(),
    appearance: $$.actors.viewport.visibleReadingAppearance(),
    topInfoMovesWithPage: true,
    bookmarkMode: $$.actors.bookmark.feedbackMode($$.projection.pageTurnRenderRevision),
    bookmarkOpacity: $$.actors.bookmark.feedbackOpacity(),
    bookmarkRibbon: $$.actors.bookmark.ribbonFrame($$.projection.pageTurnRenderRevision),
    bookmarkRibbonHidden: $$.actors.bookmark.pullMounted(),
    bookmarkPullActive: $$.actors.bookmark.pullMounted(),
    ttsHighlightStart: readingStageTtsHighlightCurrent($$.actors.measured, $$.session, $$.view) ? $$.session.ttsState.charStart : undefined,
    ttsHighlightEnd: readingStageTtsHighlightCurrent($$.actors.measured, $$.session, $$.view) ? $$.session.ttsState.charEnd : undefined,
    autoPageHighlightStart: $$.actors.playback.autoPageHighlightFragment()?.startScalar,
    autoPageHighlightEnd: $$.actors.playback.autoPageHighlightFragment()?.endScalar,
    longPressSelectText: $$.actors.input.textSelectionEnabled(),
    selectionInputCurrent: (): boolean => $$.actors.input.textSelectionEnabled(),
    quoteCardAction: $$.view.quoteCard,
    onSelectionActivity: $$.view.selectionActivity,
    translateY: $$.actors.bookmark.pullOffset(),
    bookmarkPaperTop: $$.actors.bookmark.pullMounted() ? $$.actors.bookmark.pullPaperTop() : undefined,
    onCurrentPagePresented: (revision: number): void => {
      $$.actors.turn.presentation.onFrameScheduled(revision);
      $$.actors.sourceSwitch.pagePresented(revision);
    },
    onCurrentPageContentReady: (revision: number): void => $$.actors.turn.presentation.onContentReady(revision),
    onDynamicHighlights: (identity: string, rects: ReaderDynamicHighlightRect[]): void =>
      $$.actors.turn.presentation.updateHighlights(identity, rects),
  });
  if ($$.actors.bookmark.pullMounted() && (!$$.actors.controls.controlVisible() && !$$.view.controlObscured())) {
    ReaderPageBookmarkRibbon({
      x: $$.actors.bookmark.spineRibbonX(),
      paperTop: $$.actors.bookmark.pullPaperTop(),
      stretchY: $$.actors.bookmark.spineRibbonFrame($$.projection.pageTurnRenderRevision).stretchY,
      latchScaleY: $$.actors.bookmark.ribbonLatchScale(),
      offsetY: $$.actors.bookmark.spineRibbonFrame($$.projection.pageTurnRenderRevision).y,
      fillHeight: $$.actors.bookmark.spineRibbonFrame($$.projection.pageTurnRenderRevision).fillHeight,
      alpha: $$.actors.bookmark.spineRibbonFrame($$.projection.pageTurnRenderRevision).opacity,
      bookmarked: $$.actors.bookmark.feedbackFilled(),
      night: $$.actors.bookmark.markerNight(),
    });
  }
  if ($$.actors.turn.shouldMountBookTurnSurface()) {
    ReaderBookTurnSurface({
      componentId: $$.view.bookTurnSurfaceId,
      surfaceOpacity: $$.actors.turn.usesBookTurnSimulation() ? $$.projection.bookTurnSurfaceOpacity : 0,
      onSurfaceLoaded: (): void => $$.actors.turn.presentation.surfaceLoaded(),
    });
  }
}

@Builder
export function ReaderMountedReadingGestures($$: ReaderMountedReadingSceneInput) {
  ReaderPageInteractionLayer({
    inputRevision: $$.projection.pageTurnInputRevision,
    inputCurrent: (revision: number): boolean =>
      revision === $$.view.inputRevision() && !$$.projection.textSelectionActive && $$.actors.controls.isReaderPageInteractionEnabled(),
    onInputLost: (revision: number): void => {
      if (revision === $$.view.inputRevision()) $$.actors.turn.input.retirePointer();
    },
    onRegrab: (width: number, height: number, x: number, y: number, time: number,
      direction: ReaderPageTurnDirection): ReaderPageGestureState | undefined =>
      $$.actors.turn.input.regrab(width, height, x, y, time, direction),
    readinessRevision: $$.projection.pageTurnReadinessRevision + $$.projection.pageTurnRenderRevision,
    onPreparationNeeded: (direction: ReaderPageTurnDirection): void => $$.actors.turn.preparation.prepareHeld(direction),
    interactionEnabled: !$$.projection.textSelectionActive && $$.session.phase !== 'failed' &&
      $$.view.sourceSwitchFailure().length === 0 && !$$.actors.chapterPresentation.shouldShowChapterLoading() &&
      !$$.actors.sourceSwitch.shouldShowPreparation() &&
      ($$.chrome.readerSettingsSnapshot.navigationMode === 'paged' || !$$.actors.surface.hasContinuousRenderContent()) &&
      $$.actors.controls.isReaderPageInteractionEnabled(),
    tapOnly: $$.actors.turn.tapOnlyInput(),
    currentTapOnly: (): boolean => $$.actors.turn.tapOnlyInput(),
    viewportWidth: $$.chrome.viewportWidth,
    viewportHeight: $$.chrome.viewportHeight,
    allowTextSelection: $$.actors.input.textSelectionEnabled(),
    systemGestureLeftInset: $$.actors.viewport.readerSystemGestureLeftInset(),
    systemGestureRightInset: $$.actors.viewport.readerSystemGestureRightInset(),
    systemGestureBottomInset: $$.actors.viewport.readerSystemGestureBottomInset(),
    onTurn: (direction: ReaderPageTurnDirection): ReaderPageTurnOutcome => $$.actors.turn.input.request(direction),
    canStartTurn: (direction: ReaderPageTurnDirection): boolean => $$.actors.turn.input.canStart(direction),
    canStartBookmark: (): boolean => $$.actors.bookmark.canStartGesture(),
    onBookmarkStateChange: (state: ReaderPageGestureState): void => $$.actors.bookmark.updateGesture(state),
    onBookmarkRelease: (changed: boolean): void => $$.actors.bookmark.releaseGesture(changed),
    onBookmarkUnavailable: (reason: 'busy' | 'unavailable'): void => $$.actors.bookmark.gestureUnavailable(reason),
    onOpenControl: (): void => $$.actors.controls.openReaderControl('paged-tap'),
    onManualInteraction: (): void => $$.actors.playback.manualInteraction(),
    onPointerStart: (pointer: number): boolean => $$.actors.turn.input.acquirePointer(pointer),
    onPointerEnd: (pointer: number): void => $$.actors.turn.input.releasePointer(pointer),
    onDeferredSegmentStart: (): boolean => $$.actors.turn.input.reserveDeferred(),
    onDeferredSegmentResolve: (intent: ReaderPageTapIntent | undefined): void => $$.actors.turn.input.resolveDeferred(intent),
    onDeferredSegmentPromote: (): void => $$.actors.turn.pageTurn.releaseDeferredPointer(),
    onGestureStateChange: (state: ReaderPageGestureState): void => $$.actors.turn.input.gestureChanged(state),
    onGestureDecision: $$.view.gestureDecision,
  });
}

interface ReaderReadingChromeLaunch {
  readonly width: number;
  readonly height: number;
  readonly incomingOpacity: number;
  readonly footerOpacity: number;
  readonly footerOffset: number;
  readonly exitProgress: number;
  readonly opacity: number;
  readonly reduceMotion: boolean;
}

interface ReaderReadingPinnedChromeInput {
  readonly snapshot: ReaderPageChromeSnapshot;
  readonly layout: ReaderReadingLayoutSnapshot;
  readonly appearance: ReaderAppearanceSnapshot;
  readonly launch?: ReaderReadingChromeLaunch;
}

@Builder
function ReaderReadingPinnedChrome($$: ReaderReadingPinnedChromeInput) {
  ReaderPageChrome({
    isSessionOverlay: $$.launch !== undefined,
    topStartText: $$.snapshot.topStartText,
    topEndText: $$.snapshot.topEndText,
    batteryPercent: $$.snapshot.batteryPercent,
    bottomStartText: $$.snapshot.bottomStartText,
    bottomEndText: $$.snapshot.bottomEndText,
    sessionVisible: $$.launch !== undefined || $$.snapshot.sessionVisible,
    sessionWidth: $$.launch?.width ?? $$.snapshot.sessionWidth,
    sessionHeight: $$.launch?.height ?? $$.snapshot.sessionHeight,
    layout: $$.layout,
    appearance: $$.appearance,
    incomingOpacity: $$.launch?.incomingOpacity ?? 1,
    footerOpacity: $$.launch?.footerOpacity ?? 1,
    footerTranslateX: $$.launch?.footerOffset ?? 0,
    sessionExitProgress: $$.launch?.exitProgress ?? 0,
  }).opacity($$.launch?.opacity ?? 1)
    .zIndex($$.launch === undefined ? 1 : 8)
    .hitTestBehavior(HitTestMode.None)
    .transition($$.launch?.reduceMotion === true ? TransitionEffect.asymmetric(
      TransitionEffect.OPACITY.animation(readerMotionReducedFadeParam()), TransitionEffect.IDENTITY) :
      TransitionEffect.IDENTITY);
}

/** The mounted reading paper keeps the stage, controls, input overlay, and
 * feedback siblings in their native compositor order. */
@Builder
export function ReaderMountedReadingScene($$: ReaderMountedReadingSceneInput) {
    Stack({ alignContent: Alignment.TopStart }) {
      // The normal paper and controls own loading and recoverable errors too.
      if (readerRenderStageKind($$.chrome.readerSettingsSnapshot.navigationMode, $$.actors.surface.hasContinuousRenderContent()) === 'continuous') {
        ReaderContinuousReadingPaint({
          actors: $$.actors, view: $$.view, chrome: $$.chrome, session: $$.session, overlay: $$.overlay,
          projection: $$.projection,
        });
        // Session launch already owns one shared chrome overlay. Ordinary
        // continuous chrome remains a stationary sibling of the scrolling List.
        if ($$.overlay.sessionLaunch === undefined) {
          ReaderReadingPinnedChrome({
            snapshot: $$.actors.surface.continuousPageChromeSnapshot($$.projection.continuousRenderRevision,
              $$.chrome.continuousChromeProgressText),
            layout: $$.actors.viewport.readingLayout(), appearance: $$.actors.viewport.visibleReadingAppearance(),
          });
        }
      } else {
        ReaderPagedReadingPaint({
          actors: $$.actors, view: $$.view, chrome: $$.chrome, session: $$.session, overlay: $$.overlay,
          projection: $$.projection,
        });
      }
      if ($$.overlay.sourceSwitchRevealOpacity > 0 && $$.actors.sourceSwitch.completionDisplayCurrent()) {
        ReaderSourceSwitchOverlay({ opacity: $$.overlay.sourceSwitchRevealOpacity,
          theme: $$.actors.viewport.visibleReadingAppearance().activeTheme, expanded: $$.actors.viewport.readingLayout().widthClass === 'expanded' });
      }
      // Reader Control (RC-READER-CONTROL-01): tapping the center vertical band
      // raises the control layer, which overlays the reading surface.
      // The Panel stays mounted, but only this Host's linked session owns
      // routes, held input, the transition and committed close revision.
      ReaderControlDirectoryHost({
        owner: $$.actors.controlDirectory,
        frameSync: $$.actors.controlDirectory.syncPanelFrame($$.view.controlFrame() as ReaderNativeControlFrameInput),
        onIntent: $$.view.controlIntent(),
      })
        // The control overlay, including its transparent outside-tap owner,
        // must sit above selectable reading Text nodes on every control route.
        // The persistent launch capsule also needs its parent above the raw
        // page sibling; its own zIndex only orders children inside this host.
        .zIndex($$.overlay.sessionLaunch !== undefined ? 8 : 7)
        // Keep the control bar rendered beneath SourceSwitchPanel's scrim while
        // ReaderShell disables input, focus, and accessibility on readingContent.
        .hitTestBehavior(HitTestMode.Transparent);
      if ($$.overlay.sessionLaunch !== undefined) {
        ReaderSessionLaunchStage({
          fontScale: $$.actors.viewport.readingLayout().systemFontScale,
          sample: $$.overlay.sessionLaunch.sample, sessionState: $$.actors.capsule.sessionLaunchBusinessStatus(),
          desiredPlaying: $$.overlay.sessionLaunch.desiredPlaying, countdown: $$.actors.playback.automaticState().remainingSeconds,
          interactionEnabled: !$$.projection.pageTurnInputOwned && $$.overlay.sessionLaunch.ownership === 'stage' &&
            $$.overlay.sessionLaunch.sourceTransfer === 'presenting',
          ownsSourceRegion: $$.overlay.sessionLaunch.ownership === 'stage' || $$.overlay.sessionLaunch.ownership === 'handoffPending',
          material: $$.view.sessionLaunchMaterial(),
          sourceSurfaceColor: readerAppColor('TOK_READ_CARD_EMPHASIS', $$.view.scheme()),
          sourceBorderColor: readerAppColor('TOK_LINE_STRONG', $$.view.scheme()),
          sourceBorderWidth: TOK_BORDER_W, themeScheme: $$.view.scheme(),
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
              state: $$.actors.capsule.sourceTtsState, timerMode: $$.session.ttsTimerMode,
              timerMinutes: $$.session.ttsTimerMinutes, timerSeconds: $$.session.ttsTimerSeconds,
              engine: $$.session.ttsEngine, language: $$.session.ttsLanguage, person: $$.session.ttsPerson,
              voiceOptions: $$.session.ttsVoiceOptions, followHighlight: $$.session.ttsFollowHighlight,
            },
          },
          onToggle: (): void => $$.actors.capsule.toggleSessionCapsule(),
        }).id('reader-session-launch-fade-owner')
          .opacity($$.overlay.sessionLaunch.sourceTransfer === 'presenting' ? $$.overlay.sessionLaunchStageOpacity : 0).zIndex(8)
          // Pass uncovered touches to the page. The capsule button consumes its own pointer stream.
          .hitTestBehavior(HitTestMode.Transparent)
          .visibility($$.view.controlObscured() ? Visibility.Hidden : Visibility.Visible)
          .transition($$.view.reduceMotion() ? TransitionEffect.asymmetric(
            TransitionEffect.OPACITY.animation(readerMotionReducedFadeParam()), TransitionEffect.IDENTITY) :
            TransitionEffect.IDENTITY);
      }
      // Keep the raw page interaction owner mounted while the control session
      // opens/closes. Switching this full-screen node in the same commit as a
      // control dismiss can leave an empty compositor frame. It is inert via
      // hitTestMode.None while controls are visible, and the navigation-mode
      // gate preserves continuous-scroll ownership.
      // Tap and horizontal pan share one pointer owner and one previous/next
      // request path. Slide uses an already measured neighbour; none/cold
      // fallbacks still use the existing committed pagination flow.
      ReaderMountedReadingGestures({
        actors: $$.actors, view: $$.view, chrome: $$.chrome, session: $$.session, overlay: $$.overlay,
        projection: $$.projection,
      });
      ReaderBookmarkCornerFeedback({
          host: $$.actors.bookmark, paperWell: false, visible: !$$.actors.controls.controlVisible() && !$$.view.controlObscured(),
          continuous: readerRenderStageKind($$.chrome.readerSettingsSnapshot.navigationMode, $$.actors.surface.hasContinuousRenderContent()) === 'continuous',
          reducedMotion: $$.view.reduceMotion(), revision: $$.projection.pageTurnRenderRevision,
        });
      // A visible system status bar owns this measured band, both during
      // ordinary reading and while controls are presented. Cover any retained
      // page-owned information text before painting native system chrome.
      if ($$.view.windowChromeActive() &&
        !$$.view.controlObscured() &&
        ($$.chrome.windowControlsPresented || $$.chrome.readerSettingsSnapshot.hideStatusBar !== true)) {
        // Read the observed revision inside the child update function: a static
        // metrics getter alone never subscribes this paint node to later measures.
        // Keep the status paper above the page-owned ReaderPageChrome and the
        // control panel's transparent backdrop. The native status bar and this
        // exact measured crop are one visual band, so a stale/transparent page
        // info layer must never bleed through while the system bar is visible.
        ReaderStatusBarPaper({
          theme: $$.chrome.appearanceSnapshot.activeTheme,
          fallbackColor: readerAppearanceThemeStyle($$.chrome.appearanceSnapshot.activeTheme).paperStart,
          viewportWidth: $$.actors.viewport.readingLayout().viewportWidth,
          viewportHeight: $$.actors.viewport.readingLayout().viewportHeight,
          statusRect: readingStageWindowMetrics($$.view.windowMetricsRevision()).statusBarRect,
          expanded: $$.actors.viewport.readingLayout().widthClass === 'expanded',
          overlayTintColor: !$$.chrome.windowControlsPresented && $$.actors.bookmark.pullMounted() ?
            readerBookmarkWellTint(readerThemeDefinition($$.chrome.appearanceSnapshot.activeTheme).scheme === 'day') : '',
          overlayOpacity: !$$.chrome.windowControlsPresented ?
            readerBookmarkWellOpacity($$.actors.bookmark.pullOffset()) : 0,
        }).id('reader-status-bar-underlay').zIndex(10).hitTestBehavior(HitTestMode.None);
      }
      if ($$.actors.chapterPresentation.shouldShowChapterLoading()) {
        ReaderChapterLoadingState({
          theme: $$.chrome.appearanceSnapshot.activeTheme,
          expanded: $$.view.expanded(),
          chapterTitle: $$.view.loadingTitle(),
          active: $$.view.foreground(),
          reduceMotion: $$.view.reduceMotion(),
          topInset: readerVisualSafeTop(readingStageWindowMetrics($$.view.windowMetricsRevision())),
          leftInset: readerInteractiveSafeLeft(readingStageWindowMetrics($$.view.windowMetricsRevision())),
          onBack: (): void => { if ($$.actors.controls.readerInputIsCurrent()) $$.actors.progress.beginExit(); },
          onToggleControl: (): void => $$.actors.controls.openReaderControl(),
          onSwitchSource: $$.view.sourceId() !== 'local' ? (): void =>
            $$.view.switchSource(sourceSwitchTriggerFocusId($$.view.sourceId(), $$.view.bookId(), 'reader-recovery')) : undefined,
        }).zIndex(6);
      }
      if ($$.session.phase === 'failed' || $$.view.sourceSwitchFailure().length > 0) {
        ReaderReadingFailureSurface({
          theme: $$.chrome.appearanceSnapshot.activeTheme,
          layout: { width: $$.actors.viewport.readingLayout().bodyWidth(), height: $$.actors.viewport.readingLayout().bodyHeight(false),
            left: $$.actors.viewport.readingLayout().contentLeft, top: $$.actors.viewport.readingLayout().contentTop },
          sourceSwitchFailureMessage: $$.view.sourceSwitchFailure(),
          failureHint: $$.overlay.failureHint,
          sourceSwitchScopeId: $$.view.sourceSwitchScope(),
          recoveryGeneration: $$.overlay.readerRecoveryView.visible && $$.overlay.readerRecoveryView.canRetry ?
            $$.overlay.readerRecoveryView.generation : undefined,
          recoveryActionLabel: $$.overlay.readerRecoveryActionLabel,
          rollbackInFlight: $$.view.sourceSwitchRollingBack(),
          rollbackTarget: $$.session.phase === 'failed' && $$.view.sourceSwitchTransaction() !== undefined ?
            { transactionId: $$.view.sourceSwitchTransaction(), scopeId: $$.view.sourceSwitchScope(),
              selectionToken: $$.view.selection() } : undefined,
          switchSourceFocusId: $$.view.sourceId() !== 'local' ?
            sourceSwitchTriggerFocusId($$.view.sourceId(), $$.view.bookId(), 'reader-recovery') : undefined,
          onRetryFailedSourceSwitch: (scopeId: number): void => $$.view.retrySourceSwitch(scopeId),
          onRetryRecovery: (generation: number): void => $$.actors.recovery.retryNoticeFromFailureSurface(generation),
          onRetryReading: (): void => $$.actors.recovery.retryReadingFromFailureSurface(),
          onOpenSettings: (): void => $$.actors.controls.openReaderControl(),
          onDismissSourceSwitchFailure: (scopeId: number): void => $$.view.dismissSourceSwitchFailure(scopeId),
          onRollbackSourceSwitch: (target: ReaderSourceSwitchRecoveryTarget): void => $$.actors.recovery.rollbackSourceSwitch(target),
          onSwitchSource: (): void => $$.view.switchSource(sourceSwitchTriggerFocusId($$.view.sourceId(), $$.view.bookId(), 'reader-recovery')),
        });
      }
      if ($$.overlay.sessionLaunch === undefined && $$.actors.capsule.shouldShowSessionCapsule()) {
        ReaderSessionCapsule({
          type: $$.actors.capsule.sessionCapsuleType(), sessionState: $$.actors.capsule.sessionCapsuleState(), countdown: $$.actors.capsule.sessionCapsuleCountdown(),
          themeScheme: $$.view.scheme(),
          fontScale: $$.actors.viewport.readingLayout().systemFontScale,
          measurementIdentity: $$.actors.capsule.sessionCapsuleMeasurementIdentity($$.actors.capsule.sessionCapsuleType()),
          interactionEnabled: !$$.projection.pageTurnInputOwned,
          onToggle: (): void => $$.actors.capsule.toggleSessionCapsule(),
          onMeasured: (width: number, height: number, identity: string, type: ReaderSessionCapsuleType): void =>
            $$.actors.capsule.onSessionCapsuleMeasured(identity, type, width, height),
        }).position({ x: $$.actors.capsule.sessionCapsuleLayout().sessionX, y: $$.actors.capsule.sessionCapsuleLayout().sessionY }).zIndex(8);
      }
      if ($$.overlay.sessionLaunch?.sourceTransfer === 'presenting') {
        ReaderReadingPinnedChrome({
          snapshot: $$.actors.capsule.sessionChromeForPresentation($$.chrome.continuousChromeProgressText),
          layout: $$.actors.viewport.readingLayout(), appearance: $$.actors.viewport.visibleReadingAppearance(),
          launch: {
            width: $$.overlay.sessionLaunch.geometry.capsuleWidth,
            height: $$.actors.capsule.sessionCapsuleMetrics().targetHeight,
            incomingOpacity: $$.overlay.sessionLaunch.sample.immersiveOpacity,
            footerOpacity: $$.overlay.sessionLaunchFooterExiting ? $$.overlay.sessionLaunchFooterOpacity : $$.overlay.sessionLaunch.sample.footerOpacity,
            footerOffset: $$.overlay.sessionLaunchFooterExiting ? $$.overlay.sessionLaunchFooterOffset : $$.overlay.sessionLaunch.sample.footerTranslateX,
            exitProgress: $$.overlay.sessionLaunchFooterExitProgress,
            opacity: $$.overlay.sessionLaunchFooterExiting ? 1 : $$.overlay.sessionLaunchStageOpacity,
            reduceMotion: $$.view.reduceMotion(),
          },
        });
      }
      if ($$.actors.sourceSwitch.shouldShowPreparation()) {
        SourceSwitchProgress({
          sourceName: $$.view.sourceName(),
          chapterTitle: $$.actors.measured.chapter?.chapterTitle || $$.chrome.chapterTitle,
          statusText: '正在载入章节…',
          reduceMotion: $$.view.reduceMotion(),
          active: $$.view.windowChromeActive(),
          topInset: readerVisualSafeTop(readingStageWindowMetrics($$.view.windowMetricsRevision())),
          bottomInset: readerInteractiveSafeBottom(readingStageWindowMetrics($$.view.windowMetricsRevision())),
          rollbackBusy: $$.view.sourceSwitchRollingBack(),
          onToggleControl: (): void => $$.actors.controls.openReaderControl(),
          onSwitchSource: $$.view.sourceId() !== 'local' ? (): void =>
            $$.view.switchSource(sourceSwitchTriggerFocusId($$.view.sourceId(), $$.view.bookId(), 'reader-recovery')) : undefined,
          onRollback: $$.view.sourceSwitchTransaction() !== undefined ? (): void => {
            const transactionId = $$.view.sourceSwitchTransaction();
            if (transactionId !== undefined) {
              $$.actors.recovery.rollbackSourceSwitch({
                transactionId,
                scopeId: $$.view.sourceSwitchScope(),
                selectionToken: $$.view.selection(),
              });
            }
          } : undefined,
          onBack: (): void => { if ($$.actors.controls.readerInputIsCurrent()) $$.actors.progress.beginExit(); },
        }).zIndex(6);
      }
      if (!$$.view.sourceSwitchVisible() && $$.actors.recovery.hasContent()) {
        ReaderRecoveryOverlay({
          overlayId: $$.actors.recovery.overlayId(),
          widthVp: $$.actors.controlGeometry.layout($$.view.windowMetricsRevision()).topBarWidth,
          maxHeightVp: $$.actors.recovery.overlayMaxHeight(),
          leftVp: ($$.chrome.viewportWidth - $$.actors.controlGeometry.layout($$.view.windowMetricsRevision()).topBarWidth) / 2,
          topVp: $$.actors.recovery.overlayTop(),
          interactionEnabled: $$.actors.recovery.inputCurrent(),
          bookmarkRecovery: $$.view.bookmarkRecovery(), bookmarkIdentity: $$.actors.recovery.bookmarkIdentity(),
          offlineIdentity: $$.actors.recovery.offlineIdentity(),
          readerNotice: $$.overlay.readerRecoveryView, readerNoticeActionLabel: $$.overlay.readerRecoveryActionLabel,
          settingsNotice: $$.overlay.readerSettingsRecovery, settingsNoticeBusy: $$.overlay.readerSettingsRecoveryBusy,
          appearanceNotice: $$.overlay.appearanceSaveRecovery, appearanceNoticeBusy: $$.overlay.appearanceSaveRecoveryBusy,
          ttsPreferencesNotice: $$.overlay.ttsPreferencesRecovery, ttsPreferencesNoticeBusy: $$.overlay.ttsPreferencesRecoveryBusy,
          ttsConfigurationNotice: $$.overlay.ttsConfigurationRecovery, replaceNotice: $$.overlay.replaceRecovery,
          replaceNoticeVisible: $$.overlay.replaceRecovery.visible && $$.view.preferenceModule() !== 'replace',
          inputCurrent: (): boolean => $$.actors.recovery.inputCurrent(),
          bookmarkCurrent: (identity: string): boolean => identity === $$.actors.recovery.bookmarkIdentity(),
          offlineCurrent: (identity: string): boolean => identity === $$.actors.recovery.offlineIdentity(),
          onBookmarkAction: (identity: string, continuing: boolean): void => $$.actors.recovery.reconcileBookmarks(identity, continuing),
          onOfflineAction: (identity: string, generation: number, presentation: string, continuing: boolean): void =>
            $$.actors.recovery.reconcileOffline(identity, generation, presentation, continuing),
          onReaderNoticeAction: (generation: number): void => $$.actors.recovery.reconcile(generation),
          onPreferenceNoticeAction: (domain: 'settings' | 'tts', generation: number): void => {
            if (domain === 'settings') $$.actors.preferences.retryReaderSettingsRecovery(generation);
            else $$.actors.speech.retryPreferences(generation);
          },
          onAppearanceNoticeAction: (generation: number): void => $$.actors.preferences.retryAppearanceSaveRecovery(generation),
          onTtsConfigurationNoticeAction: (generation: number): void => $$.actors.speech.openTtsConfigurationRecovery(generation),
          onReplaceNoticeAction: (generation: number): void => $$.actors.controls.openReplaceRecovery(generation),
        }).zIndex(12)
          .hitTestBehavior($$.actors.recovery.inputCurrent() ? HitTestMode.Transparent : HitTestMode.None);
      }
    }
    .width('100%')
    .height('100%')
    .id('reader-reading-stage')
    .customProperty(READER_LAYOUT_READING_PAPER, READER_LAYOUT_DEBUG_BUILD ? $$.actors.viewport.visibleReadingAppearance().activeTheme : undefined)
    .focusable(true)
    .defaultFocus(true)
    .onKeyEvent((event: KeyEvent): boolean => $$.actors.input.key(event))
    .attributeModifier(new ReaderSmartGestureShortcut($$.view.smartGesturesEnabled()))
    .onAppear((): void => $$.actors.input.sync())
    .clip(true)
    .onTouch((event: TouchEvent): void => $$.actors.controlGeometry.onBackdropTouch(event))
    .onAreaChange((_oldValue: Area, newValue: Area): void => {
      const lifecycleToken = $$.actors.mount.lifecycleToken;
      if (!$$.actors.mount.isSessionActive(lifecycleToken)) {
        return;
      }
      const width = $$.actors.viewport.numericAreaLength(newValue.width);
      const height = $$.actors.viewport.numericAreaLength(newValue.height);
      $$.actors.viewport.admitReaderViewportSize(width, height, lifecycleToken);
      $$.actors.controls.publishControlVerificationReady();
    });
  }
