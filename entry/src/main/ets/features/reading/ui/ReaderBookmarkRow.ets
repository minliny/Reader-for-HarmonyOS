import { ReaderActionAccessibility, readerActionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { ReaderDelayedRowPress } from '../../../ui/foundation/ReaderPressMotion';
import type { RemoteReadingPositionScope } from '../../../common/reading/RemoteReadingPositionMigration';
import type { ReaderBookmarkRowModel } from '../presentation/ReaderBookmarkProjection';

@Component
export struct ReaderBookmarkRow {
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @Prop @Watch('cancelPress') row: ReaderBookmarkRowModel = {
    bookmarkId: '', identityStatus: 'confirmed', chapterIndex: 0, chapterOffset: 0,
    chapterTitle: '', excerpt: '', positionLabel: '', timeLabel: '',
  };
  @Prop actionEnabled: boolean = true;
  onSelectBookmark: (id: string, chapter: number, offset: number, scope?: RemoteReadingPositionScope) => void = (): void => {};
  @State private pressed: boolean = false;
  private readonly press = new ReaderDelayedRowPress((key: string): void => { this.pressed = key.length > 0; });

  aboutToDisappear(): void { this.cancelPress(); }
  private cancelPress(): void { this.press.cancel(); }
  private selectable(): boolean {
    return this.actionEnabled;
  }

  build() {
    Column({ space: 4 }) {
      Row({ space: 6 }) {
        Text(this.row.chapterTitle).layoutWeight(1).fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor('TOK_READ_INK', this.scheme)).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
        if (this.row.identityStatus === 'pendingConfirmation' || this.row.positionStatus === 'unverified') {
          Text('待确认').fontColor(readerAppColor('TOK_READ_MUTED', this.scheme)).fontSize(11);
        }
        Text(this.row.positionLabel).fontColor(readerAppColor('TOK_READ_MUTED', this.scheme)).fontSize(11);
        Text(this.row.timeLabel).fontColor(readerAppColor('TOK_READ_MUTED', this.scheme)).fontSize(11);
      }.width('100%');
      if (this.row.excerpt.length > 0) {
        Text(this.row.excerpt).fontColor(readerAppColor('TOK_READ_MUTED', this.scheme))
          .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis });
      }
    }.width('100%').alignItems(HorizontalAlign.Start).constraintSize({ minHeight: 44 })
      .padding({ left: 8, right: 8, top: 6, bottom: 6 })
      .backgroundColor(this.pressed ? readerAppColor('TOK_READ_ACTIVE_SOFT', this.scheme) : Color.Transparent)
      .responseRegion(readerActionTouchRegion('100%', '100%'))
      .attributeModifier(new ReaderActionAccessibility(this.row.chapterTitle, this.selectable(), false))
      .onTouch((event: TouchEvent): void => { this.press.observe(event, this.row.bookmarkId, this.selectable()); })
      .onClick((): void => {
        if (this.selectable()) this.onSelectBookmark(this.row.bookmarkId, this.row.chapterIndex, this.row.chapterOffset, this.row.positionScope);
      });
  }
}
