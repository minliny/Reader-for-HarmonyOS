import { bookCoverDisplayUrl, bookCoverKindLabel } from '../../../app/library/BookCoverDisplay';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { NoCoverCover, noCoverGlyph } from '../../../ui/patterns/NoCoverCover';
import type { DownloadBookView } from '../application/DownloadCore';
import type { SharedDownloadJob } from '../application/SharedDownloadCoordinator';

@Component
export struct SharedDownloadBookCover {
  @Prop @Watch('resetFailure') coverUrl: string | undefined = undefined;
  @Prop title: string = '';
  @Prop author: string = '';
  @Prop sourceId: string = '';
  @Prop contentKind: 'text' | 'manga' | 'audio' = 'text';
  @Prop kind: string | undefined = undefined;
  @State private failed: boolean = false;

  private resetFailure(): void {
    this.failed = false;
  }

  private displayUrl(): string | undefined {
    return bookCoverDisplayUrl(this.coverUrl);
  }

  build() {
    if (this.displayUrl() !== undefined && !this.failed) {
      Image(this.displayUrl() ?? '')
        .width(48)
        .height(66)
        .borderRadius(6)
        .objectFit(ImageFit.Cover)
        .accessibilityLevel('no')
        .onError((): void => { this.failed = true; });
    } else {
      NoCoverCover({
        coverWidth: 48,
        coverHeight: 66,
        glyph: noCoverGlyph(this.title),
        author: this.author,
        kindLabel: bookCoverKindLabel(this.sourceId, this.contentKind, this.kind),
        cornerRadius: 6,
      });
    }
  }
}

@Component
export struct SharedDownloadBookRow {
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @Prop book: DownloadBookView;
  @Prop job: SharedDownloadJob | undefined = undefined;
  @Prop selecting: boolean = false;
  @Prop selected: boolean = false;
  isCurrent: () => boolean = (): boolean => true;
  onOpen: () => void = (): void => {};
  onActions: () => void = (): void => {};

  private bookCount(): string {
    if (this.book.error.length > 0) return this.book.error;
    if (!this.book.ready) return '等待读取章节';
    if (this.book.book.sourceId === 'local') return `本地 ${this.book.total()} 章`;
    return `已下载 ${this.book.saved()} / ${this.book.total()} 章`;
  }

  build() {
    Row({ space: 12 }) {
      Stack() {
        SharedDownloadBookCover({
          coverUrl: this.book.book.coverUrl,
          title: this.book.book.title,
          author: this.book.book.author ?? '',
          sourceId: this.book.book.sourceId,
          contentKind: this.book.kind,
          kind: this.book.book.kind,
        });
      }
      .width(48)
      .height(66)
      .borderRadius(6)
      .clip(true);
      Column({ space: 5 }) {
        Text(this.selecting && this.selected ? '✓ ' + this.book.book.title : this.book.book.title)
          .fontSize(16)
          .fontWeight(FontWeight.Medium)
          .maxLines(2)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor(readerAppColor('app.text.heading', this.scheme));
        if ((this.book.book.author ?? '').length > 0) {
          Text(this.book.book.author ?? '')
            .fontSize(13)
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontColor(readerAppColor('app.text.secondary', this.scheme));
        }
        Text(this.bookCount())
          .fontSize(13)
          .fontColor(readerAppColor('app.text.secondary', this.scheme));
        if (this.job?.status === 'downloading') {
          Text(`下载中 ${this.job?.completedChapters ?? 0} / ${this.job?.totalChapters ?? 0}`)
            .fontSize(13)
            .fontColor(readerAppColor('app.status.good', this.scheme));
        } else if (this.job?.status === 'failed') {
          Text(this.job?.error ?? '下载失败')
            .fontSize(13)
            .fontColor(readerAppColor('app.action.destructive', this.scheme));
        }
      }
      .layoutWeight(1)
      .alignItems(HorizontalAlign.Start);
      if (!this.selecting && this.book.book.sourceId !== 'local') {
        Button('操作', { type: ButtonType.Normal })
          .id('reader-download:book-menu:' + this.book.key)
          .constraintSize({ minHeight: 40 })
          .borderRadius(10)
          .fontSize(14)
          .fontColor(readerAppColor('TOK_PRIMARY_TEXT', this.scheme))
          .backgroundColor(readerAppColor('TOK_PRIMARY_SOFT', this.scheme))
          .onClick((): void => { if (this.isCurrent()) this.onActions(); });
      }
    }
    .id('reader-download:book-title:' + this.book.key)
    .focusable(true)
    .width('100%')
    .padding({ left: 12, right: 12, top: 10, bottom: 10 })
    .backgroundColor(readerAppColor('TOK_SURFACE_SOLID', this.scheme))
    .borderRadius(12)
    .onClick((): void => { if (this.isCurrent()) this.onOpen(); });
  }
}
