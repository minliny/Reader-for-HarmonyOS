import type { ReaderSecondaryChrome } from '../chrome/ReaderSecondaryChrome';
import { ReaderPageScaffold } from './ReaderPageScaffold';
import { readerFloatingTabBottomInset } from './ReaderFloatingBarMetrics';
import { readerWindowMetrics } from '../foundation/ReaderWindowEnvironment';
import type { ReaderWindowMetricsSnapshot } from '../foundation/ReaderWindowMetrics';
import { APP_FLOATING_HEADER_BAR_HEIGHT, APP_HEADER_BAR_HEIGHT } from '../foundation/ReaderHeaderMetrics';
import { readerScaledBarHeight } from '../foundation/ReaderSurfaceResolvers';
import { TYPE_PAGE_TITLE } from '../foundation/ReaderTypography';
import { ReaderMeasurementStore } from './ReaderMeasurements';
import { ReaderPageGeometry, ReaderPageGeometryInput, readerActionTrayViewportHeight, readerPageSafeLeft,
  readerPageSafeRight, resolveReaderPageGeometry } from './ReaderPageGeometry';
import { ReaderStandardPageVariant, readerStandardPageSpec,
  readerPageAreaLength, readerStandardPageFooterBottom,
  readerStandardPageResolvedContentEndInset, READER_STANDARD_PAGE_CONTENT_GAP } from './ReaderPageShell';
import { ReaderFrameStyle } from './ReaderFrameStyle';
import { applyReaderPageChromeFooter, applyReaderPageChromeHeader, isReaderPageNativeChromeActive,
  resolveReaderPageChromeFrameStyle, type ReaderFooterMode, type ReaderPageChromeMode } from './ReaderPageChromeFrame';
import { ReaderPageScrollHost, readReaderScrollerOffsetY } from './ReaderPageScrollHost';
import { ReaderPostLayoutFrame, scheduleReaderPostLayoutScrollAnchor, triggerReaderAppearanceFadeIn } from './ReaderPostLayoutFrame';
import { ReaderScrollLayout, readerImmersiveTitleFallbackHeight, readerNativeSecondaryContentStartInset,
  readerScrollDistanceFromTop, readerScrollHeaderScrolled, readerScrollLayout, readerTopFadeProgress,
  resolveReaderNativeListScrollAnchor, resolveReaderStandardScrollAnchor,
  type ReaderScrollAnchorRequest } from './ReaderScrollLayout';
import { ReaderImmersiveTopContent, ReaderTabLargeTitle } from './ReaderImmersiveTopVeil';
import { readerAppColor } from '../foundation/ReaderAppColors';
import { TOK_SCREEN_INSET } from '../foundation/ReaderLayoutTokens';
import { ReaderEditingVisibility } from './ReaderEditingVisibility';
import { ReaderEditingScrollBinding } from './ReaderEditingScrollBinding';
import { isReaderRealtimeBlurEnabled, type ReaderNavigationPreferences } from '../../common/HarmonyCapabilityPolicy';
import { defaultNavigationPreferences } from '../surfaces/ReaderSurfaceMaterial';

interface ReaderChromeTransitionSnapshot {
  readonly chromeChanged: boolean;
  readonly previousStartInset: number;
  readonly previousImmersiveTitleHeight: number;
  readonly currentOffsetY: number | undefined;
}

interface ReaderPendingImmersiveTitleAdjustment {
  readonly appliedTitleHeight: number;
  readonly baseOffsetY: number;
}

/** Standard pages share the resolved page geometry, Scroll body, measured
 * header clearance and footer budget. Pages supply business builders only. */
@Component
export struct ReaderStandardPage {
  @StorageProp('readerWindowMetricsRevision') @Watch('onLayoutInputsChanged') private readerWindowMetricsRevision: number = 0;
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @StorageProp('readerNavigationAppearancePreferences') @Watch('onLayoutInputsChanged')
  private navigationPreferences: ReaderNavigationPreferences = defaultNavigationPreferences();
  @Prop @Watch('onLayoutInputsChanged') variant: ReaderStandardPageVariant = 'management';
  @Prop @Watch('onLayoutInputsChanged') floatingHeader: boolean = false;
  @Prop @Watch('onLayoutInputsChanged') chromeMode: ReaderPageChromeMode = 'auto';
  @Prop @Watch('onLayoutInputsChanged') embeddedWide: boolean = false;
  @Prop @Watch('onLayoutInputsChanged') headerTopSafeInset: number = 0;
  @Prop @Watch('onLayoutInputsChanged') immersiveTitle: string = '';
  @Prop @Watch('onLayoutInputsChanged') contentLeadingRail: number = 0;
  @Prop @Watch('onLayoutInputsChanged') contentMaxWidth: number = 0;
  @Prop @Watch('onLayoutInputsChanged') contentEndInset: number = -1;
  @Prop @Watch('onLayoutInputsChanged') initialFooterHeight: number = 0;
  @Prop @Watch('onLayoutInputsChanged') footerMode: ReaderFooterMode = 'floating';
  @Prop @Watch('onLayoutInputsChanged') reserveFloatingFooter: boolean = false;
  @Prop auditFooterDock: boolean = true;
  @Prop floatingFooterVeil: boolean = false;
  @Prop @Watch('onLayoutInputsChanged') scrollOwner: 'page' | 'native-list' | 'custom' = 'page';
  /** Vertical gap between native List items; pages opt into a non-zero rhythm. */
  @Prop nativeListSpace: number = 0;
  @Prop @Watch('onScrollResetKeyChanged') scrollResetKey: string = '';
  @Prop initialScrollY: number = 0;
  secondaryChrome: ReaderSecondaryChrome | undefined = undefined;
  onSecondaryScroll: (offset: number) => void = (_offset: number): void => {};
  @State private headerScrolled: boolean = false;
  @State private topFadeProgress: number = 0;
  @State private geometry: ReaderPageGeometry = new ReaderPageGeometry();
  @Provide('readerStandardPageStartInset') contentStartInset: number = 0;
  @State private measurementKey: number = 0;
  @State private footerMeasurementKey: number = 0;
  @State private headerAppearanceOpacity: number = 1;
  @State private scrollAnchorRequest: ReaderScrollAnchorRequest | undefined = undefined;
  private scrollAnchorCounter: number = 0;
  private headerInputs: string = '';
  private footerInputs: string = '';
  private geometryRevision: number = 0;
  private viewportWidth: number = 0;
  private viewportHeight: number = 0;
  private viewportOriginX: number = 0;
  private reportedContentWidth: number = 0;
  private mounted: boolean = false;
  private customScrollLayoutFrame: ReaderPostLayoutFrame | undefined = undefined;
  private nativeListFirstIndex: number = 0;
  private lastImmersiveTop: boolean = false;
  private lastNativeChrome: boolean = false;
  private immersiveTitleHeight: number = 52;
  private immersiveTitleMeasuredScale: number = 0;
  private pendingImmersiveTitleAdjustment: ReaderPendingImmersiveTitleAdjustment | undefined = undefined;
  private appearanceFadeGeneration: number = 0;
  private nativeListAnchorGeneration: number = 0;
  onViewportChange: (width: number, height: number) => void = (_width: number, _height: number): void => {};
  onContentStartInsetChange: (startInset: number, contentWidth: number) => void =
    (_startInset: number, _contentWidth: number): void => {};
  onNativeListScrollStart: () => void = (): void => {};
  onNativeListUserScroll: () => void = (): void => {};
  scroller: Scroller = new Scroller();
  editingHost: ReaderEditingVisibility | undefined = undefined;
  private readonly editingScroll: ReaderEditingScrollBinding = new ReaderEditingScrollBinding();
  @BuilderParam content: () => void = this.emptySlot;
  @BuilderParam customScrollBody: () => void = this.emptySlot;
  onCustomScrollLayout: ((layout: ReaderScrollLayout) => void) | undefined = undefined;
  @BuilderParam nativeListItems: () => void = this.emptySlot;
  @BuilderParam header: () => void = this.emptySlot;
  @BuilderParam footer: () => void = this.emptySlot;
  @BuilderParam overlayContent: (contentStartInset: number) => void = this.emptyOverlaySlot;
  @Prop boundedOverlayVisible: boolean = false;
  @Prop boundedOverlayLeadingReserve: number = 0;
  @BuilderParam boundedOverlayContent: () => void = this.emptySlot;
  private readonly measurements: ReaderMeasurementStore = new ReaderMeasurementStore();
  @Builder private emptySlot() {}
  @Builder private emptyOverlaySlot(_contentStartInset: number) {}

  aboutToAppear(): void {
    this.mounted = true;
    this.headerScrolled = Number.isFinite(this.initialScrollY) && this.initialScrollY > 4;
    this.lastNativeChrome = this.nativeChrome();
    this.lastImmersiveTop = this.usesImmersiveTop();
    this.updateTopFade(this.initialScrollY);
    this.onLayoutInputsChanged();
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.appearanceFadeGeneration += 1;
    this.nativeListAnchorGeneration += 1;
    this.pendingImmersiveTitleAdjustment = undefined;
    this.headerAppearanceOpacity = 1;
    this.customScrollLayoutFrame = undefined;
    this.headerScrolled = false;
    this.topFadeProgress = 0;
    this.nativeListFirstIndex = 0;
    this.measurements.clear();
    this.headerInputs = '';
    this.footerInputs = '';
    this.viewportWidth = 0;
    this.viewportHeight = 0;
    this.viewportOriginX = 0;
    this.reportedContentWidth = 0;
  }

  private secondaryContract(): boolean {
    this.readerWindowMetricsRevision;
    return this.secondaryChrome?.enabled() === true;
  }

  private nativeSecondary(): boolean {
    return this.secondaryContract() && this.secondaryChrome?.nativeTitle(this.navigationPreferences) === true;
  }

  private nativeChrome(): boolean {
    return this.secondaryContract() ? this.nativeSecondary() :
      isReaderPageNativeChromeActive(this.floatingHeader, this.navigationPreferences, this.chromeMode);
  }

  private frameChromeMode(): ReaderPageChromeMode {
    return this.secondaryContract() ? 'floatingPill' : this.chromeMode;
  }

  private updateTopFade(offset: number): void {
    if (this.secondaryChrome !== undefined) this.onSecondaryScroll(offset);
    if (this.secondaryChrome === undefined && !this.usesImmersiveTop()) return;
    const next = readerTopFadeProgress(offset);
    if (next !== this.topFadeProgress) this.topFadeProgress = next;
  }

  private onScrollResetKeyChanged(): void {
    this.nativeListAnchorGeneration += 1;
    this.pendingImmersiveTitleAdjustment = undefined;
    this.nativeListFirstIndex = 0;
    this.headerScrolled = false;
    this.topFadeProgress = 0;
  }

  private resolvedImmersiveTitleHeight(metrics: ReaderWindowMetricsSnapshot = readerWindowMetrics()): number {
    if (this.immersiveTitleMeasuredScale === metrics.systemFontScale && this.immersiveTitleHeight > 0) {
      return this.immersiveTitleHeight;
    }
    return readerImmersiveTitleFallbackHeight(metrics.systemFontScale);
  }

  private handleNativeListUserScroll(): void {
    this.nativeListAnchorGeneration += 1;
    this.onNativeListUserScroll();
  }

  private updateNativeListHeaderScrolled(): void {
    if (!this.mounted) return;
    try {
      const offset = this.scroller.currentOffset()?.yOffset;
      const next = readerScrollHeaderScrolled(offset, this.geometry.content.startInset, 4, this.nativeListFirstIndex);
      if (next !== this.headerScrolled) this.headerScrolled = next;
      if (this.secondaryChrome !== undefined) this.updateTopFade(readerScrollDistanceFromTop(offset, this.geometry.content.startInset));
    } catch (_detached) { /* Scroller may be detached during teardown; header state stays unchanged. */ }
  }

  private effectiveFloatingHeader(): boolean {
    return (this.secondaryContract() || this.floatingHeader) && !this.nativeChrome();
  }

  private edgeToEdgeNativeTop(): boolean {
    return this.nativeChrome() && !this.embeddedWide;
  }

  private usesImmersiveTop(): boolean {
    return this.immersiveTitle.length > 0 && this.edgeToEdgeNativeTop();
  }

  private routeHeaderTopInset(): number {
    return Number.isFinite(this.headerTopSafeInset) && this.headerTopSafeInset > 0 ? this.headerTopSafeInset : 0;
  }

  private resolvedHeaderTopSafeInset(): number {
    return this.edgeToEdgeNativeTop() ? this.routeHeaderTopInset() : 0;
  }

  private onLayoutInputsChanged(): void {
    if (!this.mounted) return;
    const metrics = readerWindowMetrics();
    const nativeChrome = this.nativeChrome();
    const immersiveTop = this.usesImmersiveTop();
    const chromeChanged = this.geometryRevision > 0 &&
      (nativeChrome !== this.lastNativeChrome || immersiveTop !== this.lastImmersiveTop);
    const previousStartInset = this.geometry.content.startInset;
    const previousImmersiveTitleHeight = this.lastImmersiveTop ? this.resolvedImmersiveTitleHeight(metrics) : 0;
    const currentOffsetY = chromeChanged && (this.scrollOwner === 'page' || this.scrollOwner === 'native-list')
      ? readReaderScrollerOffsetY(this.scroller)
      : undefined;
    this.lastNativeChrome = nativeChrome;
    this.lastImmersiveTop = immersiveTop;
    const width = this.viewportWidth > 0 ? this.viewportWidth : metrics.windowRect.width;
    const originX = this.embeddedWide ? this.viewportOriginX : undefined;
    const headerInputs = JSON.stringify([width, metrics.systemFontScale, metrics.densityPixels, metrics.ready,
      readerPageSafeLeft(metrics, originX, true), readerPageSafeRight(metrics, originX, this.viewportWidth, true),
      this.variant, this.effectiveFloatingHeader(), this.routeHeaderTopInset(), this.usesImmersiveTop()]);
    if (headerInputs !== this.headerInputs) {
      this.headerInputs = headerInputs;
      this.measurementKey += 1;
    }
    this.refreshGeometry({
      chromeChanged,
      previousStartInset,
      previousImmersiveTitleHeight,
      currentOffsetY,
    });
  }

  private recordMeasurement(slot: string, height: number, presentedKey: number): void {
    const currentKey = slot === 'standard:footer' ? this.footerMeasurementKey : this.measurementKey;
    if (!this.mounted || presentedKey !== currentKey || (slot === 'standard:footer' && this.contentLeadingRail > 0)) return;
    if (this.measurements.record(slot, height, presentedKey)) this.refreshGeometry();
  }

  private fallbackHeaderBarHeight(floating: boolean, metrics: ReaderWindowMetricsSnapshot): number {
    const lineHeight = TYPE_PAGE_TITLE.lineHeightFp as number;
    return floating
      ? readerScaledBarHeight(APP_FLOATING_HEADER_BAR_HEIGHT, lineHeight, metrics.systemFontScale, 0)
      : Math.min(APP_HEADER_BAR_HEIGHT * 2, readerScaledBarHeight(APP_HEADER_BAR_HEIGHT, lineHeight, metrics.systemFontScale, 0));
  }

  private headerHeight(metrics: ReaderWindowMetricsSnapshot = readerWindowMetrics()): number {
    return this.measurements.readForGeneration('standard:header', this.measurementKey,
      this.fallbackHeaderBarHeight(this.effectiveFloatingHeader(), metrics) + this.resolvedHeaderTopSafeInset());
  }

  private footerHeight(): number {
    return this.contentLeadingRail > 0 ? 0 :
      this.measurements.readForGeneration('standard:footer', this.footerMeasurementKey, this.initialFooterHeight);
  }

  private footerSafeBottom(): number {
    const metrics = readerWindowMetrics();
    return this.reserveFloatingFooter ? readerFloatingTabBottomInset(metrics) :
      readerStandardPageFooterBottom(this.variant, metrics, this.footerMode);
  }

  private refreshGeometry(transition?: ReaderChromeTransitionSnapshot): void {
    const metrics = readerWindowMetrics();
    const input = new ReaderPageGeometryInput(metrics);
    input.viewportWidth = this.viewportWidth;
    input.viewportHeight = this.viewportHeight;
    input.originX = this.embeddedWide ? this.viewportOriginX : undefined;
    input.measurementRevision = ++this.geometryRevision;
    if (this.nativeSecondary()) {
      input.contentGap = readerNativeSecondaryContentStartInset(this.resolvedHeaderTopSafeInset());
    } else if (this.usesImmersiveTop()) {
      input.contentGap = this.resolvedHeaderTopSafeInset();
    } else {
      applyReaderPageChromeHeader(input, {
        floatingHeader: this.secondaryContract() || this.floatingHeader,
        navigationPreferences: this.navigationPreferences,
        chromeMode: this.frameChromeMode(),
        topSafeInset: this.resolvedHeaderTopSafeInset(),
        measuredHeaderHeight: this.headerHeight(metrics),
        fallbackFloatingHeight: this.fallbackHeaderBarHeight(true, metrics),
        fallbackNativeHeight: this.fallbackHeaderBarHeight(false, metrics),
      });
      input.contentGap = READER_STANDARD_PAGE_CONTENT_GAP;
      if (this.secondaryContract() || (!this.embeddedWide && this.floatingHeader)) {
        input.headerTop += this.routeHeaderTopInset();
        if (this.secondaryContract()) {
          input.headerInsetLeft = Math.max(TOK_SCREEN_INSET, input.headerInsetLeft);
          input.headerInsetRight = Math.max(TOK_SCREEN_INSET, input.headerInsetRight);
        }
      }
    }
    input.footerSafeBottom = this.footerSafeBottom();
    // The viewport or a fresh header receipt can resize a tray without changing
    // width. Fence the old receipt before looking up this generation's height.
    const footerInputs = JSON.stringify([this.measurementKey, this.contentLeadingRail > 0,
      this.initialFooterHeight, this.footerMode, this.contentEndInset, this.reserveFloatingFooter,
      input.footerSafeBottom, this.footerMode === 'floatingActionBar' ? readerActionTrayViewportHeight(input) : 0]);
    if (footerInputs !== this.footerInputs) {
      this.footerInputs = footerInputs;
      this.footerMeasurementKey += 1;
    }
    applyReaderPageChromeFooter(input, this.footerMode, this.footerHeight(), 0);
    const footerReservedInset = input.contentEndInset;
    input.contentLeadingRail = this.contentLeadingRail;
    if (this.footerMode !== 'solid') {
      if (this.contentEndInset >= 0) input.contentEndInset = this.contentEndInset;
      else if (!this.reserveFloatingFooter) {
        input.contentEndInset = readerStandardPageResolvedContentEndInset(this.variant, metrics, this.footerMode,
          input.footerHeight, footerReservedInset);
      }
    }
    input.contentMaxWidth = Number.isFinite(this.contentMaxWidth) && this.contentMaxWidth > 0
      ? this.contentMaxWidth
      : readerStandardPageSpec(this.variant).maxWidth;
    input.contentHorizontalPadding = TOK_SCREEN_INSET;
    this.geometry = resolveReaderPageGeometry(input);
    this.requestCustomScrollLayout();
    const nextStartInset = this.geometry.content.startInset;
    if (transition !== undefined && transition.chromeChanged) {
      this.applyChromeTransitionContinuity(transition, nextStartInset, metrics);
    }
    const contentWidth = this.viewportWidth > 0 ? this.geometry.content.frame.width : 0;
    const insetChanged = Math.abs(nextStartInset - this.contentStartInset) > 0.1;
    if (insetChanged) this.contentStartInset = nextStartInset;
    if (insetChanged || Math.abs(contentWidth - this.reportedContentWidth) > 0.1) {
      this.reportedContentWidth = contentWidth;
      this.onContentStartInsetChange(nextStartInset, contentWidth);
    }
  }

  private applyChromeTransitionContinuity(
    transition: ReaderChromeTransitionSnapshot,
    nextStartInset: number,
    metrics: ReaderWindowMetricsSnapshot,
  ): void {
    const immersiveActive = this.usesImmersiveTop();
    const nextImmersiveTitleHeight = immersiveActive ? this.resolvedImmersiveTitleHeight(metrics) : 0;
    if (this.scrollOwner === 'page') {
      const decision = resolveReaderStandardScrollAnchor({
        previousStartInset: transition.previousStartInset,
        nextStartInset,
        previousImmersiveTitleHeight: transition.previousImmersiveTitleHeight,
        nextImmersiveTitleHeight,
        currentOffsetY: transition.currentOffsetY,
        chromeChanged: true,
      });
      if (decision.compensate) {
        this.scrollAnchorRequest = { token: ++this.scrollAnchorCounter, targetOffsetY: decision.targetOffsetY };
      }
      if (immersiveActive && decision.targetOffsetY > 0) {
        this.pendingImmersiveTitleAdjustment = {
          appliedTitleHeight: nextImmersiveTitleHeight,
          baseOffsetY: decision.targetOffsetY,
        };
      } else {
        this.pendingImmersiveTitleAdjustment = undefined;
      }
      const resolvedY = decision.targetOffsetY;
      this.headerScrolled = resolvedY > 4;
      this.topFadeProgress = immersiveActive ? readerTopFadeProgress(resolvedY) : 0;
    } else if (this.scrollOwner === 'native-list') {
      this.pendingImmersiveTitleAdjustment = undefined;
      const decision = resolveReaderNativeListScrollAnchor({
        previousStartInset: transition.previousStartInset,
        nextStartInset,
        rawOffsetY: transition.currentOffsetY,
        chromeChanged: true,
      });
      if (decision.compensate) {
        this.scheduleNativeListAnchor(decision.targetOffsetY);
        const distance = readerScrollDistanceFromTop(decision.targetOffsetY, nextStartInset);
        this.headerScrolled = distance > 4;
        if (this.secondaryChrome !== undefined) this.updateTopFade(distance);
      } else {
        this.updateNativeListHeaderScrolled();
      }
    } else {
      this.pendingImmersiveTitleAdjustment = undefined;
    }
    this.triggerAppearanceFade();
  }

  private scheduleNativeListAnchor(targetOffsetY: number): void {
    const generation = ++this.nativeListAnchorGeneration;
    scheduleReaderPostLayoutScrollAnchor(
      (): UIContext => this.getUIContext(),
      this.scroller,
      targetOffsetY,
      (): boolean => this.mounted && generation === this.nativeListAnchorGeneration,
      (): void => this.updateNativeListHeaderScrolled(),
    );
  }

  private triggerAppearanceFade(): void {
    const generation = ++this.appearanceFadeGeneration;
    triggerReaderAppearanceFadeIn(
      (): UIContext => this.getUIContext(),
      this.reduceMotion,
      (): boolean => this.mounted && generation === this.appearanceFadeGeneration,
      (opacity: number): void => { this.headerAppearanceOpacity = opacity; },
    );
  }

  private frameStyle(): ReaderFrameStyle {
    const pageBackground = readerAppColor('TOK_PAPER', this.appThemeScheme);
    return resolveReaderPageChromeFrameStyle({
      appThemeScheme: this.appThemeScheme,
      navigationPreferences: this.navigationPreferences,
      backgroundColor: pageBackground,
      floatingHeader: this.secondaryContract() || this.floatingHeader,
      chromeMode: this.frameChromeMode(),
      embeddedWide: this.embeddedWide,
      scrolled: !this.usesImmersiveTop() && this.headerScrolled,
      topSafeInset: this.resolvedHeaderTopSafeInset(),
      edgeToEdgeNativeTop: this.edgeToEdgeNativeTop(),
      headerTransparent: this.secondaryContract() || this.floatingHeader,
      headerBackground: this.variant === 'settingsHome' ? pageBackground :
        readerAppColor('TOK_SURFACE_SOLID', this.appThemeScheme),
      footerBackground: pageBackground,
      footerMode: this.footerMode,
      safeAreaOverride: !this.embeddedWide && this.routeHeaderTopInset() > 0 ? 'systemVertical' : undefined,
    });
  }

  private overlayBottom(): number {
    const geometry = this.geometry;
    if (this.viewportHeight <= 0) return 0;
    const contentBottom = this.viewportHeight - Math.max(geometry.content.endInset, geometry.content.nativeEndInset);
    return Math.min(contentBottom, geometry.footer.top);
  }

  private overlayTop(): number {
    const start = this.geometry.content.startInset;
    const reserved = start + this.boundedOverlayLeadingReserve;
    // Keep a route to the pending operation on extremely short windows.
    return this.overlayBottom() - reserved >= 44 ? reserved : start;
  }

  @Builder
  private pageOverlay() {
    this.overlayContent(this.geometry.content.startInset);
    if (this.boundedOverlayVisible && this.overlayBottom() > this.overlayTop()) {
      Scroll() { Column({ space: 8 }) { this.boundedOverlayContent(); }.width('100%'); }
        .width(this.geometry.content.frame.width).constraintSize({ maxHeight: this.overlayBottom() - this.overlayTop() })
        .margin({ left: this.geometry.content.frame.left, right: this.geometry.content.frame.right, top: this.overlayTop() })
        .scrollBar(BarState.Auto).clip(true).hitTestBehavior(HitTestMode.Default)
        .onTouch((event: TouchEvent): void => event.stopPropagation());
    }
  }

  build() {
    ReaderPageScaffold({ frameStyle: this.frameStyle(),
      geometry: this.geometry,
      headerVisible: !this.usesImmersiveTop(), headerPresentationOnly: this.nativeSecondary(),
      headerOpacity: this.headerAppearanceOpacity,
      headerMeasurementKey: this.measurementKey,
      footerMeasurementKey: this.footerMeasurementKey,
      auditFooterDock: this.auditFooterDock,
      floatingFooterVeil: this.floatingFooterVeil,
      content: (): void => { this.pageBody(); },
      header: (): void => { this.header(); }, footer: (): void => { this.footer(); },
      overlayContent: (): void => { this.pageOverlay(); },
      onHeaderHeightChange: (height: number, key: number): void => this.recordMeasurement('standard:header', height, key),
      onFooterHeightChange: (height: number, key: number): void => this.recordMeasurement('standard:footer', height, key),
    }).onAreaChange((_old: Area, next: Area): void => {
      if (!this.mounted) return;
      const width = readerPageAreaLength(next.width);
      const height = readerPageAreaLength(next.height);
      const originX = readerPageAreaLength(next.globalPosition.x);
      if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) return;
      if (Math.abs(width - this.viewportWidth) <= .1 && Math.abs(height - this.viewportHeight) <= .1 &&
        (!this.embeddedWide || Math.abs(originX - this.viewportOriginX) <= .1)) return;
      this.viewportWidth = width;
      this.viewportHeight = height;
      this.viewportOriginX = originX;
      this.onLayoutInputsChanged();
      this.onViewportChange(width, height);
    });
  }

  private scrollLayout(): ReaderScrollLayout {
    return readerScrollLayout(this.geometry);
  }

  private requestCustomScrollLayout(): void {
    if (this.scrollOwner !== 'custom' || this.onCustomScrollLayout === undefined ||
      this.customScrollLayoutFrame !== undefined) return;
    try {
      const context = this.getUIContext();
      // Publish the current geometry after layout, outside parent Prop delivery.
      const frame = new ReaderPostLayoutFrame(context, (): void => {
        if (this.customScrollLayoutFrame !== frame) return;
        this.customScrollLayoutFrame = undefined;
        if (this.mounted && this.scrollOwner === 'custom') this.onCustomScrollLayout?.(this.scrollLayout());
      });
      this.customScrollLayoutFrame = frame;
      context.postFrameCallback(frame);
    } catch (_detached) {
      this.customScrollLayoutFrame = undefined;
    }
  }

  @Builder private pageBody() {
    if (this.scrollOwner === 'custom') {
      this.customScrollBody();
    } else if (this.secondaryChrome !== undefined || (this.scrollOwner !== 'native-list' && this.immersiveTitle.length > 0)) {
      ReaderImmersiveTopContent({ immersiveEnabled: this.usesImmersiveTop() || this.nativeSecondary(),
        safeTop: this.resolvedHeaderTopSafeInset(), progress: this.topFadeProgress, scheme: this.appThemeScheme,
        effects: isReaderRealtimeBlurEnabled(this.navigationPreferences),
        content: (): void => { this.scrollBody(); } });
    } else {
      this.scrollBody();
    }
  }

  @Builder private scrollBody() {
    if (this.scrollOwner === 'native-list') {
      List({ scroller: this.scroller, space: this.nativeListSpace }) { this.nativeListItems(); }
        .id(this.editingScroll.id)
        .onAppear((): void => this.editingScroll.mount(this.getUIContext(), this.editingHost, this.scroller,
          (): number => this.geometry.content.startInset))
        .onDisAppear((): void => this.editingScroll.unmount())
        .onAreaChange((): void => this.editingHost?.refresh())
        .onWillStartDragging((): void => this.handleNativeListUserScroll())
        .onWillScroll((_offset: number, _state: ScrollState, source: ScrollSource): void => {
          if (source === ScrollSource.DRAG || source === ScrollSource.FLING || source === ScrollSource.OTHER_USER_INPUT ||
            source === ScrollSource.SCROLL_BAR || source === ScrollSource.SCROLL_BAR_FLING) this.handleNativeListUserScroll();
        })
        .onScrollStart((): void => this.onNativeListScrollStart())
        .onDidScroll((): void => this.updateNativeListHeaderScrolled())
        .onScrollIndex((first: number): void => {
          this.nativeListFirstIndex = first;
          this.updateNativeListHeaderScrolled();
        })
        .onScrollStop((): void => this.updateNativeListHeaderScrolled())
        .width('100%').height('100%')
        .contentStartOffset(this.geometry.content.startInset)
        .contentEndOffset(this.geometry.content.endInset)
        .padding({ left: this.geometry.content.frame.left, right: this.geometry.content.frame.right })
        .scrollBar(BarState.Off).clip(true);
    } else {
      this.scrollContent();
    }
  }

  @Builder private scrollContent() {
    ReaderPageScrollHost({ scroller: this.scroller, layout: this.scrollLayout(), editingHost: this.editingHost,
      initialScrollY: this.initialScrollY, scrollResetKey: this.scrollResetKey,
      scrollAnchorRequest: this.scrollAnchorRequest,
      onScrollOffsetChange: (offset: number): void => this.updateTopFade(offset),
      onScrolledChange: (scrolled: boolean): void => {
        if (scrolled !== this.headerScrolled) this.headerScrolled = scrolled;
      },
      content: (): void => { this.pageContent(); } });
  }

  @Builder private pageContent() {
    Column() {
      if (this.usesImmersiveTop()) {
        ReaderTabLargeTitle({ title: this.immersiveTitle, scheme: this.appThemeScheme })
          .opacity(this.headerAppearanceOpacity)
          .onAreaChange((_old: Area, next: Area): void => {
            const height = readerPageAreaLength(next.height);
            if (!this.mounted || !Number.isFinite(height) || height <= 0) return;
            this.immersiveTitleHeight = height;
            this.immersiveTitleMeasuredScale = readerWindowMetrics().systemFontScale;
            const pending = this.pendingImmersiveTitleAdjustment;
            this.pendingImmersiveTitleAdjustment = undefined;
            if (pending !== undefined && this.scrollOwner === 'page') {
              const delta = resolveReaderStandardScrollAnchor({
                previousStartInset: 0,
                nextStartInset: 0,
                previousImmersiveTitleHeight: pending.appliedTitleHeight,
                nextImmersiveTitleHeight: height,
                currentOffsetY: pending.baseOffsetY,
                chromeChanged: true,
              });
              if (delta.compensate) {
                this.scrollAnchorRequest = { token: ++this.scrollAnchorCounter, targetOffsetY: delta.targetOffsetY };
              }
            }
          });
      }
      Column({ space: readerStandardPageSpec(this.variant).space }) {
        this.content();
      }.width('100%').alignItems(HorizontalAlign.Start);
    }
      .width('100%').alignItems(HorizontalAlign.Start)
      .padding({ left: this.geometry.content.frame.left, right: this.geometry.content.frame.right });
  }
}
