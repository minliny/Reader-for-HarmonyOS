import { LengthMetrics } from '@kit.ArkUI';
import { SharedDownloadActionButton } from './SharedDownloadSheetContent';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import type { DownloadChapter } from '../application/DownloadCore';
import type { SharedDownloadReadingControl } from '../presentation/SharedDownloadUiContract';

@Component
export struct SharedDownloadChapterRow {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @Prop chapter: DownloadChapter;
  @Prop sourceId: string = '';
  @Prop titleControlId: string = '';
  @Prop actionControlId: string = '';
  @Prop menuControlId: string = '';
  isCurrent: () => boolean = (): boolean => true;
  onRead: (control: SharedDownloadReadingControl) => void = (_control: SharedDownloadReadingControl): void => {};
  onActions: () => void = (): void => {};

  build() {
    Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center,
      space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(4) } }) {
      Column({ space: 3 }) {
        Text(this.chapter.title)
          .fontSize(14).lineHeight('20fp').fontWeight(FontWeight.Medium)
          .maxLines(this.systemFontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor(readerAppColor('app.text.heading', this.scheme));
        if (this.chapter.navigable) {
          Text(this.chapter.label())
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
      .focusable(this.chapter.readable())
      .onClick((): void => { if (this.isCurrent()) this.onRead('title'); });
      if (this.chapter.readable()) {
        SharedDownloadActionButton({ label: '阅读', controlId: this.actionControlId,
          isCurrent: this.isCurrent, onAction: (): void => this.onRead('action') });
      }
      if (this.chapter.navigable && this.sourceId !== 'local') {
        SharedDownloadActionButton({ label: '操作', controlId: this.menuControlId, neutral: true,
          isCurrent: this.isCurrent, onAction: this.onActions });
      }
    }
    .padding({ left: 14, right: 14, bottom: this.systemFontScale >= 1.6 ? 8 : 0 })
    .width('100%')
    .border({ width: { bottom: 1 }, color: readerAppColor('TOK_ROW_DIVIDER', this.scheme) });
  }
}
