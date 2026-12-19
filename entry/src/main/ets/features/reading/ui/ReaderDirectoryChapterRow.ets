import { readerPressOpacity, readerPressScale, readerAnimatePress, ReaderDelayedRowPress }
  from '../../../ui/foundation/ReaderPressMotion';
import { ReaderActionAccessibility, readerActionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { READER_FONT_NOTO_SANS_SC_UI_MEDIUM, READER_FONT_NOTO_SANS_SC_UI_REGULAR } from '../../../ui/foundation/ReaderFontFamilies';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import { readerDirectoryBookmarkMarkerState, type ReaderDirectoryChapterStartBookmarkRequest } from '../presentation/ReaderBookmarkProjection';
import { readerDirectoryChapterTitle } from '../presentation/ReaderDirectoryProjection';

@Component
struct ReaderDirectoryRowAccessory {
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @Prop scheme: string = 'day';
  @Prop symbol: Resource;
  @Prop label: string = '';
  @Prop rowHeight: number = 44;
  @Prop actionEnabled: boolean = true;
  @Prop isPressed: boolean = false;
  onPress: (event: TouchEvent) => void = (_event: TouchEvent): void => {};
  onAction: () => void = (): void => {};

  build() {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      ReaderSymbolIcon({
        symbol: this.symbol, iconSize: 16,
        iconColor: readerAppColor('TOK_READ_INK', this.scheme),
      });
    }.width(44).height(this.rowHeight).padding(0).accessibilityText(this.label)
      .attributeModifier(new ReaderActionAccessibility(this.label, this.actionEnabled, false, true,
        new ReaderPressFeedback(Color.Transparent, this.scheme, 6, 6, this.actionEnabled, this.isPressed, false), 'nativeButton'))
      .scale(readerPressScale(this.isPressed, this.reduceMotion))
      .opacity(readerPressOpacity(this.isPressed, this.reduceMotion))
      .onTouch((event: TouchEvent): void => this.onPress(event))
      .onClick(this.onAction);
  }
}

@Component
export struct ReaderDirectoryChapterRow {
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @Prop entry: LocalReadingTocEntry;
  @Prop @Watch('clearPress') chapterIdentity: string = '';
  @Prop resolving: boolean = false;
  @Prop rowHeight: number = 44;
  @Prop compactSheet: boolean = false;
  @Prop expandedLayout: boolean = false;
  @Prop currentChapterIndex: number = -1;
  @Prop variant: 'control' | 'standalone' = 'control';
  /** Single tree-depth indent supplied by the navigation surface (vp). */
  @Prop treeIndent: number = 0;
  @Prop chapterDownloadEnabled: boolean = false;
  @Prop bookmarkActionsEnabled: boolean = true;
  @Prop chapterStartBookmarkCreationEnabled: boolean = false;
  @Prop selectionFocusId: string = '';
  canActOnEntry?: (entry: LocalReadingTocEntry) => boolean;
  onSelectChapter: (index: number) => void = (_index: number): void => {};
  onDownloadChapter: (index: number) => void = (_index: number): void => {};
  onDeleteBookmarks: (times: number[]) => void = (_times: number[]): void => {};
  onCreateChapterStartBookmark: (request: ReaderDirectoryChapterStartBookmarkRequest) => void = (_request: ReaderDirectoryChapterStartBookmarkRequest): void => {};
  @State private pressed: string = '';
  private readonly press = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.pressed = key; });
  });

  aboutToDisappear(): void { this.clearPress(); }
  private clearPress(): void {
    this.press.cancel(false);
    this.pressed = '';
  }

  private current(): boolean {
    return this.entry.navigable !== false && (this.canActOnEntry?.(this.entry) ?? true);
  }

  private toggleBookmark(): void {
    if (!this.current() || !this.bookmarkActionsEnabled) return;
    const state = readerDirectoryBookmarkMarkerState(this.entry);
    if (state.kind === 'bookmarked') this.onDeleteBookmarks(state.bookmarkTimes);
    else if (state.kind === 'empty' && this.chapterStartBookmarkCreationEnabled) this.onCreateChapterStartBookmark(state.createRequest);
  }

  private downloadEnabled(): boolean {
    return this.chapterDownloadEnabled && this.current() &&
      (this.entry.downloadState === 'missing' || this.entry.downloadState === 'cached' ||
        this.entry.downloadState === 'failed' || this.entry.downloadState === 'cancelled');
  }

  private downloadLabel(): string {
    switch (this.entry.downloadState) {
      case 'cached': return '正文已缓存，补齐离线资源';
      case 'queued': return '等待下载';
      case 'paused': return '下载已暂停';
      case 'inProgress': return '下载中';
      case 'completed': return '已下载';
      case 'failed': return '下载失败，点按重试';
      case 'cancelled': return '下载已取消，点按重试';
      default: return '下载章节';
    }
  }

  private bookmarkIcon(active: boolean): Resource {
    return readerUiSymbol(active ? 'bookmarkFill' : 'bookmark');
  }

  private downloadIcon(): Resource {
    return readerUiSymbol(this.entry.downloadState === 'completed' ? 'check' : 'download');
  }

  private currentBarHeight(): number {
    return Math.max(20, this.rowHeight - 16);
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      if (this.entry.index === this.currentChapterIndex) {
        Row()
          .width(3)
          .height(this.currentBarHeight())
          .borderRadius(2)
          .backgroundColor(readerAppColor('TOK_READ_PRIMARY', this.scheme))
          .position({ x: 0, y: Math.max(0, (this.rowHeight - this.currentBarHeight()) / 2) })
          .accessibilityLevel('no');
      }
      Row() {
      Button({ type: ButtonType.Normal, stateEffect: false }) {
        Row({ space: 6 }) {
          Text(readerDirectoryChapterTitle(this.entry)).layoutWeight(1)
            .fontFamily(this.entry.index === this.currentChapterIndex ? READER_FONT_NOTO_SANS_SC_UI_MEDIUM : READER_FONT_NOTO_SANS_SC_UI_REGULAR)
            .fontSize(14).lineHeight('20fp')
            .fontColor(readerAppColor(this.entry.index === this.currentChapterIndex ? 'TOK_READ_PRIMARY' :
              this.entry.navigable === false ? 'TOK_READ_MUTED' : 'TOK_READ_INK', this.scheme))
            .fontWeight(this.entry.index === this.currentChapterIndex ? FontWeight.Medium : FontWeight.Regular)
            .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
          if (this.resolving || this.entry.index === this.currentChapterIndex) {
            Text(this.resolving ? '定位中' : '在读')
              .fontSize(11).lineHeight('14fp').fontWeight(FontWeight.Medium)
              .fontColor(readerAppColor('TOK_ON_PRIMARY', this.scheme))
              .backgroundColor(readerAppColor('TOK_READ_PRIMARY', this.scheme))
              .borderRadius(6)
              .padding({ left: 6, right: 6, top: 2, bottom: 2 });
          }
        }.width('100%').height(this.rowHeight);
      }.layoutWeight(1).height(this.rowHeight)
        .id(this.selectionFocusId)
        .padding({ left: 10 + this.treeIndent + (this.entry.index === this.currentChapterIndex ? 6 : 0), right: 8 })
        .responseRegion(readerActionTouchRegion('100%', '100%'))
        .attributeModifier(new ReaderActionAccessibility(
          this.entry.navigable === false ? '卷标题：' + this.entry.title : '打开章节：' + this.entry.title,
          this.current(),
          this.entry.index === this.currentChapterIndex,
          this.entry.navigable !== false,
          new ReaderPressFeedback(Color.Transparent, this.scheme, 0, 0, this.current(), this.pressed === 'chapter', false),
          'nativeButton',
        ))
        .onTouch((event: TouchEvent): void => { this.press.observe(event, 'chapter', this.current()); })
        .onClick((): void => { if (this.current()) this.onSelectChapter(this.entry.index); });
      if (this.chapterDownloadEnabled && this.entry.downloadState !== 'unknown' && this.entry.navigable !== false) {
        ReaderDirectoryRowAccessory({
          scheme: this.scheme,
          symbol: this.downloadIcon(),
          label: this.downloadLabel(),
          rowHeight: this.rowHeight,
          actionEnabled: this.downloadEnabled(),
          isPressed: this.pressed === 'download',
          onPress: (event: TouchEvent): void => { this.press.observe(event, 'download', this.downloadEnabled()); },
          onAction: (): void => { if (this.downloadEnabled()) this.onDownloadChapter(this.entry.index); },
        });
      }
      if (this.bookmarkActionsEnabled && this.entry.bookmarks !== undefined && (this.entry.bookmarks.length > 0 || this.chapterStartBookmarkCreationEnabled)) {
        ReaderDirectoryRowAccessory({
          scheme: this.scheme,
          symbol: this.bookmarkIcon(this.entry.bookmarks.length > 0),
          label: this.entry.bookmarks.length > 0 ? '删除本章已有书签' : '添加本章章首书签',
          rowHeight: this.rowHeight,
          actionEnabled: this.current(),
          isPressed: this.pressed === 'bookmark',
          onPress: (event: TouchEvent): void => { this.press.observe(event, 'bookmark', this.current()); },
          onAction: (): void => this.toggleBookmark(),
        });
      }
      }.width('100%').height(this.rowHeight)
    }.width('100%').height(this.rowHeight)
      .backgroundColor(readerAppColor(this.resolving || this.entry.index === this.currentChapterIndex ?
        'TOK_READ_ACTIVE_SOFT' : 'app.surface.transparent', this.scheme))
      .scale(readerPressScale(this.pressed === 'chapter', this.reduceMotion))
      .opacity(readerPressOpacity(this.pressed === 'chapter', this.reduceMotion))
      .border({
        width: { bottom: TOK_BORDER_W },
        color: readerAppColor('TOK_LINE', this.scheme),
      });
  }
}
