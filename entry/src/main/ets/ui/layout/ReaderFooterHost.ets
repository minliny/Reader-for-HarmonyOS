import { READER_LAYOUT_DEBUG_BUILD, READER_LAYOUT_FOOTER } from '../foundation/ReaderLayoutInvariantSignals';
import { ReaderBottomActionDock } from '../surfaces/ReaderBottomActionDock';
import { ReaderFooterFrameStyle, type ReaderFooterMode } from './ReaderFrameStyle';
import { ReaderNativeSlotMeasurement } from './ReaderNativeSlotMeasurement';
import { ReaderPageFooterGeometry, readerTrayBorder, readerTrayScrollLimit, readerTrayMeasuredHeight } from './ReaderPageGeometry';
import { ReaderFooterFrameModifier, readerLayoutCarrierResponseRegion } from './ReaderPageNativeAttributes';
import { readerPageAreaLength } from './ReaderPageShell';

/** Sole native footer host for secondary pages. Owns tray/solid surface paint,
 * bottom safe area / keyboard lift separation, and slot height measurement. */
@Component
export struct ReaderFooterHost {
  @Prop style: ReaderFooterFrameStyle;
  @Prop footerGeometry: ReaderPageFooterGeometry;
  @Prop @Watch('requestMeasurement') measurementKey: number = 0;
  @Prop auditFooterDock: boolean = true;
  @Prop @Watch('requestMeasurement') transitionId: string = '';
  private readonly nativeMeasurement: ReaderNativeSlotMeasurement = new ReaderNativeSlotMeasurement();
  onHeightChange: (height: number, presentedKey: number) => void = (_height: number, _presentedKey: number): void => {};
  @BuilderParam content: () => void = this.emptySlot;
  @Builder private emptySlot() {}

  private effectiveMode(): ReaderFooterMode {
    if (this.footerGeometry.surface === 'solid') return 'solid';
    return this.style.mode === 'solid' ? 'floating' : this.style.mode;
  }

  private liftedByKeyboard(): boolean {
    return this.footerGeometry.keyboardLift > 0;
  }

  private traySafeBottom(): number {
    return this.liftedByKeyboard() ? 0 : this.footerGeometry.bottom;
  }

  private outerMarginBottom(): number {
    if (this.effectiveMode() === 'floating') return this.footerGeometry.bottom;
    return this.liftedByKeyboard() ? this.footerGeometry.bottom : 0;
  }

  private resolvedId(): string {
    return this.transitionId.length > 0 ? this.transitionId : this.nativeMeasurement.id;
  }

  private requestMeasurement(): void {
    this.nativeMeasurement.request(this.measurementKey, this.resolvedId());
  }

  private publishMeasurement(height: number, presentedKey: number): void {
    if (presentedKey !== this.measurementKey || !Number.isFinite(height) || height < 0) return;
    if (height === 0 && this.footerGeometry.height > 0) return;
    const measured = this.effectiveMode() === 'floatingActionBar'
      ? readerTrayMeasuredHeight(this.footerGeometry.actionViewportHeight, height) : height;
    this.onHeightChange(measured, presentedKey);
  }

  private areaChangeHandler(presentedKey: number): (_old: Area, next: Area) => void {
    return (_old: Area, next: Area): void => this.publishMeasurement(readerPageAreaLength(next.height), presentedKey);
  }

  @Builder
  private measuredContent() {
    // Measure the viewport, not the natural height of its scrollable content.
    // A zero budget still mounts this measurement node to retire the old height.
    Column() {
      if (this.effectiveMode() !== 'floatingActionBar') {
        this.content();
      } else if (this.footerGeometry.actionViewportHeight > 0) {
        Scroll() {
          Column() { this.content(); }
            .width('100%')
            .padding({ top: 10, bottom: this.liftedByKeyboard() ? 10 : 6 });
        }
        .width('100%')
        .constraintSize({ maxHeight: readerTrayScrollLimit(this.footerGeometry.actionViewportHeight) })
        .scrollBar(BarState.Auto);
      }
    }
      .width('100%')
      .padding({ left: this.footerGeometry.insetLeft, right: this.footerGeometry.insetRight })
      .hitTestBehavior(HitTestMode.Default)
      .responseRegion(readerLayoutCarrierResponseRegion(this.effectiveMode() !== 'floating'))
      .id(this.resolvedId())
      .customProperty(READER_LAYOUT_FOOTER, READER_LAYOUT_DEBUG_BUILD && this.auditFooterDock ? true : undefined)
      .onAppear((): void => this.nativeMeasurement.mount(this.getUIContext(), this.measurementKey,
        (height: number, key: number): void => this.publishMeasurement(height, key), this.resolvedId()))
      .onDisAppear((): void => this.nativeMeasurement.unmount())
      .onAreaChange(this.areaChangeHandler(this.measurementKey));
  }

  build() {
    if (this.effectiveMode() === 'floatingActionBar') {
      Column() {
        ReaderBottomActionDock({
          mode: 'floatingActionBar',
          topRadius: 24,
          dockStrokeWidth: readerTrayBorder(this.footerGeometry.actionViewportHeight),
          paddingTop: 0,
          paddingBottom: this.traySafeBottom(),
          dockElevated: true,
          content: (): void => { this.measuredContent(); },
        });
      }
        .width('100%')
        .margin({ bottom: this.outerMarginBottom() })
        .hitTestBehavior(HitTestMode.Default)
        .responseRegion(readerLayoutCarrierResponseRegion(true));
    } else if (this.effectiveMode() === 'solid') {
      Column() {
        this.measuredContent();
      }
        .width('100%')
        .padding({ bottom: this.traySafeBottom() })
        .margin({ bottom: this.outerMarginBottom() })
        .hitTestBehavior(HitTestMode.Default)
        .responseRegion(readerLayoutCarrierResponseRegion(true))
        .onTouch((): void => {})
        .attributeModifier(new ReaderFooterFrameModifier(this.style));
    } else {
      Column() {
        this.measuredContent();
      }
        .width('100%')
        .margin({ bottom: this.outerMarginBottom() })
        .hitTestBehavior(HitTestMode.Default)
        .responseRegion(readerLayoutCarrierResponseRegion(false));
    }
  }
}
