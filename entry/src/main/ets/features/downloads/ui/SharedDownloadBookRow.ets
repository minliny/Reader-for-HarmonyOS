import { bookCoverDisplayUrl, bookCoverKindLabel } from '../../../app/library/BookCoverDisplay';
import { readerMotionAnimateParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { ReaderDelayedRowPress, readerAnimatePress, readerPressOpacity, readerPressScale } from '../../../ui/foundation/ReaderPressMotion';
import { SharedDownloadActionButton } from './SharedDownloadSheetContent';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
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
        .borderRadius(5)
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
        cornerRadius: 5,
      });
    }
  }
}

export function canSelectDownloadBook(book: DownloadBookView): boolean {
  return book.book.sourceId !== 'local' && book.kind !== 'audio' && book.book.contentKind !== 'audio';
}

@Component
export struct SharedDownloadBookRow {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @Prop book: DownloadBookView;
  @Prop job: SharedDownloadJob | undefined = undefined;
  @Prop selecting: boolean = false;
  @Prop selected: boolean = false;
  @Prop reduceMotion: boolean = false;
  @Prop @Watch('clearPress') scrollCancelSeq: number = 0;
  @State private pressed: boolean = false;
  private readonly rowPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.pressed = key.length > 0; });
  });
  isCurrent: () => boolean = (): boolean => true;
  onOpen: () => void = (): void => {};
  onActions: () => void = (): void => {};

  aboutToDisappear(): void { this.clearPress(); }
  private clearPress(): void { this.rowPress.cancel(); }

  private canOpen(): boolean { return !this.selecting || canSelectDownloadBook(this.book); }

  private bookCount(): string {
    if (this.book.error.length > 0) return this.book.error;
    if (!this.book.ready) return '等待读取章节';
    if (this.book.book.sourceId === 'local') return `本地 ${this.book.total()} 章`;
    return `已下载 ${this.book.saved()} / ${this.book.total()} 章`;
  }

  private actionLabel(): string {
    if (this.job?.status === 'failed') return '重试';
    if (this.job?.status === 'downloading') return '暂停';
    if (this.job?.status === 'paused') return '继续';
    if (this.book.ready && this.book.total() > 0 && this.book.saved() >= this.book.total()) return '管理';
    return '操作';
  }

  private progressValue(): number {
    const total = Math.max(1, this.book.total());
    return Math.min(total, Math.max(0, this.book.saved()));
  }

  build() {
    Row({ space: 12 }) {
      if (this.selecting) {
        Stack({ alignContent: Alignment.Center }) {
          if (this.selected) {
            ReaderSymbolIcon({
              symbol: readerUiSymbol('check'), iconSize: 12,
              iconColor: readerAppColor('TOK_ON_PRIMARY', this.scheme),
            });
          }
        }
          .width(20).height(20).borderRadius(10).flexShrink(0)
          .backgroundColor(readerAppColor(this.selected ? 'TOK_PRIMARY_DARK' : 'app.surface.transparent', this.scheme))
          .border({ width: this.selected ? 0 : 1.5, color: readerAppColor('TOK_LINE_STRONG', this.scheme) })
          .accessibilityLevel('no')
          .opacity(this.canOpen() ? 1 : 0.55)
          .transition(TransitionEffect.OPACITY.animation(readerMotionAnimateParam('app.navigation.tab', this.reduceMotion)));
      }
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
      .borderRadius(5)
      .clip(true);
      Column({ space: 5 }) {
        Text(this.book.book.title)
          .fontSize(15).lineHeight('20fp')
          .fontWeight(FontWeight.Medium)
          .maxLines(2)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor(readerAppColor('app.text.heading', this.scheme));
        if ((this.book.book.author ?? '').length > 0) {
          Text(this.book.book.author ?? '')
            .fontSize(12.5).lineHeight('17fp')
            .maxLines(this.systemFontScale >= 1.6 ? 2 : 1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontColor(readerAppColor('app.text.secondary', this.scheme));
        }
        Text(this.bookCount())
          .fontSize(12).lineHeight('16fp').fontFeature('"tnum" 1')
          .fontColor(readerAppColor('app.text.secondary', this.scheme));
        if (this.book.book.sourceId !== 'local' && this.book.ready && this.book.total() > 0) {
          Progress({ value: this.progressValue(), total: Math.max(1, this.book.total()), type: ProgressType.Linear })
            .width('100%').height(3.5)
            .style({ strokeWidth: 3.5 })
            .color(readerAppColor(this.job?.status === 'failed' ? 'app.action.destructive' : 'TOK_PRIMARY_DARK', this.scheme))
            .backgroundColor(readerAppColor('TOK_SURFACE_FIELD', this.scheme));
        }
        if (this.job?.status === 'downloading') {
          Text(`下载中 · 已处理 ${this.job?.processedChapters ?? 0} / ${this.job?.totalChapters ?? 0} 章`)
            .fontSize(12).lineHeight('16fp').fontFeature('"tnum" 1')
            .fontColor(readerAppColor('app.status.good', this.scheme));
        } else if (this.job?.status === 'failed') {
          Text(this.job?.error ?? '下载失败')
            .fontSize(12).lineHeight('16fp')
            .maxLines(this.systemFontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontColor(readerAppColor('app.action.destructive', this.scheme));
        }
      }
      .layoutWeight(1)
      .alignItems(HorizontalAlign.Start);
      if (!this.selecting && this.book.book.sourceId !== 'local') {
        SharedDownloadActionButton({ label: this.actionLabel(), variant: 'book',
          controlId: 'reader-download:book-menu:' + this.book.key,
          selected: this.job?.status === 'downloading', destructive: this.job?.status === 'failed',
          scrollCancelSeq: this.scrollCancelSeq, isCurrent: this.isCurrent, onAction: this.onActions });
      }
    }
    .id('reader-download:book-title:' + this.book.key)
    .focusable(this.canOpen()).enabled(this.canOpen())
    .accessibilityGroup(this.selecting)
    .accessibilityRole(this.selecting ? AccessibilityRoleType.CHECKBOX : AccessibilityRoleType.BUTTON)
    .accessibilityText(this.book.book.title)
    .accessibilityDescription(this.bookCount())
    .accessibilityChecked(this.selecting ? this.selected : undefined)
    .width('100%')
    .padding({ left: 12, right: 12, top: 10, bottom: 10 })
    .attributeModifier(new ReaderPressFeedback(readerAppColor(this.selecting && this.selected ? 'TOK_PRIMARY_SOFT' :
      'TOK_CARD_BG', this.scheme), this.scheme, 14, 14, this.canOpen(), this.pressed, false))
    .scale(readerPressScale(this.pressed, this.reduceMotion))
    .opacity(readerPressOpacity(this.pressed, this.reduceMotion))
    .border({ width: TOK_BORDER_W, color: readerAppColor(this.selecting && this.selected ? 'TOK_PRIMARY_BORDER' : 'TOK_LINE', this.scheme) })
    .onTouch((event: TouchEvent): void => { this.rowPress.observe(event, this.book.key, this.canOpen() && this.isCurrent()); })
    .onClick((): void => { if (this.canOpen() && this.isCurrent()) this.onOpen(); });
  }
}
