import { ReaderPostLayoutFrame } from '../../../ui/layout/ReaderPostLayoutFrame';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { errorMessageOf } from '../../../common/ErrorMessage';
import {
  readerContinuousListIdentity,
  ReaderContinuousViewport,
  type ReaderContinuousAnchorTarget,
  type ReaderContinuousImageAnchor,
} from './ReaderContinuousReadingProjection';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { ReaderUIFrameCallback } from './ReaderUIFrameCallback';
import type { ReaderQuoteCardAction } from '../application/ReaderShareActions';
import { LengthMetrics } from '@ohos.arkui.node';
import { READER_ACTION_MIN_TARGET } from '../../../ui/controls/ReaderActionAccessibility';
import { readerMotionNowMs } from '../../../ui/foundation/ReaderMotionClock';
import { readerTransitionsEnabled } from '../../../ui/foundation/ReaderTransitionSignals';
import {
  READER_PAGE_GESTURE_LONG_PRESS_MS,
  readerPagePointerBlocksTap,
  type ReaderPageTurnDirection,
  type ReaderPageTurnOutcome,
  ReaderPageInputClock,
} from './ReaderPageGestureState';
import { registerReaderFonts } from '../../../ui/foundation/ReaderFonts';
import {
  createDefaultReaderAppearanceSnapshot,
  type ReaderAppearanceSnapshot,
} from '../application/ReaderAppearanceState';
import { ReaderNativeParagraphView } from './ReaderNativeParagraphView';
import { readerNativeTextGeometryKey } from './ReaderNativeTextMeasurement';
import { ReaderNativeParagraphPosition, ReaderNativeParagraphRecipe, ReaderNativeParagraphPreparation,
  ReaderNativeParagraphResource, prepareReaderNativeParagraph } from './ReaderNativeParagraph';
import { readerThemeDefinition } from '../../../ui/foundation/ReaderThemeRegistry';
import { readerAppearanceThemeStyle } from './ReaderAppearanceRenderStyle';
import {
  createDefaultReaderReadingLayout,
  type ReaderReadingLayoutSnapshot,
} from './ReaderLayoutGeometry';
import {
  ReadingSurface,
  ReadingSurfacePageFragment,
  readerReadingImageSource,
  ReaderUnavailableReadingFragment,
} from './ReadingSurface';

const CONTINUOUS_TAP_SLOP = 12;
const CONTINUOUS_TITLE_ID = 'continuous-title';

class ContinuousFragmentDataSource extends ReaderArrayDataSource<ReadingSurfacePageFragment> {
  constructor(items: ReadingSurfacePageFragment[] = []) {
    super();
    this.rows = items;
  }

  replace(items: ReadingSurfacePageFragment[]): void {
    this.rows = items;
    this.notifyReload();
  }
  /** Same-version growth only: preserve every existing object and native row.
   * The two notifications each describe their current data source state. */
  extend(items: ReadingSurfacePageFragment[]): boolean {
    if (this.rows.length === 0 || items.length <= this.rows.length) return false;
    const offset = items.findIndex((item: ReadingSurfacePageFragment): boolean => item.id === this.rows[0].id);
    if (offset < 0 || offset + this.rows.length > items.length) return false;
    for (let index = 0; index < this.rows.length; index += 1) {
      if (items[offset + index] !== this.rows[index]) return false;
    }
    const oldLength = this.rows.length;
    const suffix = items.slice(offset + oldLength);
    if (suffix.length > 0) {
      this.rows = this.rows.concat(suffix);
      this.notifyDiff([{ type: 'add', index: oldLength, count: suffix.length }]);
    }
    if (offset > 0) {
      this.rows = items;
      this.notifyDiff([{ type: 'add', index: 0, count: offset }]);
    }
    return true;
  }

  update(index: number, item: ReadingSurfacePageFragment): void {
    if (index < 0 || index >= this.rows.length) {
      return;
    }
    this.rows[index] = item;
    this.notifyDiff([{ type: 'change', index }]);
  }
}

/** All chapter and initial-position facts are read through one published revision. */
export interface ReaderContinuousRenderFrame {
  chapterIdentity: string;
  chapterIndex: number;
  chapterTitle: string;
  geometryKey: string;
  titleRecipe: ReaderNativeParagraphRecipe | undefined;
  fragments: ReadingSurfacePageFragment[];
  changedFragmentIndex: number;
  initialFragmentIndex: number;
  initialFragmentProgress: number;
  initialAnchorRevision: number;
}

/**
 * A real vertically scrolling reading surface.
 *
 * The owner still owns chapter materialization and Core progress. This stage
 * owns only one ArkUI List/Scroller and reports the first visible canonical
 * fragment so the owner can persist the same Unicode-scalar anchor used by
 * paged reading.
 */
@Component
export struct ReaderContinuousReadingStage {
  @Prop @Watch('onContentRevisionChanged') contentRevision: number = 0;
  // The provider delivers a single frame. Separate @Prop watchers can observe
  // the new title before the corresponding fragments and anchor are assigned.
  frameProvider: () => ReaderContinuousRenderFrame | undefined =
    (): ReaderContinuousRenderFrame | undefined => undefined;
  @Prop layout: ReaderReadingLayoutSnapshot = createDefaultReaderReadingLayout();
  @Prop appearance: ReaderAppearanceSnapshot = createDefaultReaderAppearanceSnapshot();
  @Prop ttsHighlightStart: number | undefined = undefined;
  @Prop ttsHighlightEnd: number | undefined = undefined;
  @Prop autoPageHighlightStart: number | undefined = undefined;
  @Prop autoPageHighlightEnd: number | undefined = undefined;
  @Prop longPressSelectText: boolean = false;
  @Prop textSelectionActive: boolean = false;
  @Prop clearTextSelectionRevision: number = 0;
  selectionInputCurrent: (() => boolean) | undefined = undefined;
  quoteCardAction: ReaderQuoteCardAction | undefined = undefined;
  onSelectionActivity: ((owner: string, active: boolean) => void) | undefined = undefined;
  onClearTextSelection: () => void = (): void => {};
  @Prop @Watch('onInteractionEnabledChanged') interactionEnabled: boolean = true;
  @Prop @Watch('onInputRevisionChanged') inputRevision: number = 0;
  inputCurrent: ((revision: number) => boolean) | undefined = undefined;
  onInputLost: (revision: number) => void = (_revision: number): void => {};

  onVisibleRangeChanged: (startFragment: number, endFragment: number, startProgress: number) => void =
    (_startFragment: number, _endFragment: number, _startProgress: number): void => {};
  onScrollStopped: () => void = (): void => {};
  onReachStart: () => void = (): void => {};
  onReachEnd: () => void = (): void => {};
  onViewportLayout: (revision: number) => void = (_revision: number): void => {};
  onBoundaryDrag: (direction: 'previous' | 'next') => void =
    (_direction: 'previous' | 'next'): void => {};
  onTurn: (direction: ReaderPageTurnDirection) => ReaderPageTurnOutcome =
    (_direction: ReaderPageTurnDirection): ReaderPageTurnOutcome => ({ kind: 'busy' });
  onOpenControl: () => void = (): void => {};
  onManualInteraction: () => void = (): void => {};
  onPointerStart: (pointerId: number) => boolean = (_pointerId: number): boolean => true;
  onPointerEnd: (pointerId: number) => void = (_pointerId: number): void => {};
  onScrollerReady: (scroller: Scroller | undefined, mountToken?: object) => void =
    (_scroller: Scroller | undefined, _mountToken?: object): void => {};
  onProgrammaticScrollReady: (begin: (() => void) | undefined, mountToken?: object) => void =
    (_begin: (() => void) | undefined, _mountToken?: object): void => {};

  onAnchorSamplerReady: (sample: (() => void) | undefined, mountToken?: object) => void =
    (_sample: (() => void) | undefined, _mountToken?: object): void => {};
  private mountToken: object | undefined = undefined;
  private listScroller: Scroller = new Scroller();
  private fragmentDataSource: ContinuousFragmentDataSource = new ContinuousFragmentDataSource();
  private renderFrame: ReaderContinuousRenderFrame | undefined = undefined;
  private readonly viewport: ReaderContinuousViewport<ReadingSurfacePageFragment> =
    new ReaderContinuousViewport<ReadingSurfacePageFragment>();
  private programmaticScrollPending: boolean = false;
  private initialParagraph: ReaderNativeParagraphPreparation | undefined;
  private initialParagraphKey: string = '';
  @State private listMountIdentity: string = '';
  @State private listOwnerTop: number = 0;
  private titleItemCount: number = 0;
  private touchActive: boolean = false;
  private touchOwnsPointerLease: boolean = false;
  private touchPointerId: number = -1;
  private mounted: boolean = false;
  private listAttached: boolean = false;
  private touchMoved: boolean = false;
  private touchStartedWithSelection: boolean = false;
  private touchStartX: number = 0;
  private touchStartY: number = 0;
  private touchStartTimeMs: number = 0;
  private inputClock: ReaderPageInputClock = new ReaderPageInputClock();
  private completedStationaryTouch: boolean = false;
  private manualInteractionReported: boolean = false;
  private lastAppliedContentRevision: number = -1;
  private pendingViewportRevision: number = -1;

  aboutToAppear(): void {
    this.mounted = true;
    const token = new Object();
    this.mountToken = token;
    this.onAnchorSamplerReady((): void => this.reportCurrentVisibleRange(), token);
    registerReaderFonts(this.getUIContext().getFont());
    this.onContentRevisionChanged();
    this.onProgrammaticScrollReady((): void => this.beginProgrammaticScroll(), token);
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.listAttached = false;
    const token = this.mountToken;
    this.mountToken = undefined;
    this.viewport.retireInitialReceipt();
    this.viewport.retireImageAnchor();
    if (token !== undefined) {
      this.onAnchorSamplerReady(undefined, token);
      this.onScrollerReady(undefined, token);
      this.onProgrammaticScrollReady(undefined, token);
    }
    this.resetTouch();
    this.programmaticScrollPending = false;
    this.viewport.clearParagraphPositions();
    this.releaseInitialParagraph();
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      // Reuse the exact reading paper implementation; the scrolling content
      // is the only overlay and therefore cannot drift from paged themes.
      ReadingSurface({
        chapterTitle: '',
        showChapterTitle: false,
        pageFragments: [],
        layout: this.layout,
        appearance: this.appearance,
      });

      ForEach(this.listMountIdentity.length > 0 ? [this.listMountIdentity] : [], (mountIdentity: string) => {
      List({ space: 0, scroller: this.listScroller, initialIndex: this.viewport.initialListIndex }) {
        // The List owns a notifying data source so only the viewport and its
        // small cache are materialized for long chapters. Stable fragment ids
        // preserve unaffected rows when an image refreshes this projection.
        LazyForEach(this.fragmentDataSource,
          (fragment: ReadingSurfacePageFragment, index: number) => {
          ListItem() {
            Column() {
              if (fragment.id === CONTINUOUS_TITLE_ID) {
                // A retained outgoing row must keep its own measured title
                // until native disposal, even after the provider moves on.
                ForEach(this.titleRecipes(),
                  (recipe: ReaderNativeParagraphRecipe) => {
                  ReaderNativeParagraphView({ recipe,
                    inkColor: readerAppearanceThemeStyle(this.appearance.activeTheme).ink })
                    .margin({ bottom: this.layout.titleToBodySpacingVp });
                }, (recipe: ReaderNativeParagraphRecipe): string => recipe.key);
              } else {
              if ((fragment.continuousSpaceBefore ?? (index > (this.hasTitleItem() ? 1 : 0))) && fragment.isParagraphStart) {
                Blank().height(this.appearance.paragraphSpacing);
              }
              if (fragment.unavailable !== undefined) {
                ReaderUnavailableReadingFragment({ kind: fragment.unavailable, heightVp: fragment.layoutHeight,
                  ink: readerAppearanceThemeStyle(this.appearance.activeTheme).ink });
              } else if (readerReadingImageSource(fragment) !== undefined) {
                Image(readerReadingImageSource(fragment)!)
                  .width(`${fragment.imageWidthBasisPoints / 100}%`)
                  .height(fragment.imageHeight)
                  .objectFit(ImageFit.Contain)
                  .interpolation(ImageInterpolation.High);
              } else if (fragment.imageHeight > 0) {
                Blank().height(fragment.imageHeight);
              } else {
                if (fragment.nativeParagraph !== undefined) {
                  ReaderNativeParagraphView({
                    recipe: fragment.nativeParagraph,
                    resourceProvider: (): ReaderNativeParagraphResource | undefined =>
                      fragment.nativeParagraph?.key === this.initialParagraphKey ? this.initialParagraph?.resource : undefined,
                    inkColor: readerAppearanceThemeStyle(this.appearance.activeTheme).ink,
                    selectionEnabled: this.longPressSelectText,
                    clearSelectionRevision: this.clearTextSelectionRevision,
                    selectionInputCurrent: (): boolean => this.selectionInputCurrent?.() !== false,
                    quoteCardAction: this.quoteCardAction,
                    onSelectionActivity: this.onSelectionActivity,
                    selectionColor: readerThemeDefinition(this.appearance.activeTheme).selection,
                    highlightStart: this.ttsHighlightStart ?? this.autoPageHighlightStart,
                    highlightEnd: this.ttsHighlightEnd ?? this.autoPageHighlightEnd,
                    highlightColor: this.ttsHighlightStart !== undefined ?
                      readerAppearanceThemeStyle(this.appearance.activeTheme).ink :
                      readerThemeDefinition(this.appearance.activeTheme).selection,
                    underline: this.ttsHighlightStart !== undefined,
                    highlightLayoutKey: readerNativeTextGeometryKey(fragment.nativeParagraph.style),
                    localHighlights: true,
                    localHighlightViewportTop: this.listOwnerTop + this.layout.contentTop,
                    localHighlightViewportHeight: Math.max(0,
                      this.layout.viewportHeight - this.layout.contentTop - this.layout.contentBottom),
                    onPositionResolver: (position: ReaderNativeParagraphPosition | undefined): void => {
                      this.acceptParagraphPosition(fragment.id, fragment.nativeParagraph?.key ?? '', position, mountIdentity);
                    },
                  });
                }
              }
              }
            }
            .width('100%')
            .customProperty('readerTransitionIgnoreBody', readerTransitionsEnabled() && fragment.id === CONTINUOUS_TITLE_ID)
            .alignItems(HorizontalAlign.Start);
          }
          .width('100%')
          .id(this.textLayoutId(fragment))
          .onAreaChange((): void => {
            if (mountIdentity === this.listMountIdentity && this.pendingViewportRevision >= 0) {
              this.reportViewportAfterLayout();
            }
          });
        }, (fragment: ReadingSurfacePageFragment): string => this.fragmentRenderKey(fragment, mountIdentity));
      }
      .id('reader-reading-interaction-host-continuous')
      .customProperty('readerTransitionChapterIndex', readerTransitionsEnabled() ? this.renderFrame?.chapterIndex ?? -1 : -1)
      .customProperty('readerTransitionContentTop', readerTransitionsEnabled() ? this.layout.contentTop : 0)
      .customProperty('readerTransitionContentBottom', readerTransitionsEnabled() ? this.layout.contentBottom : 0)
      .width('100%')
      .height('100%')
      .padding({
        top: this.layout.contentTop,
        right: this.layout.contentRight,
        bottom: this.layout.contentBottom,
        left: this.layout.contentLeft,
      })
      .scrollBar(BarState.Off)
      .edgeEffect(EdgeEffect.Spring)
      .cachedCount(6)
      .maintainVisibleContentPosition(true)
      .enabled(this.interactionEnabled)
      .onAttach((): void => this.onListAttached(mountIdentity))
      .onScrollIndex((start: number, end: number, _center: number): void => {
        if (mountIdentity !== this.listMountIdentity) return;
        this.reportVisibleRange(start, end);
      })
      .onDidScroll((offset: number, state: ScrollState): void => {
        if (mountIdentity === this.listMountIdentity) this.onContentScrolled(offset, state);
      })
      .onScrollStop((): void => {
        if (mountIdentity === this.listMountIdentity) this.onContentScrollStopped();
      })
      .onReachStart((): void => { if (mountIdentity === this.listMountIdentity) this.onReachStart(); })
      .onReachEnd((): void => { if (mountIdentity === this.listMountIdentity) this.onReachEnd(); })
      // List may synthesize ClickEvent/TapGesture after an edge drag on a
      // chapter shorter than the viewport. Classify the raw pointer sequence
      // first; the tap recognizer is admitted only when that sequence did not
      // move, while vertical boundary intent remains owned by onTouch.
      .onTouch((event: TouchEvent): void => {
        if (mountIdentity === this.listMountIdentity) this.handleTouch(event);
      })
      // Observe taps alongside List's built-in vertical pan recognizer. An
      // exclusive gesture here prevents the live List from scrolling on the
      // VM and can also starve native long-press text selection.
      .parallelGesture(
        TapGesture({ fingers: 1, count: 1 })
          .onAction((event: GestureEvent): void => {
            if (mountIdentity === this.listMountIdentity) this.handleStationaryTap(event);
          }),
      );
      }, (mountIdentity: string): string => mountIdentity);
      this.accessibleOpenControlCarrier();
    }
    .width('100%')
    .height('100%')
    .clip(true)
    .onAreaChange((_previous: Area, current: Area): void => {
      const top = Number.parseFloat(`${current.globalPosition.y}`);
      if (Number.isFinite(top) && top !== this.listOwnerTop) this.listOwnerTop = top;
    });
  }

  @Builder
  private accessibleOpenControlCarrier() {
    // A sibling keeps the List and its paragraphs in the native accessibility tree.
    Row().width(READER_ACTION_MIN_TARGET).height(READER_ACTION_MIN_TARGET)
      .position({ x: this.accessibleControlOffset(this.layout.viewportWidth),
        y: this.accessibleControlOffset(this.layout.viewportHeight) })
      .hitTestBehavior(HitTestMode.None)
      .accessibilityLevel('no')
      .accessibilityVirtualNode(this.accessibleOpenControl);
  }

  @Builder
  private accessibleOpenControl() {
    Text('打开阅读控制栏').id('reader-continuous-action-control')
      .width(READER_ACTION_MIN_TARGET).height(READER_ACTION_MIN_TARGET)
      .accessibilityText('打开阅读控制栏')
      .accessibilityRole(AccessibilityRoleType.BUTTON)
      .accessibilityLevel(this.accessibleControlAvailable() ? 'yes' : 'no')
      .enabled(this.accessibleControlAvailable())
      .onClick((): void => this.activateControlFromAccessibility());
  }

  private accessibleControlOffset(viewportExtent: number): number {
    return Number.isFinite(viewportExtent) ? Math.max(0, (viewportExtent - READER_ACTION_MIN_TARGET) / 2) : 0;
  }

  private accessibleControlAvailable(): boolean {
    return this.interactionEnabled &&
      Number.isFinite(this.layout.viewportWidth) && this.layout.viewportWidth >= READER_ACTION_MIN_TARGET &&
      Number.isFinite(this.layout.viewportHeight) && this.layout.viewportHeight >= READER_ACTION_MIN_TARGET;
  }

  private activateControlFromAccessibility(): void {
    if (!this.mounted || this.touchActive || !this.accessibleControlAvailable() || !this.acceptCurrentInput()) return;
    this.onOpenControl();
  }

  private fragmentRenderKey(fragment: ReadingSurfacePageFragment, mountIdentity: string): string {
    // LazyForEach retains the built branch for an unchanged key, even when
    // onDataReloaded replaces a plain fragment object. A decoded image must
    // replace its former Blank branch; untouched text/image rows keep keys.
    const imageRevision = fragment.text.length === 0 ?
      `:${fragment.fileUri ?? ''}:${fragment.imageHeight}:${fragment.imageWidthBasisPoints}` : '';
    return `${mountIdentity}:${fragment.id}:${fragment.nativeParagraph?.key ?? ''}${imageRevision}:${fragment.unavailable ?? ''}`;
  }

  private textLayoutId(fragment: ReadingSurfacePageFragment): string | undefined {
    const paragraph = fragment.nativeParagraph;
    return paragraph === undefined ? undefined : `reader-continuous-layout:${paragraph.key}`;
  }

  private hasTitleItem(): boolean {
    return this.titleItemCount > 0;
  }

  private handleTouch(event: TouchEvent): void {
    if (!this.acceptCurrentInput()) return;
    if (!this.interactionEnabled) {
      this.resetTouch();
      return;
    }
    if (event.type === TouchType.Cancel) {
      this.completedStationaryTouch = false; this.resetTouch(); return;
    }
    const touch = event.type === TouchType.Down ?
      (event.changedTouches.length > 0 ? event.changedTouches[0] : event.touches[0]) :
      (event.type === TouchType.Up ? event.changedTouches : event.touches.concat(event.changedTouches))
        .find((pointer: TouchObject): boolean => pointer.id === this.touchPointerId);
    if (event.type === TouchType.Down) {
      if (this.touchActive) return;
      this.touchStartedWithSelection = this.textSelectionActive;
      if (this.textSelectionActive) {
        this.completedStationaryTouch = false;
        this.manualInteractionReported = false;
        if (touch === undefined) {
          this.resetTouch();
          return;
        }
        this.touchPointerId = touch.id;
        this.touchActive = true;
        this.touchOwnsPointerLease = false;
        this.touchMoved = false;
        this.touchStartX = touch.x;
        this.touchStartY = touch.y;
        this.inputClock = new ReaderPageInputClock();
        this.touchStartTimeMs = this.inputClock.sample(event.timestamp, readerMotionNowMs());
        return;
      }
      this.completedStationaryTouch = false;
      this.manualInteractionReported = false;
      if (touch === undefined) {
        this.resetTouch();
        return;
      }
      // Register DOWN even before the native List has recognized movement.
      // Auto Page, volume keys and queued work share this physical owner.
      if (!this.onPointerStart(touch.id)) return;
      this.programmaticScrollPending = false;
      this.viewport.cancelInitialForInput();
      this.touchPointerId = touch.id;
      this.touchActive = true;
      this.touchOwnsPointerLease = true;
      this.touchMoved = false;
      this.touchStartX = touch.x;
      this.touchStartY = touch.y;
      this.inputClock = new ReaderPageInputClock();
      this.touchStartTimeMs = this.inputClock.sample(event.timestamp, readerMotionNowMs());
      return;
    }
    if (!this.touchActive || touch === undefined) {
      return;
    }
    const eventTimeMs = this.inputClock.sample(event.timestamp, readerMotionNowMs());
    const moved = Math.abs(touch.x - this.touchStartX) > CONTINUOUS_TAP_SLOP ||
      Math.abs(touch.y - this.touchStartY) > CONTINUOUS_TAP_SLOP;
    this.touchMoved = this.touchMoved || moved;
    if (event.type === TouchType.Move) {
      if (this.touchMoved && !this.textSelectionActive && !this.touchStartedWithSelection) {
        this.reportManualInteraction();
      }
      return;
    }
    const deltaX = touch.x - this.touchStartX;
    const deltaY = touch.y - this.touchStartY;
    const startedWithSelection = this.touchStartedWithSelection;
    const stationaryTap = event.type === TouchType.Up && !this.touchMoved &&
      eventTimeMs - this.touchStartTimeMs < READER_PAGE_GESTURE_LONG_PRESS_MS;
    if (startedWithSelection || this.textSelectionActive) {
      // Clear selection once and consume the entire touch so releasing selection
      // never penetrates into onOpenControl(), onTurn(), or boundary drags.
      if (stationaryTap && this.textSelectionActive &&
        !readerPagePointerBlocksTap(touch.y, this.layout.viewportHeight, this.layout.pageChromeInteractiveSafeBottom)) {
        this.onClearTextSelection();
      }
      this.completedStationaryTouch = false;
      this.resetTouch();
      return;
    }
    // List can recognize a stationary six-second press as a TapGesture.
    // Use the same input clock and long-press boundary as paged reading.
    this.completedStationaryTouch = stationaryTap;
    const boundaryDirection = event.type === TouchType.Up && Math.abs(deltaY) > CONTINUOUS_TAP_SLOP &&
      Math.abs(deltaY) > Math.abs(deltaX) ? (deltaY < 0 ? 'next' : 'previous') : undefined;
    this.resetTouch();
    if (boundaryDirection === 'next' && this.isScrollerAtEnd()) {
      this.onBoundaryDrag('next');
    } else if (boundaryDirection === 'previous' && this.isScrollerAtStart()) {
      this.onBoundaryDrag('previous');
    }
  }

  private isScrollerAtStart(): boolean {
    try {
      return this.listScroller.currentOffset().yOffset <= 0.5;
    } catch (_) {
      return false;
    }
  }

  private isScrollerAtEnd(): boolean {
    try {
      return this.listScroller.isAtEnd();
    } catch (_) {
      return false;
    }
  }

  private handleStationaryTap(event: GestureEvent): void {
    if (!this.acceptCurrentInput() || !this.interactionEnabled || !this.completedStationaryTouch || event.fingerList.length === 0) {
      return;
    }
    this.completedStationaryTouch = false;
    if (this.touchStartedWithSelection || this.textSelectionActive) {
      const localY = event.fingerList[0].localY;
      if (this.textSelectionActive &&
        !readerPagePointerBlocksTap(localY, this.layout.viewportHeight, this.layout.pageChromeInteractiveSafeBottom)) {
        this.onClearTextSelection();
      }
      return;
    }
    const localX = event.fingerList[0].localX;
    if (localX >= this.layout.viewportWidth / 3 &&
      localX <= this.layout.viewportWidth * 2 / 3) {
      this.onOpenControl();
      return;
    }
    this.reportManualInteraction();
    this.onTurn(localX < this.layout.viewportWidth / 3 ? 'previous' : 'next');
  }

  private reportManualInteraction(): void {
    if (this.manualInteractionReported) return;
    this.manualInteractionReported = true;
    // Movement intent can be horizontal or rejected by the List. Only an
    // actual native scroll receipt may replace an unconfirmed entry anchor.
    this.onManualInteraction();
  }

  private onInteractionEnabledChanged(): void {
    if (!this.acceptCurrentInput()) return;
    if (this.interactionEnabled) return;
    this.completedStationaryTouch = false;
    this.resetTouch();
  }

  private acceptCurrentInput(): boolean {
    if (this.inputCurrent?.(this.inputRevision) !== false) return true;
    this.onInputLost(this.inputRevision);
    this.onInputRevisionChanged();
    return false;
  }

  private onInputRevisionChanged(): void {
    this.completedStationaryTouch = false;
    // The parent has already retired the old pointer. A delayed child receipt
    // must not release a newer pointer with the same native id.
    this.touchActive = false;
    this.touchOwnsPointerLease = false;
    this.touchPointerId = -1;
    this.touchMoved = false;
    this.touchStartedWithSelection = false;
  }

  private resetTouch(): void {
    const pointerId = this.touchPointerId;
    const ownsLease = this.touchOwnsPointerLease;
    this.touchActive = false;
    this.touchOwnsPointerLease = false;
    this.touchPointerId = -1;
    this.touchMoved = false;
    this.touchStartedWithSelection = false;
    if (pointerId >= 0 && ownsLease) this.onPointerEnd(pointerId);
  }

  private reportCurrentVisibleRange(): void {
    if (!this.mounted || !this.viewport.allowSemanticReport) return;
    const title = this.hasTitleItem() ? 1 : 0;
    this.reportVisibleRange(this.viewport.visibleStart + title, this.viewport.visibleEnd + title);
  }

  private reportVisibleRange(start: number, end: number): void {
    const fragments = this.renderFrame?.fragments ?? [];
    if (fragments.length === 0) return;
    const titleOffset = this.hasTitleItem() ? 1 : 0;
    const visible = this.viewport.updateVisibleItems(fragments.length, start, end, titleOffset);
    if (!this.viewport.allowSemanticReport) return;
    let startProgress = 0;
    try {
      if (start >= titleOffset) {
        const rect = this.listScroller.getItemRect(start);
        if (rect.height <= 0) return;
        const progress = this.viewport.progressForVisibleRow(fragments[visible.start], visible.start, rect,
          (): number => this.layout.contentTop, (): number => this.appearance.paragraphSpacing);
        if (progress === undefined) return;
        startProgress = progress;
      }
    } catch (_) {
      // Missing geometry is not a new reading position. Keep the last
      // canonical anchor until a real layout callback can refine it.
      return;
    }
    this.onVisibleRangeChanged(visible.start, visible.end, startProgress);
  }

  private acceptParagraphPosition(id: string, owner: string,
    position: ReaderNativeParagraphPosition | undefined, mountIdentity: string = this.listMountIdentity): void {
    if (!this.mounted || mountIdentity !== this.listMountIdentity) return;
    this.viewport.acceptParagraphPosition(id, owner, position,
      (): ReadingSurfacePageFragment[] => this.renderFrame?.fragments ?? []);
  }

  private onContentScrollStopped(): void {
    this.programmaticScrollPending = false;
    if (this.viewport.initialPending && this.viewport.initialRequested) this.confirmInitialScroll(this.viewport.initialGeneration);
    if (!this.mounted || this.viewport.initialPending) return;
    this.reportCurrentVisibleRange();
    this.onScrollStopped();
  }

  private onContentScrolled(offset: number, state: ScrollState): void {
    if (offset !== 0 && ((this.touchActive && state === ScrollState.Scroll) || this.programmaticScrollPending)) {
      this.viewport.admitListMovement();
      this.programmaticScrollPending = false;
    }
    if (this.viewport.initialPending && this.viewport.initialRequested) this.confirmInitialScroll(this.viewport.initialGeneration);
    if (this.viewport.hasImageAnchor && state !== ScrollState.Idle) this.viewport.accumulateImageScroll(offset);
    this.reportCurrentVisibleRange();
  }

  private onContentRevisionChanged(): void {
    if (!this.mounted) return;
    try {
      const frame = this.frameProvider();
      if (frame === undefined || frame.fragments.length === 0) return;
      this.applyContentFrame(frame);
      if (this.listAttached) this.reportViewportAfterLayout();
    } catch (error) {
      hilog.warn(0x5244, 'Reader', 'Continuous content update failed: %{private}s', errorMessageOf(error));
    }
  }

  private applyContentFrame(frame: ReaderContinuousRenderFrame): void {
    const identity = readerContinuousListIdentity(frame.chapterIdentity, frame.geometryKey);
    if (identity !== this.listMountIdentity) {
      this.mountListAtAnchor(frame, identity);
      return;
    }
    if (frame.initialAnchorRevision !== this.renderFrame?.initialAnchorRevision) {
      this.prepareInitialAnchor(frame);
      this.renderFrame = frame;
      this.reloadFragments();
      this.tryApplyInitialScroll(this.viewport.initialGeneration);
      return;
    }
    this.renderFrame = frame;
    const fragments = frame.fragments;
    const changed = frame.changedFragmentIndex;
    const previous = this.fragmentDataSource.getData(this.viewport.visibleStart + this.titleItemCount);
    const titleCount = frame.chapterTitle.length > 0 ? 1 : 0;
    const singleRowUpdate = changed >= 0 && changed < fragments.length &&
      this.titleItemCount === titleCount &&
      this.fragmentDataSource.totalCount() === fragments.length + titleCount &&
      this.fragmentDataSource.getData(changed + titleCount)?.id === fragments[changed].id;
    if (changed < 0 && !this.viewport.initialPending &&
      this.fragmentDataSource.extend(this.continuousListItems())) {
      this.titleItemCount = titleCount;
      this.viewport.reindex(fragments);
      this.lastAppliedContentRevision = this.contentRevision;
      this.viewport.retainVisibleRows(previous?.id, fragments.length);
      return;
    }
    const coalescedRows = singleRowUpdate && this.contentRevision - this.lastAppliedContentRevision !== 1;
    if (!this.viewport.hasImageAnchor && !this.viewport.initialPending &&
      (changed < 0 || coalescedRows || changed <= this.viewport.visibleStart)) {
      const fragment = this.fragmentDataSource.getData(this.viewport.visibleStart + this.titleItemCount);
      if (fragment !== undefined) {
        try {
          const rect = this.listScroller.getItemRect(this.viewport.visibleStart + (this.hasTitleItem() ? 1 : 0));
          const anchor = this.viewport.captureImageAnchor(fragment.id, rect, (): number => this.layout.contentTop);
          this.getUIContext().postFrameCallback(new ReaderUIFrameCallback((): void => {
            this.restoreImageAnchor(anchor);
          }));
        } catch (_error) { /* A recycled row will report its next actual anchor. */ }
      }
    }
    if (singleRowUpdate) {
      if (coalescedRows) {
        // ArkUI may deliver one @Watch callback for several completed image
        // promises. Reconcile their changed objects without remounting the List.
        for (let index = 0; index < fragments.length; index += 1) {
          if (this.fragmentDataSource.getData(index + titleCount)?.id !== fragments[index].id) {
            this.reloadFragments();
            return;
          }
          if (this.fragmentDataSource.getData(index + titleCount) !== fragments[index]) {
            this.fragmentDataSource.update(index + titleCount, fragments[index]);
          }
        }
      } else {
        this.fragmentDataSource.update(changed + titleCount, fragments[changed]);
      }
      this.lastAppliedContentRevision = this.contentRevision;
      return;
    }
    this.reloadFragments();
  }

  private restoreImageAnchor(anchor: ReaderContinuousImageAnchor): void {
    if (!this.mounted) return;
    const index = this.viewport.consumeImageAnchor(anchor);
    if (index === undefined) return;
    try {
      const rect = this.listScroller.getItemRect(index + (this.hasTitleItem() ? 1 : 0));
      const delta = this.viewport.imageAnchorDelta(anchor, rect);
      if (Math.abs(delta) > 0.5) this.listScroller.scrollBy(0, delta);
      this.reportCurrentVisibleRange();
    } catch (_error) { /* A newer chapter/row owns the viewport. */ }
  }

  private titleRecipes(): ReaderNativeParagraphRecipe[] {
    const recipe = this.renderFrame?.titleRecipe;
    return recipe === undefined || !this.hasTitleItem() ? [] : [recipe];
  }

  private continuousListItems(): ReadingSurfacePageFragment[] {
    const frame = this.renderFrame;
    if (frame === undefined) return [];
    if (frame.chapterTitle.length === 0) return frame.fragments;
    const previous = this.fragmentDataSource.getData(0);
    const title = previous?.id === CONTINUOUS_TITLE_ID && previous.text === frame.chapterTitle ? previous :
      new ReadingSurfacePageFragment(CONTINUOUS_TITLE_ID, frame.chapterTitle, false, 0, 0);
    return [title, ...frame.fragments];
  }

  private reloadFragments(): void {
    const fragments = this.renderFrame?.fragments ?? [];
    this.titleItemCount = (this.renderFrame?.chapterTitle.length ?? 0) > 0 ? 1 : 0;
    this.fragmentDataSource.replace(this.continuousListItems());
    this.viewport.reindex(fragments);
    this.lastAppliedContentRevision = this.contentRevision;
  }

  private onListAttached(identity: string): void {
    if (!this.mounted || identity !== this.listMountIdentity) return;
    this.listAttached = true;
    this.tryApplyInitialScroll(this.viewport.initialGeneration);
    this.onScrollerReady(this.listScroller, this.mountToken);
    this.reportViewportAfterLayout();
  }

  private reportViewportAfterLayout(): void {
    const revision = this.lastAppliedContentRevision;
    const identity = this.listMountIdentity;
    this.pendingViewportRevision = revision;
    const context = this.getUIContext();
    context.postFrameCallback(new ReaderPostLayoutFrame(context, (): void => {
      this.reportViewportLayout(identity, revision);
    }));
  }

  private reportViewportLayout(identity: string, revision: number): void {
    if (!this.mounted || !this.listAttached || identity !== this.listMountIdentity || this.viewport.initialPending ||
      revision < 0 || revision !== this.pendingViewportRevision || revision !== this.lastAppliedContentRevision) return;
    try {
      const row = this.listScroller.getItemRect(this.viewport.visibleStart + this.titleItemCount);
      if (row.height <= 0) return;
      // A stale List can still report end. A text row replaced in-place must
      // have its own native layout, even when the row count did not change.
      if (this.listScroller.isAtEnd()) {
        const last = this.fragmentDataSource.totalCount() - 1;
        if (this.listScroller.getItemRect(last).height <= 0) return;
        const id = this.textLayoutId(this.fragmentDataSource.getData(last));
        if (id !== undefined) {
          const context = this.getUIContext();
          if (context.getFrameNodeById(id) === null || context.getComponentUtils().getRectangleById(id).size.height <= 0) return;
        }
      }
      this.pendingViewportRevision = -1;
      this.onViewportLayout(revision);
    } catch (_) { /* Native layout for this revision is not available yet. */ }
  }

  private releaseInitialParagraph(): void {
    if (this.initialParagraph?.owned) this.initialParagraph.resource.release();
    this.initialParagraph = undefined;
    this.initialParagraphKey = '';
  }

  private beginProgrammaticScroll(): void {
    if (!this.mounted || !this.listAttached) return;
    // The owner calls immediately before its actual scrollPage command.
    // An intent alone never saves a different position; require real movement.
    this.programmaticScrollPending = true;
  }

  private mountListAtAnchor(frame: ReaderContinuousRenderFrame, identity: string): void {
    this.viewport.clearParagraphPositions();
    this.prepareInitialAnchor(frame);
    this.listAttached = false;
    this.onScrollerReady(undefined, this.mountToken);
    this.renderFrame = frame;
    // The old native List keeps its own rows and Scroller until disposal.
    this.fragmentDataSource = new ContinuousFragmentDataSource(this.continuousListItems());
    this.listScroller = new Scroller();
    this.titleItemCount = frame.chapterTitle.length > 0 ? 1 : 0;
    this.viewport.reindex(frame.fragments);
    this.lastAppliedContentRevision = this.contentRevision;
    this.listMountIdentity = identity;
  }

  private prepareInitialAnchor(frame: ReaderContinuousRenderFrame): void {
    this.viewport.retireImageAnchor();
    this.completedStationaryTouch = false;
    this.resetTouch();
    this.programmaticScrollPending = false;
    this.releaseInitialParagraph();
    const issue = this.viewport.prepareInitialScroll(frame.fragments,
      { index: frame.initialFragmentIndex, progress: frame.initialFragmentProgress },
      frame.chapterTitle.length > 0, this.appearance.paragraphSpacing,
      (target: ReaderContinuousAnchorTarget<ReadingSurfacePageFragment>): number | undefined =>
        this.initialAnchorOffset(target));
    if (issue !== undefined) {
      this.releaseInitialParagraph();
      hilog.warn(0x5244, 'Reader', 'Continuous initial anchor fallback: %{public}s', issue);
    } else if (this.initialParagraph !== undefined) {
      this.viewport.bindParagraphPosition(frame.fragments[this.viewport.visibleStart].id,
        this.initialParagraphKey, this.initialParagraph.position);
    }
  }

  private initialAnchorOffset(target: ReaderContinuousAnchorTarget<ReadingSurfacePageFragment>): number | undefined {
    const fragment = target.fragment;
    if (fragment.nativeParagraph === undefined) {
      return fragment.imageHeight > 0 ? fragment.imageHeight * target.progress : undefined;
    }
    this.initialParagraph = prepareReaderNativeParagraph(this.getUIContext(), fragment.nativeParagraph);
    this.initialParagraphKey = fragment.nativeParagraph.key;
    return this.initialParagraph.position.yForScalar(target.scalar);
  }

  private tryApplyInitialScroll(generation: number): void {
    if (!this.mounted || !this.listAttached || !this.viewport.canIssueInitialScroll(generation)) return;
    // API >= 14: onAttach runs before the first List layout, and a nonanimated
    // jump overrides initialIndex. Both coordinates are already prepared.
    // No child onAppear or native resolver may issue the initial command.
    try {
      this.listScroller.scrollToIndex(this.viewport.initialListIndex, false, ScrollAlign.START,
        { extraOffset: LengthMetrics.vp(this.viewport.initialOffset) });
      this.viewport.markInitialScrollIssued();
      this.getUIContext().postFrameCallback(new ReaderUIFrameCallback((): void => {
        if (this.confirmInitialScroll(generation)) this.onContentScrollStopped();
      }));
    } catch (error) {
      this.viewport.abandonInitialScroll();
      hilog.warn(0x5244, 'Reader', 'Continuous initial scroll failed: %{private}s', errorMessageOf(error));
    }
  }

  private confirmInitialScroll(generation: number): boolean {
    if (!this.mounted || !this.viewport.canConfirmInitialScroll(generation)) return false;
    try {
      const rect = this.listScroller.getItemRect(this.viewport.initialListIndex);
      const receipt = this.viewport.admitInitialGeometry(rect, (): number => this.layout.contentTop,
        (): boolean => this.listScroller.isAtEnd(), (): number => this.layout.viewportHeight - this.layout.contentBottom);
      if (receipt === undefined) return false;
      const frame = this.renderFrame;
      if (receipt === 'clamped' && frame !== undefined) this.onVisibleRangeChanged(frame.initialFragmentIndex,
        Math.max(frame.initialFragmentIndex, this.viewport.visibleEnd), frame.initialFragmentProgress);
      return true;
    } catch (_) { return false; }
  }
}
