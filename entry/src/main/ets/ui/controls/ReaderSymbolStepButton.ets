import { READER_CIRCULAR_ACTION_DISC_VP, READER_CIRCULAR_ACTION_RADIUS_VP } from '../foundation/ReaderSurfaceResolvers';
import { ReaderPressFeedback } from '../foundation/ReaderPressFeedback';
import { readerPressAnimation, readerPressOpacity, readerPressPointer, readerPressScale } from '../foundation/ReaderPressMotion';
import { readerUnionTouchRegion } from './ReaderActionAccessibility';
import { readerAppColor } from '../foundation/ReaderAppColors';
import { ReaderSymbolIcon } from '../foundation/ReaderSymbolIcon';
import { TOK_BORDER_W } from '../foundation/ReaderTokens';

/** Shared 36vp symbol stepper with an independent 44vp hit target. */
@Component
export struct ReaderSymbolStepButton {
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @State private pressPointer: number = -1;
  @Prop symbol: Resource;
  @Prop scheme: string = 'day';
  @Prop accessibilityLabel: string = '';
  @Prop disabledReason: string = '当前不可用';
  @Prop buttonId: string = '';
  @Prop @Watch('resetPress') actionEnabled: boolean = true;
  inputCurrent: () => boolean = (): boolean => true;
  onAction: () => void = (): void => {};

  private resetPress(): void { this.pressPointer = -1; }
  aboutToDisappear(): void { this.resetPress(); }

  build() {
    Button({ type: ButtonType.Circle, stateEffect: false }) {
      ReaderSymbolIcon({
        symbol: this.symbol,
        iconSize: 16,
        iconColor: readerAppColor('TOK_READ_INK', this.scheme),
      });
    }
      .id(this.buttonId.length > 0 ? this.buttonId : undefined)
      .scale(readerPressScale(this.pressPointer >= 0, this.reduceMotion))
      .opacity(readerPressOpacity(this.pressPointer >= 0, this.reduceMotion, this.actionEnabled ? 1 : 0.45))
      .animation(readerPressAnimation(this.reduceMotion))
      .width(READER_CIRCULAR_ACTION_DISC_VP).height(READER_CIRCULAR_ACTION_DISC_VP).padding(0)
      .responseRegion(readerUnionTouchRegion(READER_CIRCULAR_ACTION_DISC_VP, READER_CIRCULAR_ACTION_DISC_VP))
      .accessibilityText(this.accessibilityLabel)
      .accessibilityDescription(this.actionEnabled ? '' : this.disabledReason)
      .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_READ_ELEVATED', this.scheme), this.scheme,
        READER_CIRCULAR_ACTION_RADIUS_VP, READER_CIRCULAR_ACTION_RADIUS_VP, this.actionEnabled))
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
      .borderRadius(READER_CIRCULAR_ACTION_RADIUS_VP)
      .enabled(this.actionEnabled)
      .onTouch((event: TouchEvent): void => {
        this.pressPointer = readerPressPointer(event, this.pressPointer, this.actionEnabled && this.inputCurrent());
      })
      .onClick((): void => { if (this.actionEnabled && this.inputCurrent()) this.onAction(); });
  }
}
