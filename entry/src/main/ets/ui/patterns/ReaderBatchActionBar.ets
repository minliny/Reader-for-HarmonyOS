import { LengthMetrics } from '@kit.ArkUI';
import { readerAppColor } from '../foundation/ReaderThemeRegistry';
import { ReaderBatchActionItem as ReaderBatchActionModel, readerBatchActionCanDispatch, readerBatchActionEnabled,
  readerBatchActionRows, readerReadableFontScale, readerScaledControlHeight,
  type ReaderBatchActionItemState, type ReaderBatchActionRowBinding }
  from '../foundation/ReaderSurfaceResolvers';
import { readerIslandCardPaint } from '../surfaces/ReaderReadingPanelPaint';
import { ReaderPressFeedback } from '../foundation/ReaderPressFeedback';
import { READER_FONT_NOTO_SANS_SC_UI_MEDIUM } from '../foundation/ReaderFontFamilies';
import { readerPressAnimation, readerPressOpacity, readerPressPointer, readerPressScale } from '../foundation/ReaderPressMotion';
import { TOK_BORDER_W, TOK_RADIUS_MD } from '../foundation/ReaderTokens';

export type { ReaderBatchActionTone } from '../foundation/ReaderSurfaceResolvers';

@Observed
export class ReaderBatchActionItem extends ReaderBatchActionModel<Resource> {
  constructor(item: ReaderBatchActionItemState<Resource>) {
    super(item);
  }
}

@Component
export struct ReaderBatchActionBar {
  @StorageProp('readerAppScheme') private appScheme: string = 'day';
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @Link items: ReaderBatchActionItem[];
  onAction: (id: string) => void = (_id: string): void => {};

  build() {
    Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(8) } }) {
      ForEach(readerBatchActionRows(this.items), (row: ReaderBatchActionRowBinding<ReaderBatchActionItem>): void => {
        ReaderBatchActionCell({ item: row.item, scheme: this.appScheme,
          fontScale: this.systemFontScale, onTap: (): void => this.dispatch(row) })
          .flexBasis(this.systemFontScale >= 1.6 ? '100%' : 132)
          .flexGrow(1).flexShrink(1).constraintSize({ maxWidth: '100%' });
      }, (row: ReaderBatchActionRowBinding<ReaderBatchActionItem>): string => row.key);
    }
    .width('100%')
    .padding({ left: 8, right: 8, top: 6, bottom: 6 })
    .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
    .border({ width: TOK_BORDER_W, color: readerIslandCardPaint(this.appScheme, false).border })
    .borderRadius(TOK_RADIUS_MD)
    .clip(true);
  }

  private dispatch(row: ReaderBatchActionRowBinding<ReaderBatchActionItem>): void {
    if (readerBatchActionCanDispatch(this.items, row.item.id, row.key)) this.onAction(row.item.id);
  }
}

@Component
struct ReaderBatchActionCell {
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @State private pressPointer: number = -1;
  @ObjectLink @Watch('resetPress') item: ReaderBatchActionItem;
  @Prop scheme: string = 'day';
  @Prop fontScale: number = 1;
  onTap: () => void = (): void => {};

  private resetPress(): void { this.pressPointer = -1; }
  aboutToDisappear(): void { this.resetPress(); }

  build() {
    Row({ space: 6 }) {
      if (this.item.busy) {
        LoadingProgress().width(16).height(16).color(this.foreground());
      } else {
        Image(this.item.icon).width(18).height(18).fillColor(this.foreground()).draggable(false);
      }
      Text(this.item.label)
        .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM).fontSize(14).fontColor(this.foreground())
        .wordBreak(WordBreak.BREAK_ALL).layoutWeight(1);
    }
    .scale(readerPressScale(this.pressPointer >= 0, this.reduceMotion))
    .opacity(readerPressOpacity(this.pressPointer >= 0, this.reduceMotion, this.item.enabled ? 1 : 0.45))
    .animation(readerPressAnimation(this.reduceMotion))
    .constraintSize({ minHeight: readerScaledControlHeight(44, 20, readerReadableFontScale(this.fontScale)) })
    .padding({ left: 10, right: 10, top: 6, bottom: 6 })
    .border({ width: TOK_BORDER_W, color: this.item.tone === 'danger' ?
      readerAppColor('app.action.destructive', this.scheme) :
      readerIslandCardPaint(this.scheme, false).border })
    .attributeModifier(new ReaderPressFeedback(this.item.tone === 'danger' ?
      readerAppColor('app.action.destructiveSoft', this.scheme) : readerIslandCardPaint(this.scheme, false).surface,
      this.scheme, TOK_RADIUS_MD, TOK_RADIUS_MD, readerBatchActionEnabled(this.item)))
    .enabled(readerBatchActionEnabled(this.item))
    .accessibilityRole(AccessibilityRoleType.BUTTON)
    .accessibilityText(this.item.busy ? `${this.item.label}，处理中` : this.item.label)
    .onTouch((event: TouchEvent): void => {
      this.pressPointer = readerPressPointer(event, this.pressPointer, readerBatchActionEnabled(this.item));
    })
    .onClick((): void => this.onTap());
  }

  private foreground(): string {
    if (!this.item.enabled) return readerAppColor('TOK_MUTED', this.scheme);
    return this.item.tone === 'danger'
      ? readerAppColor('app.action.destructive', this.scheme) : readerAppColor('TOK_READ_INK', this.scheme);
  }
}
