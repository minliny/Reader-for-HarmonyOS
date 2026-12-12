import type { MeasureOptions } from '@ohos.measure';
import { readerAppColor } from '../foundation/ReaderAppColors';
import { registerReaderFonts } from '../foundation/ReaderFonts';
import { readerWindowMetrics } from '../foundation/ReaderWindowEnvironment';
import { readerInteractiveSafeLeft, readerInteractiveSafeRight } from '../foundation/ReaderWindowMetrics';
import { readerSelectAvailableWidth, readerSelectTriggerWidth } from '../foundation/ReaderSelectGeometry';
import {
  TOK_BORDER_W,
  TOK_SPACE_CONTROL_INLINE,
} from '../foundation/ReaderTokens';
import { readerMotionAnimateParam } from '../foundation/ReaderMotionPolicy';
import { ReaderPressFeedback } from '../foundation/ReaderPressFeedback';
import { readerPressAnimation, readerPressOpacity, readerPressPointer, readerPressScale } from '../foundation/ReaderPressMotion';
import { READER_LAYOUT_DEBUG_BUILD, READER_LAYOUT_ROTATION_ENVELOPE } from '../foundation/ReaderLayoutInvariantSignals';
import { readerLineHeightFp, TYPE_SELECT_DEFAULT_VALUE } from '../foundation/ReaderTypography';
import { readerUiSymbol } from '../foundation/ReaderActionIconResources';
import { ReaderSymbolIcon } from '../foundation/ReaderSymbolIcon';

// The trigger stays in the form row. Its popup is hosted separately so
// option targets remain within their own ArkUI hit-testing bounds.
const TRIGGER_H = 44;
const SELECT_PAD = TOK_SPACE_CONTROL_INLINE; // 10
const CHEVRON_GAP = 8;
const CHEVRON_SIZE = 12;

export type ReaderSelectVariant = 'default';

@Component
export struct ReaderSelect {
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerWindowLayoutRevision') private readerWindowLayoutRevision: number = 0;
  @StorageProp('readerWindowAvoidanceRevision') private readerWindowAvoidanceRevision: number = 0;

  @Prop value: string = '';
  @Prop options: string[] = [];
  @Prop isOpen: boolean = false;
  @Prop @Watch('resetPress') actionEnabled: boolean = true;
  @State private pressPointer: number = -1;
  // One variant selects a complete visual contract. This replaces the old
  // independent booleans, which could describe contradictory combinations.
  @Prop variant: ReaderSelectVariant = 'default';
  @Prop reduceMotion: boolean = false;
  // default: 当前按钮可用宽度上限；其他明确的字段变体保留其固定宽合同。
  @Prop controlWidth: number = 0;
  /** Measured caller cap for the default trigger. -1 keeps intrinsic sizing. */
  @Prop maxTriggerWidthVp: number = -1;
  /** Optional address of the source-group or appearance-library native action. */
  @Prop focusId: string = '';
  @Prop nativeAnchorId: string = '';
  onToggle: () => void = (): void => {};
  private mounted: boolean = false;

  aboutToAppear(): void {
    this.mounted = true;
    registerReaderFonts(this.getUIContext().getFont());
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.resetPress();
  }

  private resetPress(): void { this.pressPointer = -1; }

  build() {
    // 收起/展开态同构；面板由宿主 overlay 覆盖，不参与字段行的测量。
    Stack({ alignContent: Alignment.TopStart }) {
      this.phoneTrigger();
    }
    .id(this.nativeAnchorId)
    .width(this.resolvedWidth())
    .height(this.triggerHeight());
  }

  @Builder
  private phoneTrigger() {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      this.standardTrigger();
    }
    .width('100%')
    .height(this.triggerHeight())
    .padding(0)
    .backgroundColor(Color.Transparent)
    .borderRadius(this.triggerHeight() / 2)
    .id(this.focusId)
    .accessibilityText(this.value)
    .accessibilityDescription(this.isOpen ? '已展开' : '已收起')
    .enabled(this.actionEnabled)
    .onTouch((event: TouchEvent): void => {
      this.pressPointer = readerPressPointer(event, this.pressPointer, this.mounted && this.actionEnabled);
    })
    .onClick((): void => { if (this.mounted && this.actionEnabled) this.onToggle(); });
  }

  @Builder
  private standardTrigger() {
    Row({ space: CHEVRON_GAP }) {
      Text(this.value).layoutWeight(1)
        .fontFamily(TYPE_SELECT_DEFAULT_VALUE.fontFamily).fontWeight(TYPE_SELECT_DEFAULT_VALUE.fontWeight)
        .fontSize(TYPE_SELECT_DEFAULT_VALUE.fontSizeFp)
        .lineHeight(readerLineHeightFp(TYPE_SELECT_DEFAULT_VALUE.lineHeightFp, TYPE_SELECT_DEFAULT_VALUE.fontSizeFp)).halfLeading(true)
        .fontColor(readerAppColor('TOK_INK', this.appThemeScheme)).textAlign(TextAlign.Start)
        .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
      Stack({ alignContent: Alignment.Center }) {
        ReaderSymbolIcon({
          symbol: readerUiSymbol('chevronDown'),
          iconSize: CHEVRON_SIZE,
          iconColor: readerAppColor('TOK_MUTED', this.appThemeScheme),
        });
      }.width(CHEVRON_SIZE).height(CHEVRON_SIZE).flexShrink(0)
        .rotate({ angle: this.isOpen ? 180 : 0 })
        .customProperty(READER_LAYOUT_ROTATION_ENVELOPE,
          typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD ? true : undefined)
        .animation(this.dropdownAnimation());
    }
    .scale(readerPressScale(this.pressPointer >= 0, this.reduceMotion))
    .opacity(readerPressOpacity(this.pressPointer >= 0, this.reduceMotion))
    .animation(readerPressAnimation(this.reduceMotion))
    .width('100%').height(this.triggerHeight())
    .padding({ left: SELECT_PAD, right: SELECT_PAD })
    .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE_STRONG', this.appThemeScheme) })
    .attributeModifier(this.triggerFeedback())
    .alignItems(VerticalAlign.Center);
  }

  private triggerFeedback(): ReaderPressFeedback {
    const radius = this.triggerHeight() / 2;
    return new ReaderPressFeedback(readerAppColor('TOK_SURFACE_FIELD', this.appThemeScheme), this.appThemeScheme,
      radius, radius, this.actionEnabled, this.pressPointer >= 0, false);
  }

  // Native fp measurement already includes system text scaling. Do not
  // multiply it by systemFontScale a second time.
  private resolvedWidth(): number {
    this.readerWindowLayoutRevision;
    this.readerWindowAvoidanceRevision;
    const context = this.getUIContext();
    const style = TYPE_SELECT_DEFAULT_VALUE;
    const width = context.px2vp(context.getMeasureUtils().measureText({ textContent: this.value,
      fontSize: style.fontSizeFp, fontFamily: style.fontFamily, fontWeight: style.fontWeight }));
    const metrics = readerWindowMetrics();
    const windowAvailable = readerSelectAvailableWidth(
      this.readerWindowLayoutRevision < 0 || this.readerWindowAvoidanceRevision < 0 ? 0 : metrics.windowRect.width,
      readerInteractiveSafeLeft(metrics), readerInteractiveSafeRight(metrics));
    const available = this.maxTriggerWidthVp >= 0 ? Math.min(windowAvailable, this.maxTriggerWidthVp) : windowAvailable;
    return Math.min(available, Math.max(44, readerSelectTriggerWidth(width, available, this.controlWidth)));
  }

  private triggerHeight(): number {
    const style = TYPE_SELECT_DEFAULT_VALUE;
    return Math.max(TRIGGER_H, this.measuredValueHeight(style.fontSizeFp, style.fontFamily, style.fontWeight,
      style.lineHeightFp) + 16);
  }

  private measuredValueHeight(fontSize: number, fontFamily: string, fontWeight: number, lineHeight: number | undefined): number {
    this.readerWindowLayoutRevision;
    this.readerWindowAvoidanceRevision;
    const options: MeasureOptions = { textContent: this.value || '字', fontSize, fontFamily, fontWeight };
    if (lineHeight !== undefined) options.lineHeight = `${lineHeight}fp`;
    const context = this.getUIContext();
    const height = context.px2vp(Number(context.getMeasureUtils().measureTextSize(options).height));
    return Number.isFinite(height) ? Math.ceil(height) : 15;
  }

  private dropdownAnimation(): AnimateParam {
    return this.reduceMotion ? { duration: 0 } :
      readerMotionAnimateParam(this.isOpen ? 'dropdown.menu.expand' : 'dropdown.menu.collapse', false);
  }
}
