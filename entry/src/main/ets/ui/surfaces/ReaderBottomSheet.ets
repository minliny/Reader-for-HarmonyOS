import type { ReaderCustomSurfacePaint, ReaderNavigationPreferences, ReaderSurfaceMaterialDecision } from '../../common/HarmonyCapabilityPolicy';
import { canUseReaderNativeHostSurface, resolveReaderModalScrimColor } from '../../common/HarmonyCapabilityPolicy';
import {
  resolveReaderBottomSheetChromeScrimNative,
  resolveReaderBottomSheetMaterialAndScrim,
} from '../../common/ReaderBottomSheetFallback';
import { acquireAppOverlayChrome, ReaderOverlayChromeLease, type ReaderWindowChromeStyleSpec } from '../../common/ReaderOverlayChromePort';
import { readerUiScrimmedStatusChrome } from './ReaderOverlayChromeHelper';
import { READER_LAYOUT_DEBUG_BUILD, ReaderLayoutOverlayRoot, newReaderLayoutModalId, publishReaderLayoutModal }
  from '../../ui/foundation/ReaderLayoutInvariantSignals';
import type { LayoutInvariantTag } from '../../ui/layout/LayoutInvariantEvaluator';
import { readerBeginTransition, readerTransitionsEnabled } from '../foundation/ReaderTransitionSignals';
import { READER_REDUCED_FADE_MS, READER_SHEET_CLOSE_MS } from '../foundation/ProductMotionTiming';
import { readerAppColor } from '../foundation/ReaderThemeRegistry';
import { readerMotionAnimateParam, readerMotionReducedFadeParam } from '../foundation/ReaderMotionPolicy';
import { readerWindowMetrics } from '../foundation/ReaderWindowEnvironment';
import { TOK_CONTENT_MAX_W_TABLET } from '../foundation/ReaderLayoutTokens';
import { ReaderRectVp } from '../foundation/ReaderWindowMetrics';
import { readerBottomSheetBottomPadding, readerBottomSheetViewport, type ReaderBottomSheetViewport } from '../layout/ReaderOverlayGeometry';
import { READER_EFFECT_SYS_OPTIONS, readerFloatingHudShadow, readerFrostedSheetBorder, readerFrostedSheetMaterial, readerSurfaceElevation,
  readerSurfaceLayerSpec, resolveSheetSpec,
  type SheetSpecId, type SheetSurfaceSpec } from './ReaderSurfaceSpecs';
import { applyReaderSheetMaterial, defaultNavigationPreferences, readerCustomSurfacePaint,
  ReaderModalScrimModifier, readerNativeHostMaterial } from './ReaderSurfaceMaterial';
import { ReaderTransientToast } from '../feedback/ReaderTransientToast';
import { readerNativeSheetSurfacePaint } from './ReaderReadingPanelPaint';

export function shouldDismissSheetPullDown(offsetY: number, velocityY: number): boolean {
  if (!Number.isFinite(offsetY) || offsetY <= 0) return false;
  return offsetY >= 80 || (Number.isFinite(velocityY) && velocityY >= 600 && offsetY > 12);
}

export function clampSheetToastBottomOffset(rawOffset: number, maxSurfaceHeight: number): number {
  const safeRaw = Number.isFinite(rawOffset) ? Math.max(12, rawOffset) : 12;
  return Number.isFinite(maxSurfaceHeight) && maxSurfaceHeight > 0
    ? Math.min(safeRaw, Math.max(12, maxSurfaceHeight - 48))
    : safeRaw;
}

/** The cover owns native modal isolation and system Back. The scrim and
 * independently timed sheet are drawn over the live page inside that cover. */
@Component
export struct ReaderBottomSheet {
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;
  @StorageProp('readerSystemScheme') @Watch('onAppSchemeChanged') private systemScheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences') @Watch('onAppSchemeChanged')
  private appearancePreferences: ReaderNavigationPreferences = defaultNavigationPreferences();
  @Prop @Watch('onVisibilityChanged') visible: boolean = false;
  @Prop specId: SheetSpecId = 'bookshelf-book-action';
  @Prop surfaceWidth: number = TOK_CONTENT_MAX_W_TABLET;
  @Prop @Watch('onAppSchemeChanged') scheme: string = 'day';
  @Prop reduceMotion: boolean = false;
  @Prop nativeId: string = '';
  @Prop drainPendingClose: boolean = false;
  @Prop scrollable: boolean = true;
  @Prop hasHeader: boolean = false;
  @Prop hasFooter: boolean = false;
  @Prop maxSurfaceHeight: number = 0;
  @Prop fillSurfaceHeight: boolean = false;
  @Prop hostTransientToast: boolean = false;
  @Prop minToastBottomOffset: number = 0;
  contentScroller: Scroller = new Scroller();
  @BuilderParam header: () => void = this.emptyContent;
  @BuilderParam content: () => void = this.emptyContent;
  @BuilderParam footer: () => void = this.emptyContent;
  onRequestClose: () => void = (): void => {};
  onOpening: () => void = (): void => {};
  onOpened: () => void = (): void => {};
  onClosed: () => void = (): void => {};
  onContentBoundsChange?: (width: number, height: number) => void = undefined;

  @State private coverVisible: boolean = false;
  @State private nativeSheetVisible: boolean = false;
  @State private nativeSheetHostMounted: boolean = false;
  @State private frameVisible: boolean = false;
  @State private measuredHeaderHeight: number = 0;
  @State private measuredFooterHeight: number = 0;
  @State private dragOffsetY: number = 0;
  private mounted: boolean = false;
  private readonly layoutOverlay = ReaderLayoutOverlayRoot.diagnostic('bottom-sheet');
  private coverReady: boolean = false;
  private coverAppearance: number = 0;
  private sheetAppearance: number = 0;
  private activePresentationMode: 'none' | 'cover' | 'sheet' = 'none';
  private frameAttached: boolean = false;
  private frameGeneration: number = 0;
  private visibilityGeneration: number = 0;
  private opened: boolean = false;
  private closedReported: boolean = false;
  private readonly layoutModalId: number = newReaderLayoutModalId();
  private closeTimeout: number | undefined = undefined;

  private emitClosedOnce(): void {
    if (this.closedReported) return;
    this.closedReported = true;
    this.onClosed();
  }

  aboutToAppear(): void {
    this.mounted = true;
    this.onVisibilityChanged();
  }

  private resetMeasuredBounds(): void {
    this.measuredHeaderHeight = 0;
    this.measuredFooterHeight = 0;
    this.dragOffsetY = 0;
  }

  aboutToDisappear(): void {
    const pendingClose = !this.visible && (this.closeTimeout !== undefined ||
      this.activePresentationMode !== 'none' || this.coverVisible || this.nativeSheetVisible);
    this.mounted = false;
    this.coverAppearance += 1;
    this.sheetAppearance += 1;
    this.frameGeneration += 1;
    this.nativeSheetVisible = false;
    this.nativeSheetHostMounted = false;
    this.effectiveNativeSheetMaterial = undefined;
    this.activePresentationMode = 'none';
    this.resetMeasuredBounds();
    this.clearCloseTimeout();
    this.releaseChromeClaim();
    this.layoutOverlay?.unmount();
    if (typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD) {
      publishReaderLayoutModal(this.layoutModalId, false, false, 0);
    }
    if (pendingClose) {
      this.emitClosedOnce();
    }
  }

  private usesNativeSheet(): boolean {
    return canUseReaderNativeHostSurface(this.appearancePreferences, this.scheme, this.systemScheme);
  }

  private resolvedSheetWidth(): number {
    const viewportWidth = this.frameViewport().width;
    const cap = Math.min(this.surfaceWidth, this.spec().maxWidth);
    return viewportWidth > 0 ? Math.min(cap, viewportWidth) : cap;
  }

  private nativeSheetMaterial(): ReaderSurfaceMaterialDecision {
    return readerNativeHostMaterial('modalSheet', this.appearancePreferences, this.scheme,
      this.systemScheme);
  }

  private chromeClaimLease: ReaderOverlayChromeLease | undefined = undefined;
  private effectiveNativeSheetMaterial: boolean | undefined = undefined;

  private chromeClaimToken(): string { return `bottom-sheet:${this.layoutModalId}`; }

  private syncEffectiveNativeSheetMaterial(nextEffective: boolean): void {
    if (nextEffective === this.effectiveNativeSheetMaterial) return;
    this.effectiveNativeSheetMaterial = nextEffective;
    if (this.mounted && this.visible && this.chromeClaimLease?.isActive()) {
      this.chromeClaimLease.updateStyle(this.buildChromeStyle());
    }
  }

  private buildChromeStyle(): ReaderWindowChromeStyleSpec {
    const useNative = resolveReaderBottomSheetChromeScrimNative(
      this.usesNativeSheet(),
      this.nativeSheetMaterial(),
      this.effectiveNativeSheetMaterial,
    );
    const scrimColor = resolveReaderModalScrimColor(this.appearancePreferences, this.scheme,
      readerAppColor(this.spec().hostMaskRole, this.scheme), false, useNative, true, false);
    return readerUiScrimmedStatusChrome(this.scheme, scrimColor);
  }

  private onAppSchemeChanged(): void {
    if (!this.mounted || !this.visible) return;
    if (this.chromeClaimLease === undefined || !this.chromeClaimLease.isActive()) return;
    this.chromeClaimLease.updateStyle(this.buildChromeStyle());
  }

  private claimChrome(): void {
    const nextLease = acquireAppOverlayChrome(this.chromeClaimToken(),
      this.buildChromeStyle(), {
        owner: 'bottom-sheet',
        mountId: `${this.layoutModalId}`,
        accepts: (): boolean => this.mounted && this.visible,
      });
    const previousLease = this.chromeClaimLease;
    this.chromeClaimLease = nextLease;
    previousLease?.release();
  }

  private releaseChromeClaim(): void {
    const lease = this.chromeClaimLease;
    this.chromeClaimLease = undefined;
    lease?.release();
  }

  private onVisibilityChanged(): void {
    if (!this.mounted) return;
    const visibility = ++this.visibilityGeneration;
    this.clearCloseTimeout();
    if (this.visible) {
      this.closedReported = false;
      this.dragOffsetY = 0;
      if (this.activePresentationMode === 'none') this.resetMeasuredBounds();
      if (this.activePresentationMode === 'sheet' || (this.activePresentationMode === 'none' && this.usesNativeSheet())) {
        this.activePresentationMode = 'sheet';
        this.nativeSheetHostMounted = true;
        this.nativeSheetVisible = true;
      } else {
        this.activePresentationMode = 'cover';
        this.coverVisible = true;
        if (this.coverReady) this.presentFrame();
      }
    } else {
      if (this.activePresentationMode === 'sheet' || this.nativeSheetVisible) {
        this.nativeSheetVisible = false;
        this.closeTimeout = setTimeout((): void => {
          if (!this.mounted || this.visibilityGeneration !== visibility || this.visible) return;
          this.clearCloseTimeout();
          this.releaseChromeClaim();
          this.opened = false;
          this.nativeSheetHostMounted = false;
          this.effectiveNativeSheetMaterial = undefined;
          if (this.activePresentationMode === 'sheet') this.activePresentationMode = 'none';
          this.resetMeasuredBounds();
          this.reportLayoutModal();
          this.emitClosedOnce();
        }, this.closeDurationMs() + 240);
      } else {
        this.frameVisible = false;
        if (this.coverReady && !this.frameAttached) this.coverVisible = false;
        if (this.coverVisible) {
          const frame = this.frameGeneration;
          this.closeTimeout = setTimeout((): void => {
            if (this.visibilityGeneration === visibility) this.finishMotion(false, frame);
          }, this.closeDurationMs() + 120);
        } else if (this.drainPendingClose && this.activePresentationMode === 'none') {
          this.emitClosedOnce();
        }
      }
    }
    this.reportLayoutModal();
  }

  private reportLayoutModal(): void {
    if (typeof READER_LAYOUT_DEBUG_BUILD !== 'boolean' || !READER_LAYOUT_DEBUG_BUILD) return;
    const active = this.mounted && this.visible;
    const presented = this.mounted && (this.coverVisible || this.coverReady || this.nativeSheetVisible);
    let windowId: number | undefined = undefined;
    try { windowId = this.getUIContext().getWindowId(); } catch (_) { windowId = undefined; }
    publishReaderLayoutModal(this.layoutModalId, active, presented, this.closeDurationMs(), windowId);
  }

  private closeDurationMs(): number {
    return this.reduceMotion ? READER_REDUCED_FADE_MS : READER_SHEET_CLOSE_MS;
  }

  private clearCloseTimeout(): void {
    if (this.closeTimeout === undefined) return;
    clearTimeout(this.closeTimeout);
    this.closeTimeout = undefined;
  }

  private presentFrame(): void {
    if (this.frameVisible) return;
    this.frameGeneration += 1;
    this.frameAttached = false;
    this.frameVisible = true;
  }

  private coverOptions(): ContentCoverOptions {
    return {
      modalTransition: ModalTransition.NONE,
      backgroundColor: Color.Transparent,
      onWillAppear: (): void => {
        if (!this.mounted) return;
        this.claimChrome();
        this.onOpening();
      },
      onAppear: (): void => {
        if (!this.mounted) return;
        this.coverReady = true;
        this.reportLayoutModal();
        const appearance = ++this.coverAppearance;
        // The native cover may announce appearance during its first render.
        void Promise.resolve().then((): void => {
          if (!this.mounted || appearance !== this.coverAppearance || !this.coverVisible) return;
          if (this.visible) this.presentFrame();
          else this.coverVisible = false;
        });
      },
      onWillDismiss: (_action: DismissContentCoverAction): void => {
        if (this.mounted && this.visible) this.onRequestClose();
      },
      onDisappear: (): void => {
        const appearance = ++this.coverAppearance;
        this.clearCloseTimeout();
        this.releaseChromeClaim();
        this.effectiveNativeSheetMaterial = undefined;
        this.coverReady = false;
        this.frameVisible = false;
        this.frameGeneration += 1;
        this.frameAttached = false;
        this.opened = false;
        this.coverVisible = false;
        this.dragOffsetY = 0;
        if (this.activePresentationMode === 'cover') this.activePresentationMode = 'none';
        this.reportLayoutModal();
        if (!this.mounted) return;
        if (!this.visible) {
          this.resetMeasuredBounds();
          this.emitClosedOnce();
        }
        else {
          // Reopen after native retirement if visibility changed during dismissal.
          void Promise.resolve().then((): void => {
            if (this.mounted && this.visible && appearance === this.coverAppearance) this.onVisibilityChanged();
          });
        }
      },
    };
  }

  private nativeSheetOptions(): SheetOptions {
    const material = this.nativeSheetMaterial();
    const options: SheetOptions = {
      height: this.fillSurfaceHeight && this.maxSurfaceHeight > 0 ? this.maxSurfaceCapHeight() : SheetSize.FIT_CONTENT,
      width: this.resolvedSheetWidth(),
      preferType: SheetType.BOTTOM,
      dragBar: false,
      showClose: false,
      radius: { topLeft: this.spec().borderRadius, topRight: this.spec().borderRadius },
      onWillAppear: (): void => {
        if (!this.mounted) return;
        this.claimChrome();
        this.onOpening();
      },
      onAppear: (): void => {
        if (!this.mounted) return;
        this.opened = true;
        this.reportLayoutModal();
        this.onOpened();
      },
      onWillDismiss: (_action: DismissSheetAction): void => {
        if (this.mounted && this.visible) this.onRequestClose();
      },
      onDisappear: (): void => {
        const appearance = ++this.sheetAppearance;
        this.clearCloseTimeout();
        this.releaseChromeClaim();
        this.effectiveNativeSheetMaterial = undefined;
        this.opened = false;
        this.nativeSheetVisible = false;
        if (this.activePresentationMode === 'sheet') this.activePresentationMode = 'none';
        this.reportLayoutModal();
        if (!this.mounted) return;
        if (!this.visible) {
          this.nativeSheetHostMounted = false;
          this.resetMeasuredBounds();
          this.emitClosedOnce();
        } else {
          void Promise.resolve().then((): void => {
            if (this.mounted && this.visible && appearance === this.sheetAppearance) this.onVisibilityChanged();
          });
        }
      },
    };
    const appliedNative = applyReaderSheetMaterial(options, material);
    const resolution = resolveReaderBottomSheetMaterialAndScrim(
      this.usesNativeSheet(),
      material,
      appliedNative,
      this.frameMaterial().frosted,
    );
    const effectiveMaterial = resolution.effectiveMaterial;
    this.syncEffectiveNativeSheetMaterial(resolution.useNativeScrim);
    const paint = readerNativeSheetSurfacePaint(effectiveMaterial, this.scheme);
    options.borderWidth = paint.border !== undefined
      ? { top: paint.border.width, left: paint.border.width, right: paint.border.width, bottom: 0 }
      : undefined;
    options.borderColor = paint.border?.color;
    options.blurStyle = paint.material === 'frosted' ? BlurStyle.COMPONENT_THICK : BlurStyle.NONE;
    options.backgroundColor = paint.fill ?? Color.Transparent;
    options.maskColor = resolveReaderModalScrimColor(this.appearancePreferences, this.scheme,
      readerAppColor(this.spec().hostMaskRole, this.scheme), false, resolution.useNativeScrim, true, false);
    return options;
  }

  private isContentScrollerAtTop(): boolean {
    if (!this.scrollable) return true;
    try {
      const offset = this.contentScroller.currentOffset()?.yOffset ?? 0;
      return !Number.isFinite(offset) || offset <= 1;
    } catch (_error) {
      // Scroller may not yet be attached while the cover sheet opens.
      return true;
    }
  }

  private handleCoverDragUpdate(event: GestureEvent): void {
    if (!this.mounted || !this.opened || !this.visible || this.activePresentationMode !== 'cover') return;
    if (event.offsetY <= 0 && this.dragOffsetY <= 0) return;
    if (!this.hasHeader && this.dragOffsetY <= 0 && !this.isContentScrollerAtTop()) return;
    this.dragOffsetY = Math.max(0, event.offsetY);
  }

  private handleCoverDragEnd(event: GestureEvent): void {
    if (this.dragOffsetY <= 0) return;
    const distance = this.dragOffsetY;
    if (this.mounted && this.opened && this.visible && shouldDismissSheetPullDown(distance, event.velocityY)) {
      this.dragOffsetY = 0;
      this.onRequestClose();
      return;
    }
    try {
      this.getUIContext().animateTo(
        this.reduceMotion ? readerMotionReducedFadeParam() : readerMotionAnimateParam('app.sheet.open', false),
        (): void => { this.dragOffsetY = 0; },
      );
    } catch (_error) {
      // Fallback immediately if UIContext is detaching during sheet dismissal.
      this.dragOffsetY = 0;
    }
  }

  private handleCoverDragCancel(): void {
    this.dragOffsetY = 0;
  }

  @Builder
  private sheetBodyContent() {
    if (this.hasHeader) {
      Column() { this.header(); }.width('100%')
        .onAreaChange((_old: Area, next: Area): void => {
          const h = Number(next.height);
          if (this.mounted && Number.isFinite(h) && h >= 0 && Math.abs(h - this.measuredHeaderHeight) > 0.1) {
            this.measuredHeaderHeight = h;
          }
        })
        .parallelGesture(PanGesture({ fingers: 1, direction: PanDirection.Vertical, distance: 8 })
          .onActionUpdate((event: GestureEvent): void => this.handleCoverDragUpdate(event))
          .onActionEnd((event: GestureEvent): void => this.handleCoverDragEnd(event))
          .onActionCancel((): void => this.handleCoverDragCancel()));
    }
    if (this.scrollable) {
      Scroll(this.contentScroller) { this.content(); }.width('100%').align(Alignment.TopStart).scrollBar(BarState.Auto)
        .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST })
        .constraintSize({ maxHeight: this.scrollableMaxHeight() });
    } else if (this.fillSurfaceHeight) {
      Column() { this.content(); }.width('100%').layoutWeight(1)
        .onAreaChange((_old: Area, next: Area): void => { this.reportContentBounds(next); });
    } else {
      Column() { this.content(); }.width('100%')
        .constraintSize((this.hasHeader || this.hasFooter) && this.scrollableMaxHeight() > 0
          ? { maxHeight: this.scrollableMaxHeight() } : {})
        .clip((this.hasHeader || this.hasFooter) && this.scrollableMaxHeight() > 0);
    }
    if (this.hasFooter) {
      Column() { this.footer(); }.width('100%')
        .onAreaChange((_old: Area, next: Area): void => {
          const h = Number(next.height);
          if (this.mounted && Number.isFinite(h) && h >= 0 && Math.abs(h - this.measuredFooterHeight) > 0.1) {
            this.measuredFooterHeight = h;
          }
        });
    }
  }

  @Builder
  private nativeSheetBody() {
    Column() {
      this.sheetBodyContent();
    }
    .width('100%')
    .height(this.fillSurfaceHeight && this.maxSurfaceCapHeight() > 0 ? '100%' : undefined)
    .constraintSize({ maxHeight: this.maxSurfaceCapHeight() })
    .padding({ bottom: this.frameBottomPadding() })
    .id(this.layoutOverlay?.id(this.transitionNativeId()) ?? this.transitionNativeId())
    .onAppear((): void => this.layoutOverlay?.mount(this.getUIContext(), this.transitionNativeId()))
    .onDisAppear((): void => this.layoutOverlay?.unmount());
  }

  @Builder
  private nativeSheetContent() {
    if (this.hostTransientToast) {
      Stack({ alignContent: Alignment.Bottom }) {
        this.nativeSheetBody();
        ReaderTransientToast({ priority: 20, bounded: true, bottomOffset: this.toastBottomOffset() });
      }.width('100%').height(this.fillSurfaceHeight && this.maxSurfaceCapHeight() > 0 ? '100%' : undefined);
    } else {
      this.nativeSheetBody();
    }
  }

  @Builder private emptyContent() {}

  build() {
    Stack() {
      Column().width(0).height(0).hitTestBehavior(HitTestMode.None).accessibilityLevel('no')
        .onAppear((): void => {
          if (this.mounted && this.drainPendingClose && !this.visible && !this.coverVisible &&
            !this.nativeSheetVisible && this.activePresentationMode === 'none') {
            this.emitClosedOnce();
          }
        })
        .bindContentCover(this.coverVisible, this.sheetCoverContent, this.coverOptions());
      if (this.nativeSheetHostMounted) {
        Column().width(0).height(0).hitTestBehavior(HitTestMode.None).accessibilityLevel('no')
          .bindSheet(this.nativeSheetVisible, this.nativeSheetContent, this.nativeSheetOptions());
      }
    }.width(0).height(0).hitTestBehavior(HitTestMode.None).accessibilityLevel('no');
  }

  @Builder
  private sheetCoverContent() {
    Stack({ alignContent: Alignment.TopStart }) {
      if (this.frameVisible) {
        Stack().width('100%').height('100%')
          .attributeModifier(new ReaderModalScrimModifier(this.appearancePreferences, this.scheme,
            readerAppColor(this.spec().hostMaskRole, this.scheme), false))
          .expandSafeArea([SafeAreaType.SYSTEM, SafeAreaType.CUTOUT],
            [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM, SafeAreaEdge.START, SafeAreaEdge.END])
          .accessibilityLevel('no')
          .onClick((): void => {
            if (this.mounted && this.visible && this.opened) this.onRequestClose();
          })
          .transition(TransitionEffect.OPACITY.animation(this.reduceMotion ? readerMotionReducedFadeParam() :
            readerMotionAnimateParam('app.sheet.scrim', false)));
        if (this.frameViewport().width > 0 && this.frameViewport().height > 0) {
          Stack({ alignContent: Alignment.Bottom }) {
            ForEach([this.frameGeneration], (generation: number): void => { this.frame(generation); },
              (generation: number): string => generation.toString());
            if (this.hostTransientToast) {
              ReaderTransientToast({ priority: 20, bounded: true, bottomOffset: this.toastBottomOffset() });
            }
          }
            .width(this.frameViewport().width).height(this.frameViewport().height)
            .position({ x: this.frameViewport().left, y: this.frameViewport().top })
            .hitTestBehavior(HitTestMode.Transparent);
        } else if (this.hostTransientToast) {
          ReaderTransientToast({ priority: 20, bounded: true, bottomOffset: this.toastBottomOffset() });
        }
      }
    }.id(this.layoutOverlay?.id()).width('100%').height('100%').hitTestBehavior(HitTestMode.Default)
      .onAppear((): void => this.layoutOverlay?.mount(this.getUIContext()))
      .onDisAppear((): void => this.layoutOverlay?.unmount())
      .ignoreLayoutSafeArea([LayoutSafeAreaType.SYSTEM], [LayoutSafeAreaEdge.ALL])
      .customProperty('readerLayoutInvariant', typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
        ? { role: 'modal-overlay', id: 'bottom-sheet', active: this.visible,
          intercepts: this.coverVisible, closeDurationMs: this.closeDurationMs() } as LayoutInvariantTag : undefined);
  }

  @Builder
  private frame(generation: number) {
    Column() {
      Stack({ alignContent: Alignment.Top }) {
        Column() {
          this.sheetBodyContent();
        }.width('100%')
          .height(this.fillSurfaceHeight && this.maxSurfaceCapHeight() > 0 ? this.maxSurfaceCapHeight() : undefined)
          .padding({ bottom: this.frameBottomPadding() });
        if (!this.hasHeader) {
          Column()
            .width('100%')
            .height(24)
            .hitTestBehavior(HitTestMode.Transparent)
            .accessibilityLevel('no')
            .parallelGesture(PanGesture({ fingers: 1, direction: PanDirection.Vertical, distance: 8 })
              .onActionUpdate((event: GestureEvent): void => this.handleCoverDragUpdate(event))
              .onActionEnd((event: GestureEvent): void => this.handleCoverDragEnd(event))
              .onActionCancel((): void => this.handleCoverDragCancel()));
        }
      }.width('100%')
        .height(this.fillSurfaceHeight && this.maxSurfaceCapHeight() > 0 ? this.maxSurfaceCapHeight() : undefined)
        .backgroundColor(this.frameMaterial().frosted ? Color.Transparent :
          readerSurfaceLayerSpec('modalSheet', this.scheme, 'solid').fill)
        .backgroundEffect(this.frameMaterial().frosted ? readerFrostedSheetMaterial(this.scheme) : undefined, READER_EFFECT_SYS_OPTIONS)
        .border(this.frameBorder())
        .borderRadius({ topLeft: this.spec().borderRadius, topRight: this.spec().borderRadius })
        .clip(true);
    }.id(this.transitionNativeId()).width(this.resolvedSheetWidth())
      .renderGroup(!this.frameMaterial().frosted && (!this.opened || !this.visible))
      .constraintSize({ maxHeight: this.maxSurfaceCapHeight() })
      .borderRadius({ topLeft: this.spec().borderRadius, topRight: this.spec().borderRadius })
      .shadow(this.frameShadow())
      .clip(false)
      .translate({ y: this.dragOffsetY })
      .hitTestBehavior(HitTestMode.Default).focusable(true).focusScopeId(this.transitionNativeId(), true, false)
      .onAppear((): void => {
        if (!this.mounted || generation !== this.frameGeneration) return;
        this.frameAttached = true;
        if (readerTransitionsEnabled()) {
          const id = this.transitionNativeId();
          readerBeginTransition({ kind: 'surface', action: 'mount', subject: this.specId,
            scope: id, nodes: [id], axis: this.reduceMotion ? 'none' : 'y' });
        }
      })
      .onDisAppear((): void => {
        if (!this.mounted || generation !== this.frameGeneration) return;
        this.frameAttached = false;
        if (!this.visible && this.coverVisible) this.finishMotion(false, generation);
      })
      .transition(this.reduceMotion ? TransitionEffect.OPACITY.animation(readerMotionReducedFadeParam()) :
        TransitionEffect.asymmetric(
          TransitionEffect.move(TransitionEdge.BOTTOM).animation(readerMotionAnimateParam('app.sheet.open', false)),
          TransitionEffect.move(TransitionEdge.BOTTOM).animation(readerMotionAnimateParam('app.sheet.close', false))),
        (entering: boolean): void => this.finishMotion(entering, generation));
  }

  private transitionNativeId(): string {
    return this.nativeId.length > 0 ? this.nativeId : `reader-transition-sheet:${this.layoutModalId}`;
  }

  private finishMotion(entering: boolean, generation: number): void {
    if (!this.mounted || generation !== this.frameGeneration) return;
    if (!entering && !this.visible) {
      this.clearCloseTimeout();
      this.frameAttached = false;
      this.coverVisible = false;
      this.dragOffsetY = 0;
      this.reportLayoutModal();
    } else if (entering && this.visible && this.coverVisible && this.coverReady && !this.opened) {
      this.opened = true;
      try { this.getUIContext().getFocusController().requestFocus(this.transitionNativeId()); } catch (_) { /* Sheet focus target may not be mounted yet; opening proceeds without focus. */ }
      this.onOpened();
    }
  }

  private spec(): SheetSurfaceSpec { return resolveSheetSpec(this.specId); }

  private frameMaterial(): ReaderCustomSurfacePaint {
    return readerCustomSurfacePaint('modalSheet', this.appearancePreferences);
  }

  private frameBorder(): BorderOptions {
    if (!this.frameMaterial().frosted) return this.solidFrameBorder();
    const spec = readerSurfaceLayerSpec('modalSheet', this.scheme, 'frosted');
    return { width: { top: spec.outlineWidth }, color: readerFrostedSheetBorder(this.scheme) };
  }

  private solidFrameBorder(): BorderOptions {
    const spec = readerSurfaceLayerSpec('modalSheet', this.scheme, 'solid');
    return { width: { top: spec.outlineWidth }, color: spec.outline };
  }

  private sheetViewport(): ReaderBottomSheetViewport {
    this.metricsRevision;
    return readerBottomSheetViewport(readerWindowMetrics());
  }

  private frameViewport(): ReaderRectVp {
    return this.sheetViewport().viewport;
  }

  private frameBottomSafeInset(): number {
    return this.sheetViewport().bottomSafeInset;
  }

  private frameBottomPadding(): number {
    return readerBottomSheetBottomPadding(this.frameBottomSafeInset(), this.spec().contentBottom);
  }

  private maxSurfaceCapHeight(): number {
    const viewportHeight = this.frameViewport().height;
    return this.maxSurfaceHeight > 0 ? Math.min(viewportHeight, this.maxSurfaceHeight) : viewportHeight;
  }

  private toastBottomOffset(): number {
    const raw = Math.max(
      this.minToastBottomOffset,
      (this.hasFooter ? this.measuredFooterHeight : 0) + this.frameBottomPadding() + 12,
    );
    return clampSheetToastBottomOffset(raw, this.maxSurfaceCapHeight());
  }

  private scrollableMaxHeight(): number {
    const headerReserve = this.hasHeader ? this.measuredHeaderHeight : 0;
    const footerReserve = this.hasFooter ? this.measuredFooterHeight : 0;
    return Math.max(0, this.maxSurfaceCapHeight() - this.frameBottomPadding() - headerReserve - footerReserve);
  }

  private reportContentBounds(next: Area): void {
    const width = Number(next.width);
    const height = Number(next.height);
    if (this.mounted && Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
      this.onContentBoundsChange?.(width, height);
    }
  }

  private frameShadow(): ShadowOptions {
    this.metricsRevision;
    if (this.frameMaterial().frosted) {
      return readerFloatingHudShadow(this.scheme, 'bottom', true);
    }
    return readerSurfaceElevation(this.spec().hostElevation, this.scheme);
  }

}
