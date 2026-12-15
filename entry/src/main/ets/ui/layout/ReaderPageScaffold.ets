import { ReaderFixedHeaderHost } from './ReaderFixedHeaderHost';
import { ReaderFooterHost } from './ReaderFooterHost';
import { ReaderPageFrameModifier, readerLayoutCarrierResponseRegion } from './ReaderPageNativeAttributes';
import { ReaderPageGeometry } from './ReaderPageGeometry';
import { ReaderFooterFrameStyle, ReaderFrameStyle } from './ReaderFrameStyle';
import { ReaderNativeSlotMeasurement } from './ReaderNativeSlotMeasurement';
import { readerFloatingFooterVeilPaint, type ReaderFloatingFooterVeilPaint } from './ReaderScrollLayout';
import { readerBeginTransition, readerTransitionsEnabled } from '../foundation/ReaderTransitionSignals';

interface ReaderFooterVeilSlot {
  paint: ReaderFloatingFooterVeilPaint;
}

/** One native frame for finite categories. Geometry inputs are measured safe,
 * rail or card offsets. Visual surfaces and layers stay at the shared owner. */
@Component
export struct ReaderPageScaffold {
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  // Hidden reading sessions still receive real layout and retain their actors.
  @Prop pageVisible: boolean = true;
  /** A surrounding surface may own the sole fixed header for this content. */
  @Prop headerVisible: boolean = true;
  @Prop headerPresentationOnly: boolean = false;
  @Prop headerOpacity: number = 1;
  /** Transparent content hosts let a lower overlay receive taps outside children. */
  @Prop transparentContent: boolean = false;
  @Prop frameStyle: ReaderFrameStyle;
  @Prop headerMeasurementKey: number = 0;
  @Prop footerMeasurementKey: number = 0;
  @Prop auditFooterDock: boolean = true;
  @Prop floatingFooterVeil: boolean = false;
  @Prop transitionHeaderNativeId: string = '';
  private readonly footerTransitionId: string = new ReaderNativeSlotMeasurement().id;
  /** Resolved page contract. The measured header height still arrives below. */
  @Prop geometry: ReaderPageGeometry;
  onHeaderHeightChange: (height: number, presentedKey: number) => void = (_height: number, _presentedKey: number): void => {};
  onFooterHeightChange: (height: number, presentedKey: number) => void = (_height: number, _presentedKey: number): void => {};
  @BuilderParam content: () => void = this.emptySlot;
  @BuilderParam header: () => void = this.emptySlot;
  @BuilderParam subHeader: () => void = this.emptySlot;
  @BuilderParam footer: () => void = this.emptySlot;
  @BuilderParam overlayContent: () => void = this.emptySlot;
  private cachedFrameStyleKey: string = '';
  private cachedFrameModifier: ReaderPageFrameModifier | undefined = undefined;
  @Builder private emptySlot() {}

  private frameModifier(): ReaderPageFrameModifier {
    const key = [
      this.frameStyle.backgroundColor,
      this.frameStyle.clip ? 1 : 0,
      this.frameStyle.alignment,
      this.frameStyle.safeArea,
      this.frameStyle.header.transparent ? 1 : 0,
      this.frameStyle.header.backgroundColor,
      this.frameStyle.footer.mode,
      this.frameStyle.footer.solid ? 1 : 0,
      this.frameStyle.footer.backgroundColor,
    ].join('\u0000');
    if (this.cachedFrameModifier === undefined || this.cachedFrameStyleKey !== key) {
      this.cachedFrameStyleKey = key;
      this.cachedFrameModifier = new ReaderPageFrameModifier(this.frameStyle);
    }
    return this.cachedFrameModifier;
  }

  private isSolidFooter(): boolean {
    return this.geometry.footer.surface === 'solid';
  }
  private resolvedFooterFrameStyle(): ReaderFooterFrameStyle {
    const solid = this.isSolidFooter();
    if (solid === this.frameStyle.footer.solid) return this.frameStyle.footer;
    const bg = this.frameStyle.footer.solid ? this.frameStyle.footer.backgroundColor : this.frameStyle.backgroundColor;
    return new ReaderFooterFrameStyle(solid, bg, solid ? 'solid' : 'floating', this.frameStyle.footer.topBorderColor);
  }
  private transitionHeaderId(): string {
    return this.transitionHeaderNativeId || this.footerTransitionId + ':transition-header';
  }

  private observeMount(): void {
    if (!readerTransitionsEnabled() || !this.pageVisible) return;
    const nodes: string[] = [];
    if (this.headerVisible && !this.headerPresentationOnly && this.geometry.header.height > 0) nodes.push(this.transitionHeaderId());
    if (this.geometry.footer.height > 0) nodes.push(this.footerTransitionId);
    if (nodes.length > 0) readerBeginTransition({ kind: 'surface', action: 'mount', subject: 'page-scaffold',
      scope: this.footerTransitionId, nodes, axis: 'x' });
  }

  @Builder private footerVeil($$: ReaderFooterVeilSlot) {
    if ($$.paint.height > 0) {
      Column().id('reader-floating-footer-veil')
        .width('100%').height($$.paint.height)
        .layoutGravity(LocalizedAlignment.BOTTOM).zIndex(19)
        .linearGradient({ direction: GradientDirection.Bottom, colors: $$.paint.colors })
        .expandSafeArea([SafeAreaType.SYSTEM, SafeAreaType.CUTOUT], [SafeAreaEdge.BOTTOM])
        .hitTestBehavior(HitTestMode.None)
        .accessibilityLevel('no');
    }
  }

  build() {
    Stack({ alignContent: this.frameStyle.alignment === 'top' ? Alignment.Top : Alignment.TopStart }) {
      Stack({ alignContent: Alignment.TopStart }) { this.content(); }
        .width('100%').height(this.geometry.content.nativeEndInset > 0 ?
          `calc(100% - ${this.geometry.content.nativeEndInset}vp)` : '100%')
        .clip(this.geometry.content.nativeEndInset > 0).zIndex(0)
        .hitTestBehavior(this.transparentContent ? HitTestMode.Transparent : HitTestMode.Default);
      if (this.headerVisible || this.headerPresentationOnly) {
        Column() {
          ReaderFixedHeaderHost({ style: this.frameStyle.header, measurementKey: this.headerMeasurementKey,
            content: (): void => {
              this.header();
              this.subHeader();
            },
            onHeightChange: (height: number, presentedKey: number): void => this.onHeaderHeightChange(height, presentedKey) });
        }.id(readerTransitionsEnabled() ? this.transitionHeaderId() : undefined)
          .width('100%').padding({ left: this.geometry.header.insetLeft, right: this.geometry.header.insetRight })
          .margin({ top: this.geometry.header.top }).zIndex(10)
          .expandSafeArea(this.frameStyle.header.topSafeInset > 0 ? [SafeAreaType.SYSTEM, SafeAreaType.CUTOUT] : [],
            this.frameStyle.header.topSafeInset > 0 ? [SafeAreaEdge.TOP] : [])
          .visibility(this.headerPresentationOnly ? Visibility.None : Visibility.Visible)
          .opacity(this.headerOpacity)
          .hitTestBehavior(this.headerPresentationOnly ? HitTestMode.None : HitTestMode.Default)
          .responseRegion(readerLayoutCarrierResponseRegion());
      }
      this.footerVeil({ paint: readerFloatingFooterVeilPaint(
        this.geometry.footer, this.appThemeScheme, this.floatingFooterVeil) });
      // Keep sibling blocking on a child hit. A layout carrier's empty lane
      // has no hit region of its own, even when it spans the viewport width.
      Column() {
        ReaderFooterHost({
          style: this.resolvedFooterFrameStyle(),
          footerGeometry: this.geometry.footer,
          measurementKey: this.footerMeasurementKey,
          auditFooterDock: this.auditFooterDock,
          transitionId: this.footerTransitionId,
          content: (): void => { this.footer(); },
          onHeightChange: (height: number, presentedKey: number): void => this.onFooterHeightChange(height, presentedKey),
        });
      }.width('100%').layoutGravity(LocalizedAlignment.BOTTOM).zIndex(20)
        .hitTestBehavior(HitTestMode.Default)
        .responseRegion(readerLayoutCarrierResponseRegion(this.resolvedFooterFrameStyle().mode !== 'floating'));
      Stack({ alignContent: Alignment.TopStart }) { this.overlayContent(); }
        .width('100%').height('100%').zIndex(30).hitTestBehavior(HitTestMode.Transparent);
    }.width('100%').height('100%')
      .padding({ left: this.geometry.frameInsetLeft, right: this.geometry.frameInsetRight })
      .attributeModifier(this.frameModifier())
      .expandSafeArea(
        this.frameStyle.safeArea === 'none' ? [] : [SafeAreaType.SYSTEM, SafeAreaType.CUTOUT],
        this.frameStyle.safeArea === 'none' ? [] :
          this.frameStyle.safeArea === 'systemCutoutAll' ?
            [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM, SafeAreaEdge.START, SafeAreaEdge.END] :
            [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM])
      .ignoreLayoutSafeArea(
        this.frameStyle.safeArea === 'none' ? [] : [LayoutSafeAreaType.SYSTEM],
        this.frameStyle.safeArea === 'none' ? [] :
          this.frameStyle.safeArea === 'systemCutoutAll' ? [LayoutSafeAreaEdge.ALL] :
            [LayoutSafeAreaEdge.TOP, LayoutSafeAreaEdge.BOTTOM])
      .opacity(this.pageVisible ? 1 : 0)
      .hitTestBehavior(this.pageVisible && !this.transparentContent ? HitTestMode.Default : HitTestMode.Transparent)
      .onAppear((): void => this.observeMount());
  }
}
