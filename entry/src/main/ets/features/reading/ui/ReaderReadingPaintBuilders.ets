import { readerThemeDefinition } from '../../../ui/foundation/ReaderThemeRegistry';
import type { ReaderAppearanceSnapshot } from '../application/ReaderAppearanceState';
import type { ReaderQuoteCardAction } from '../application/ReaderShareActions';
import type { ReaderPageTurnStyle } from '../../../common/reading/ReaderSettingsState';
import type { PreparedReaderPageTurn } from '../presentation/ReaderPagePresentationModels';
import { ReaderBookTurnSurface } from './ReaderBookTurnSurface';
import { ReaderBookmarkPaperWell } from './ReaderBookmarkFeedbackPaint';
import { ReaderBookmarkCornerFeedback, type ReaderBookmarkInteractionHost } from './ReaderBookmarkInteractionHost';
import { ReaderPageBookmarkRibbon } from './ReaderPageBookmarkRibbon';
import { ReaderContinuousReadingStage, type ReaderContinuousRenderFrame } from './ReaderContinuousReadingStage';
import type { ReaderDynamicHighlightRect } from './ReaderDynamicHighlight';
import { ReaderFacingChapterColumn } from './ReaderFacingChapter';
import type { ReaderFacingChapter } from './ReaderFacingChapterPreview';
import type { ReaderReadingLayoutSnapshot } from './ReaderLayoutGeometry';
import { ReaderPageInteractionLayer } from './ReaderPageInteractionLayer';
import type {
  ReaderPageGestureDecision,
  ReaderPageGestureState,
  ReaderPageTapIntent,
  ReaderPageTurnDirection,
  ReaderPageTurnOutcome,
} from './ReaderPageGestureState';
import type { ReaderPageTurnInputHost } from './ReaderPageTurnInputHost';
import { READER_BOOK_TURN_CURRENT_PAGE_SNAPSHOT_ID } from './ReaderPageTurnNativeHost';
import type { ReaderPageTurnPreparationHost } from './ReaderPageTurnPreparationHost';
import type { ReaderPageTurnPresentation } from './ReaderPageTurnPresentation';
import { ReaderPageTurnStage, type ReaderPageTurnRenderPage } from './ReaderPageTurnStage';
import type { ReaderReadingSurfaceHostPort as ReaderReadingSurfaceHost } from './ReaderReadingHostContracts';
import type { ReadingPageTurnRenderSnapshot } from './ReadingRenderSnapshots';

export interface ReaderReadingStageActors {
  readonly surface: ReaderReadingSurfaceHost;
  readonly bookmark: ReaderBookmarkInteractionHost;
  readonly input: ReaderPageTurnInputHost;
  readonly turn: ReaderPageTurnPresentation<PreparedReaderPageTurn>;
  readonly preparation: () => ReaderPageTurnPreparationHost;
  readonly releaseDeferredPointer: () => void;
  readonly framePresented: (revision: number) => void;
  readonly openControl: (origin: 'continuous-tap' | 'paged-tap') => void;
  readonly manualInteraction: () => void;
  readonly gestureDecision: (decision: ReaderPageGestureDecision) => ReaderPageGestureDecision;
  readonly interactionEnabled: () => boolean;
  readonly textSelectionEnabled: () => boolean;
  readonly inputRevision: () => number;
  readonly tapOnly: () => boolean;
  readonly currentPage: () => ReaderPageTurnRenderPage;
  readonly neighbourPage: (direction: ReaderPageTurnDirection) => ReaderPageTurnRenderPage | undefined;
  readonly selectionActivity: (owner: string, active: boolean) => void;
  readonly quoteCard: ReaderQuoteCardAction;
}

interface ReaderReadingBodyPaint {
  readonly projection: ReadingPageTurnRenderSnapshot;
  readonly actors: ReaderReadingStageActors;
  readonly layout: ReaderReadingLayoutSnapshot;
  readonly appearance: ReaderAppearanceSnapshot;
  readonly textSelectionEnabled: boolean;
  readonly autoHighlightStart: number | undefined;
  readonly autoHighlightEnd: number | undefined;
}

export interface ReaderContinuousReadingPaintFacts extends ReaderReadingBodyPaint {
  readonly interactionEnabled: boolean;
  readonly facingChapter: ReaderFacingChapter | undefined;
  readonly rangeObserved: (start: number, end: number, progress: number) => void;
}

export interface ReaderPagedReadingPaintFacts extends ReaderReadingBodyPaint {
  readonly showCornerFeedback: boolean;
  readonly reducedMotion: boolean;
  readonly simulation: boolean;
  readonly pageTurnStyle: ReaderPageTurnStyle;
  readonly pageTurnViewportWidth: number;
  readonly ttsHighlightStart: number | undefined;
  readonly ttsHighlightEnd: number | undefined;
  readonly mountBookTurnSurface: boolean;
  readonly bookTurnSurfaceId: string;
}

export interface ReaderMountedReadingInput {
  readonly projection: ReadingPageTurnRenderSnapshot;
  readonly actors: ReaderReadingStageActors;
  readonly interactionEnabled: boolean;
  readonly textSelectionEnabled: boolean;
  readonly tapOnly: boolean;
  readonly width: number;
  readonly height: number;
  readonly systemLeft: number;
  readonly systemRight: number;
  readonly systemBottom: number;
}

@Builder
export function ReaderContinuousReadingPaint($$: ReaderContinuousReadingPaintFacts) {
  ReaderContinuousReadingStage({
    inputRevision: $$.projection.pageTurnInputRevision,
    inputCurrent: (revision: number): boolean =>
      revision === $$.actors.inputRevision() && !$$.projection.textSelectionActive && $$.actors.interactionEnabled(),
    onInputLost: (revision: number): void => {
      if (revision === $$.actors.inputRevision()) $$.actors.input.retirePointer();
    },
    contentRevision: $$.projection.continuousRenderRevision,
    frameProvider: (): ReaderContinuousRenderFrame => $$.actors.surface.continuousRenderFrame(),
    onProgrammaticScrollReady: (begin: (() => void) | undefined): void => {
      $$.actors.surface.continuousProgrammaticScrollIntent = begin;
    },
    layout: $$.layout,
    appearance: $$.appearance,
    ttsHighlightStart: $$.actors.surface.continuousTtsHighlight($$.projection.continuousRenderRevision)?.start,
    ttsHighlightEnd: $$.actors.surface.continuousTtsHighlight($$.projection.continuousRenderRevision)?.end,
    autoPageHighlightStart: $$.autoHighlightStart,
    autoPageHighlightEnd: $$.autoHighlightEnd,
    longPressSelectText: $$.textSelectionEnabled,
    selectionInputCurrent: $$.actors.textSelectionEnabled,
    quoteCardAction: $$.actors.quoteCard,
    onSelectionActivity: $$.actors.selectionActivity,
    interactionEnabled: $$.interactionEnabled,
    onVisibleRangeChanged: $$.rangeObserved,
    onScrollStopped: (): void => $$.actors.surface.onContinuousScrollStopped(),
    onReachStart: (): void => $$.actors.surface.onContinuousReachStart(),
    onReachEnd: (): void => $$.actors.surface.onContinuousReachEnd(),
    onBoundaryDrag: (direction: ReaderPageTurnDirection): void => $$.actors.surface.onContinuousBoundaryDrag(direction),
    onTurn: (direction: ReaderPageTurnDirection): ReaderPageTurnOutcome => $$.actors.input.request(direction),
    onOpenControl: (): void => $$.actors.openControl('continuous-tap'),
    onManualInteraction: (): void => $$.actors.surface.onContinuousManualInteraction(),
    onPointerStart: (pointer: number): boolean => $$.actors.input.acquirePointer(pointer),
    onPointerEnd: (pointer: number): void => $$.actors.input.releasePointer(pointer),
    onAnchorSamplerReady: (sample: (() => void) | undefined): void => {
      $$.actors.surface.continuousAnchorSampler = sample;
    },
    onScrollerReady: (scroller: Scroller | undefined): void => {
      $$.actors.surface.continuousScroller = scroller;
    },
  });
  ReaderFacingChapterColumn({ chapter: $$.facingChapter, layout: $$.layout, appearance: $$.appearance });
}

@Builder
export function ReaderPagedReadingPaint($$: ReaderPagedReadingPaintFacts) {
  if ($$.actors.bookmark.pullMounted()) {
    ReaderBookmarkPaperWell({
      paperTop: $$.actors.bookmark.pullPaperTop(), offset: $$.actors.bookmark.pullOffset(),
      paperColor: readerThemeDefinition($$.appearance.activeTheme).paperStart,
      day: readerThemeDefinition($$.appearance.activeTheme).scheme === 'day',
      theme: $$.appearance.activeTheme,
      viewportWidth: $$.layout.viewportWidth,
      viewportHeight: $$.layout.viewportHeight,
      expanded: $$.layout.widthClass === 'expanded',
    });
    ReaderBookmarkCornerFeedback({
      host: $$.actors.bookmark, paperWell: true, visible: $$.showCornerFeedback,
      continuous: false, reducedMotion: $$.reducedMotion, revision: $$.projection.pageTurnRenderRevision,
    });
  }
  ReaderPageTurnStage({
    contentRevision: $$.projection.pageTurnRenderRevision,
    bookmarkPresentationRevision: $$.projection.bookmarkPresentationRevision,
    currentPageProvider: $$.actors.currentPage,
    currentPageSlot: $$.projection.pageTurnCurrentSlot,
    currentPageSnapshotId: $$.simulation ? READER_BOOK_TURN_CURRENT_PAGE_SNAPSHOT_ID : '',
    previousPageProvider: (): ReaderPageTurnRenderPage | undefined => $$.actors.neighbourPage('previous'),
    nextPageProvider: (): ReaderPageTurnRenderPage | undefined => $$.actors.neighbourPage('next'),
    pageTurnStyle: $$.pageTurnStyle,
    turnDirection: $$.projection.pageTurnDirection,
    offsetX: $$.projection.pageTurnOffsetX,
    viewportWidth: $$.pageTurnViewportWidth,
    layout: $$.layout,
    appearance: $$.appearance,
    topInfoMovesWithPage: true,
    bookmarkMode: $$.actors.bookmark.feedbackMode($$.projection.pageTurnRenderRevision),
    bookmarkOpacity: $$.actors.bookmark.feedbackOpacity(),
    bookmarkRibbon: $$.actors.bookmark.ribbonFrame($$.projection.pageTurnRenderRevision),
    bookmarkRibbonHidden: $$.actors.bookmark.pullMounted(),
    bookmarkPullActive: $$.actors.bookmark.pullMounted(),
    ttsHighlightStart: $$.ttsHighlightStart,
    ttsHighlightEnd: $$.ttsHighlightEnd,
    autoPageHighlightStart: $$.autoHighlightStart,
    autoPageHighlightEnd: $$.autoHighlightEnd,
    longPressSelectText: $$.textSelectionEnabled,
    selectionInputCurrent: $$.actors.textSelectionEnabled,
    quoteCardAction: $$.actors.quoteCard,
    onSelectionActivity: $$.actors.selectionActivity,
    translateY: $$.actors.bookmark.pullOffset(),
    bookmarkPaperTop: $$.actors.bookmark.pullMounted() ? $$.actors.bookmark.pullPaperTop() : undefined,
    onCurrentPagePresented: $$.actors.framePresented,
    onCurrentPageContentReady: (revision: number): void => $$.actors.turn.onContentReady(revision),
    onDynamicHighlights: (identity: string, rects: ReaderDynamicHighlightRect[]): void =>
      $$.actors.turn.updateHighlights(identity, rects),
  });
  if ($$.actors.bookmark.pullMounted() && $$.showCornerFeedback) {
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
  if ($$.mountBookTurnSurface) {
    ReaderBookTurnSurface({
      componentId: $$.bookTurnSurfaceId,
      surfaceOpacity: $$.simulation ? $$.projection.bookTurnSurfaceOpacity : 0,
      onSurfaceLoaded: (): void => $$.actors.turn.surfaceLoaded(),
    });
  }
}

@Builder
export function ReaderMountedReadingGestures($$: ReaderMountedReadingInput) {
  ReaderPageInteractionLayer({
    inputRevision: $$.projection.pageTurnInputRevision,
    inputCurrent: (revision: number): boolean =>
      revision === $$.actors.inputRevision() && !$$.projection.textSelectionActive && $$.actors.interactionEnabled(),
    onInputLost: (revision: number): void => {
      if (revision === $$.actors.inputRevision()) $$.actors.input.retirePointer();
    },
    onRegrab: (width: number, height: number, x: number, y: number, time: number,
      direction: ReaderPageTurnDirection): ReaderPageGestureState | undefined =>
      $$.actors.input.regrab(width, height, x, y, time, direction),
    readinessRevision: $$.projection.pageTurnReadinessRevision + $$.projection.pageTurnRenderRevision,
    onPreparationNeeded: (direction: ReaderPageTurnDirection): void => $$.actors.preparation().prepareHeld(direction),
    interactionEnabled: $$.interactionEnabled,
    tapOnly: $$.tapOnly,
    currentTapOnly: $$.actors.tapOnly,
    viewportWidth: $$.width,
    viewportHeight: $$.height,
    allowTextSelection: $$.textSelectionEnabled,
    systemGestureLeftInset: $$.systemLeft,
    systemGestureRightInset: $$.systemRight,
    systemGestureBottomInset: $$.systemBottom,
    onTurn: (direction: ReaderPageTurnDirection): ReaderPageTurnOutcome => $$.actors.input.request(direction),
    canStartTurn: (direction: ReaderPageTurnDirection): boolean => $$.actors.input.canStart(direction),
    canStartBookmark: (): boolean => $$.actors.bookmark.canStartGesture(),
    onBookmarkStateChange: (state: ReaderPageGestureState): void => $$.actors.bookmark.updateGesture(state),
    onBookmarkRelease: (changed: boolean): void => $$.actors.bookmark.releaseGesture(changed),
    onBookmarkUnavailable: (reason: 'busy' | 'unavailable'): void => $$.actors.bookmark.gestureUnavailable(reason),
    onOpenControl: (): void => $$.actors.openControl('paged-tap'),
    onManualInteraction: $$.actors.manualInteraction,
    onPointerStart: (pointer: number): boolean => $$.actors.input.acquirePointer(pointer),
    onPointerEnd: (pointer: number): void => $$.actors.input.releasePointer(pointer),
    onDeferredSegmentStart: (): boolean => $$.actors.input.reserveDeferred(),
    onDeferredSegmentResolve: (intent: ReaderPageTapIntent | undefined): void => $$.actors.input.resolveDeferred(intent),
    onDeferredSegmentPromote: $$.actors.releaseDeferredPointer,
    onGestureStateChange: (state: ReaderPageGestureState): void => $$.actors.input.gestureChanged(state),
    onGestureDecision: $$.actors.gestureDecision,
  });
}
