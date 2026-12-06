import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import type { DownloadChapter } from '../application/DownloadCore';
import type { SharedDownloadReadingControl } from '../presentation/SharedDownloadUiContract';

@Component
export struct SharedDownloadChapterRow {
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
    Row({ space: 8 }) {
      Column({ space: 4 }) {
        Text(this.chapter.title)
          .fontSize(16)
          .fontColor(readerAppColor('app.text.heading', this.scheme));
        if (this.chapter.navigable) {
          Text(this.chapter.label())
            .fontSize(13)
            .fontColor(readerAppColor('app.text.secondary', this.scheme));
        }
      }
      .alignItems(HorizontalAlign.Start)
      .layoutWeight(1)
      .padding({ top: 9, bottom: 9 })
      .id(this.titleControlId)
      .focusable(this.chapter.readable())
      .onClick((): void => { if (this.isCurrent()) this.onRead('title'); });
      if (this.chapter.readable()) {
        Button('阅读', { type: ButtonType.Normal })
          .id(this.actionControlId)
          .constraintSize({ minHeight: 40 })
          .borderRadius(10)
          .fontSize(14)
          .fontColor(readerAppColor('TOK_PRIMARY_TEXT', this.scheme))
          .backgroundColor(readerAppColor('TOK_PRIMARY_SOFT', this.scheme))
          .onClick((): void => { if (this.isCurrent()) this.onRead('action'); });
      }
      if (this.chapter.navigable && this.sourceId !== 'local') {
        Button('操作', { type: ButtonType.Normal })
          .id(this.menuControlId)
          .constraintSize({ minHeight: 40 })
          .borderRadius(10)
          .fontSize(14)
          .fontColor(readerAppColor('TOK_PRIMARY_TEXT', this.scheme))
          .backgroundColor(readerAppColor('TOK_PRIMARY_SOFT', this.scheme))
          .onClick((): void => { if (this.isCurrent()) this.onActions(); });
      }
    }
    .padding({ left: 12, right: 12 })
    .width('100%')
    .border({ width: { bottom: 1 }, color: readerAppColor('TOK_ROW_DIVIDER', this.scheme) });
  }
}
