import { LengthMetrics } from '@kit.ArkUI';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { ReaderDelayedRowPress, readerAnimatePress, readerPressOpacity, readerPressScale } from '../../../ui/foundation/ReaderPressMotion';
import { SharedDownloadActionButton } from './SharedDownloadSheetContent';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { DownloadChapterRowModel } from '../presentation/SharedDownloadRowModels';
import type { SharedDownloadReadingControl } from '../presentation/SharedDownloadUiContract';

@Component
export struct SharedDownloadChapterRow {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @ObjectLink model: DownloadChapterRowModel;
  @Prop sourceId: string = '';
  @Prop titleControlId: string = '';
  @Prop actionControlId: string = '';
  @Prop menuControlId: string = '';
  @Prop reduceMotion: boolean = false;
  @Prop @Watch('clearPress') scrollCancelSeq: number = 0;
  @State private pressed: boolean = false;
  private readonly rowPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.pressed = key.length > 0; });
  });
  isCurrent: () => boolean = (): boolean => true;
  onRead: (control: SharedDownloadReadingControl) => void = (_control: SharedDownloadReadingControl): void => {};
  onActions: () => void = (): void => {};

  aboutToDisappear(): void { this.clearPress(); }
  private clearPress(): void { this.rowPress.cancel(); }

  build() {
    Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center,
      space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(4) } }) {
      Column({ space: 3 }) {
        Text(this.model.title)
          .fontSize(14).lineHeight('20fp').fontWeight(FontWeight.Medium)
          .maxLines(this.systemFontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor(readerAppColor('app.text.heading', this.scheme));
        if (this.model.navigable) {
          Text(this.model.statusLabel)
            .fontSize(12).lineHeight('16fp')
            .maxLines(this.systemFontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontColor(readerAppColor('app.text.secondary', this.scheme));
        }
      }
      .alignItems(HorizontalAlign.Start)
      .width(this.systemFontScale >= 1.6 ? '100%' : undefined)
      .flexGrow(1)
      .constraintSize({ minHeight: 44 })
      .padding({ top: 10, bottom: 10 })
      .id(this.titleControlId)
      .constraintSize({ minHeight: 44 })
      .focusable(this.model.readable)
      .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.scheme, 10, 10,
        this.model.readable && this.model.navigable, this.pressed, false))
      .scale(readerPressScale(this.pressed, this.reduceMotion))
      .opacity(readerPressOpacity(this.pressed, this.reduceMotion))
      .onTouch((event: TouchEvent): void => {
        this.rowPress.observe(event, this.titleControlId, this.isCurrent() && this.model.readable && this.model.navigable);
      })
      .onClick((): void => { if (this.isCurrent()) this.onRead('title'); });
      if (this.model.readable) {
        SharedDownloadActionButton({ label: '阅读', variant: 'read', controlId: this.actionControlId,
          actionEnabled: this.model.navigable, scrollCancelSeq: this.scrollCancelSeq,
          isCurrent: this.isCurrent, onAction: (): void => this.onRead('action') });
      }
      if (this.model.navigable && this.sourceId !== 'local') {
        SharedDownloadActionButton({ label: '操作', variant: 'menu', controlId: this.menuControlId,
          scrollCancelSeq: this.scrollCancelSeq, isCurrent: this.isCurrent, onAction: this.onActions });
      }
    }
    .padding({ left: 14, right: 14, bottom: this.systemFontScale >= 1.6 ? 8 : 0 })
    .width('100%')
    .border({ width: { bottom: 1 }, color: readerAppColor('TOK_ROW_DIVIDER', this.scheme) });
  }
}
