import { readerAppColor } from '../foundation/ReaderAppColors';
import { ReaderSymbolIcon } from '../foundation/ReaderSymbolIcon';
import { TOK_BORDER_W } from '../foundation/ReaderTokens';

/** Shared 36vp symbol stepper with an independent 44vp hit target. */
@Component
export struct ReaderSymbolStepButton {
  @Prop symbol: Resource;
  @Prop scheme: string = 'day';
  @Prop accessibilityLabel: string = '';
  @Prop actionEnabled: boolean = true;
  onAction: () => void = (): void => {};

  build() {
    Button({ type: ButtonType.Circle, stateEffect: false }) {
      ReaderSymbolIcon({
        symbol: this.symbol,
        iconSize: 16,
        iconColor: readerAppColor('TOK_READ_INK', this.scheme),
      });
    }
      .width(36).height(36).padding(0)
      .responseRegion({ x: -4, y: -4, width: 44, height: 44 })
      .accessibilityText(this.accessibilityLabel)
      .backgroundColor(readerAppColor('TOK_READ_ELEVATED', this.scheme))
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
      .borderRadius(18)
      .enabled(this.actionEnabled)
      .opacity(this.actionEnabled ? 1 : 0.45)
      .onClick((): void => { if (this.actionEnabled) this.onAction(); });
  }
}
