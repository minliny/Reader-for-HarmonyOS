import { READER_EFFECT_SYS_OPTIONS } from '../surfaces/ReaderSurfaceSpecs';
import { readerPageAreaLength } from './ReaderPageShell';
import { ReaderHeaderFrameModifier, readerLayoutCarrierResponseRegion } from './ReaderPageNativeAttributes';
import { ReaderHeaderFrameStyle } from './ReaderFrameStyle';
import { ReaderNativeSlotMeasurement } from './ReaderNativeSlotMeasurement';

/** Actual native header owner. Compound title/tools or search/filter/statistics
 * slots measure together so expansion updates their scroll clearance. */
@Component
export struct ReaderFixedHeaderHost {
  @Prop style: ReaderHeaderFrameStyle;
  @Prop @Watch('requestMeasurement') measurementKey: number = 0;
  @Prop @Watch('requestMeasurement') transitionId: string = '';
  private readonly nativeMeasurement: ReaderNativeSlotMeasurement = new ReaderNativeSlotMeasurement();
  onHeightChange: (height: number, presentedKey: number) => void = (_height: number, _presentedKey: number): void => {};
  @BuilderParam content: () => void = this.emptySlot;
  @Builder private emptySlot() {}

  private resolvedId(): string {
    return this.transitionId.length > 0 ? this.transitionId : this.nativeMeasurement.id;
  }

  private hasBackdropBlur(): boolean {
    return !this.style.transparent && this.style.blurRadius > 0 && this.style.blurColor.length > 0;
  }

  private backdropEffect(): BackgroundEffectOptions | undefined {
    if (!this.hasBackdropBlur()) return undefined;
    return {
      radius: this.style.blurRadius,
      saturation: this.style.blurSaturation,
      brightness: this.style.blurBrightness,
      color: this.style.blurColor,
      inactiveColor: this.style.backgroundColor,
      policy: BlurStyleActivePolicy.FOLLOWS_WINDOW_ACTIVE_STATE,
    };
  }

  build() {
    Stack({ alignContent: Alignment.Bottom }) {
      // Match the measured Stack height after the content establishes it.
      Row() {}
        .width('100%').height(LayoutPolicy.matchParent)
        .hitTestBehavior(HitTestMode.None)
        .accessibilityLevel('no')
        .expandSafeArea(this.style.topSafeInset > 0 ? [SafeAreaType.SYSTEM, SafeAreaType.CUTOUT] : [],
          this.style.topSafeInset > 0 ? [SafeAreaEdge.TOP] : [])
        .backgroundColor(this.style.transparent || this.hasBackdropBlur()
          ? Color.Transparent : this.style.backgroundColor)
        .backgroundEffect(this.backdropEffect(), READER_EFFECT_SYS_OPTIONS);
      Column() { this.content(); }
        .width('100%')
        .padding({ top: this.style.topSafeInset });
      Row() {}
        .width('100%')
        .height('1px')
        .backgroundColor(this.style.bottomDividerColor.length > 0 ? this.style.bottomDividerColor : Color.Transparent)
        .opacity(this.style.bottomDividerColor.length > 0 ? 1 : 0)
        .hitTestBehavior(HitTestMode.None)
        .accessibilityLevel('no');
    }
      .width('100%')
      .expandSafeArea(this.style.topSafeInset > 0 ? [SafeAreaType.SYSTEM, SafeAreaType.CUTOUT] : [],
        this.style.topSafeInset > 0 ? [SafeAreaEdge.TOP] : [])
      .attributeModifier(new ReaderHeaderFrameModifier(this.style))
      .hitTestBehavior(HitTestMode.Default)
      .responseRegion(readerLayoutCarrierResponseRegion(!this.style.transparent || this.style.topSafeInset > 0))
      .id(this.resolvedId())
      .onAppear((): void => this.nativeMeasurement.mount(this.getUIContext(), this.measurementKey,
        (height: number, key: number): void => this.onHeightChange(height, key), this.resolvedId()))
      .onDisAppear((): void => this.nativeMeasurement.unmount())
      .onAreaChange(this.areaChangeHandler(this.measurementKey));
  }

  private requestMeasurement(): void { this.nativeMeasurement.request(this.measurementKey, this.resolvedId()); }

  private areaChangeHandler(presentedKey: number): (_old: Area, next: Area) => void {
    return (_old: Area, next: Area): void => {
      if (presentedKey !== this.measurementKey) return;
      const height = readerPageAreaLength(next.height);
      if (Number.isFinite(height) && height >= 0) this.onHeightChange(height, presentedKey);
    };
  }
}
