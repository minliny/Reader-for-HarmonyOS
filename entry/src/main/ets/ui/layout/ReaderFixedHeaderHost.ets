import { readerMotionAnimateParam, readerMotionReducedFadeParam } from '../foundation/ReaderMotionPolicy';
import { APP_HEADER_BAR_HEIGHT } from '../foundation/ReaderHeaderMetrics';
import { readerPageAreaLength } from './ReaderPageShell';
import {
  ReaderHeaderBackdropModifier,
  ReaderHeaderFrameModifier,
  readerLayoutCarrierResponseRegion,
} from './ReaderPageNativeAttributes';
import { ReaderHeaderFrameStyle } from './ReaderFrameStyle';
import { ReaderNativeSlotMeasurement } from './ReaderNativeSlotMeasurement';

/** Actual native header owner. Compound title/tools or search/filter/statistics
 * slots measure together so expansion updates their scroll clearance. */
@Component
export struct ReaderFixedHeaderHost {
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @Prop style: ReaderHeaderFrameStyle;
  @Prop layoutDebugHeaderKey: string = '';
  @Prop @Watch('requestMeasurement') measurementKey: number = 0;
  @State private hostHeight: number = 0;
  private readonly nativeMeasurement: ReaderNativeSlotMeasurement = new ReaderNativeSlotMeasurement();
  onHeightChange: (height: number, presentedKey: number) => void = (_height: number, _presentedKey: number): void => {};
  @BuilderParam content: () => void = this.emptySlot;
  @Builder private emptySlot() {}

  private backdropHeight(): number {
    return this.hostHeight > 0 ? this.hostHeight : APP_HEADER_BAR_HEIGHT + this.style.topSafeInset;
  }

  private updateHostHeight(height: number): void {
    if (Number.isFinite(height) && height > 0 && Math.abs(height - this.hostHeight) > 0.1) {
      this.hostHeight = height;
    }
  }

  build() {
    Stack({ alignContent: Alignment.Bottom }) {
      if (this.style.preserveBackdropPaint) {
        Row() {}
          .width('100%')
          .height(this.backdropHeight())
          .position({ x: 0, y: 0 })
          .expandSafeArea(this.style.topSafeInset > 0 ? [SafeAreaType.SYSTEM, SafeAreaType.CUTOUT] : [],
            this.style.topSafeInset > 0 ? [SafeAreaEdge.TOP] : [])
          .attributeModifier(new ReaderHeaderBackdropModifier(this.style))
          .animation(this.reduceMotion ? readerMotionReducedFadeParam() : readerMotionAnimateParam('app.sheet.scrim', false))
          .hitTestBehavior(HitTestMode.None)
          .accessibilityLevel('no');
      }
      Column() { this.content(); }
        .width('100%')
        .padding({ top: this.style.topSafeInset });
      Row() {}
        .width('100%')
        .height('1px')
        .backgroundColor(this.style.bottomDividerColor.length > 0 ? this.style.bottomDividerColor : Color.Transparent)
        .opacity(this.style.bottomDividerColor.length > 0 ? this.style.backdropOpacity : 0)
        .animation(this.reduceMotion ? readerMotionReducedFadeParam() : readerMotionAnimateParam('app.sheet.scrim', false))
        .hitTestBehavior(HitTestMode.None)
        .accessibilityLevel('no');
    }
      .width('100%')
      .expandSafeArea(this.style.topSafeInset > 0 ? [SafeAreaType.SYSTEM, SafeAreaType.CUTOUT] : [],
        this.style.topSafeInset > 0 ? [SafeAreaEdge.TOP] : [])
      .attributeModifier(new ReaderHeaderFrameModifier(this.style))
      .animation(this.style.preserveBackdropPaint ? undefined :
        (this.reduceMotion ? readerMotionReducedFadeParam() : readerMotionAnimateParam('app.sheet.scrim', false)))
      .hitTestBehavior(HitTestMode.Default)
      .responseRegion(readerLayoutCarrierResponseRegion(!this.style.transparent || this.style.topSafeInset > 0))
      .id(this.nativeMeasurement.id)
      .customProperty('readerLayoutDebugOpaqueHeader', this.layoutDebugHeaderKey)
      .onAppear((): void => this.nativeMeasurement.mount(this.getUIContext(), this.measurementKey,
        (height: number, key: number): void => {
          this.updateHostHeight(height);
          this.onHeightChange(height, key);
        }))
      .onDisAppear((): void => this.nativeMeasurement.unmount())
      .onAreaChange(this.areaChangeHandler(this.measurementKey));
  }

  private requestMeasurement(): void { this.nativeMeasurement.request(this.measurementKey); }

  private areaChangeHandler(presentedKey: number): (_old: Area, next: Area) => void {
    return (_old: Area, next: Area): void => {
      if (presentedKey !== this.measurementKey) return;
      const height = readerPageAreaLength(next.height);
      if (Number.isFinite(height) && height >= 0) {
        this.updateHostHeight(height);
        this.onHeightChange(height, presentedKey);
      }
    };
  }
}
