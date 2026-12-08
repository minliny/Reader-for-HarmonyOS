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
      Column({ space: 3 }) {
        Text(this.chapter.title)
          .fontSize(14).lineHeight('20fp').fontWeight(FontWeight.Medium)
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor(readerAppColor('app.text.heading', this.scheme));
        if (this.chapter.navigable) {
          Text(this.chapter.label())
            .fontSize(12).lineHeight('16fp')
            .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontColor(readerAppColor('app.text.secondary', this.scheme));
        }
      }
      .alignItems(HorizontalAlign.Start)
      .layoutWeight(1)
      .padding({ top: 10, bottom: 10 })
      .id(this.titleControlId)
      .focusable(this.chapter.readable())
      .onClick((): void => { if (this.isCurrent()) this.onRead('title'); });
      if (this.chapter.readable()) {
        Button('阅读', { type: ButtonType.Normal })
          .id(this.actionControlId)
          .height(32).padding({ left: 12, right: 12 })
          .borderRadius(999)
          .responseRegion({ x: 0, y: -6, width: '100%', height: 44 })
          .fontSize(12).fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor('TOK_PRIMARY_TEXT', this.scheme))
          .backgroundColor(readerAppColor('TOK_PRIMARY_SOFT', this.scheme))
          .onClick((): void => { if (this.isCurrent()) this.onRead('action'); });
      }
      if (this.chapter.navigable && this.sourceId !== 'local') {
        Button('操作', { type: ButtonType.Normal })
          .id(this.menuControlId)
          .height(32).padding({ left: 12, right: 12 })
          .borderRadius(999)
          .responseRegion({ x: 0, y: -6, width: '100%', height: 44 })
          .fontSize(12).fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor('TOK_PRIMARY_TEXT', this.scheme))
          .backgroundColor(readerAppColor('TOK_SURFACE_FIELD', this.scheme))
          .onClick((): void => { if (this.isCurrent()) this.onActions(); });
      }
    }
    .padding({ left: 14, right: 14 })
    .width('100%')
    .border({ width: { bottom: 1 }, color: readerAppColor('TOK_ROW_DIVIDER', this.scheme) });
  }
}
