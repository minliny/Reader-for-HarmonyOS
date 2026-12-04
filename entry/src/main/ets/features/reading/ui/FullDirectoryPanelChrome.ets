import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderActionAccessibility, readerActionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { TOK_SPACE_XS } from '../../../ui/foundation/ReaderTokens';
import {
  TYPE_READER_DIRECTORY_COLLAPSE,
  TYPE_READER_DIRECTORY_HEADING,
  TYPE_READER_DIRECTORY_TAB,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import { ReaderBookmarkList } from './ReaderBookmarkList';
import { ReaderBookmarkEmptyState } from './ReaderBookmarkEmptyState';
import { ReaderBookmarkLoadingState } from './ReaderBookmarkLoadingState';
import { ReaderBookmarkErrorState } from './ReaderBookmarkErrorState';
import type { ReaderStandaloneBookmarkSize } from './ReaderBookmarkRow';
import type { ReaderBookmarkRowModel } from '../presentation/ReaderBookmarkProjection';
import { readerBookmarkEmptyCopy } from '../presentation/ReaderBookmarkProjection';
import type { RemoteReadingPositionScope } from '../../../common/reading/RemoteReadingPositionMigration';

@Component
export struct FullDirectoryPanelHeader {
  @Prop activeTab: string = 'directory';
  @Prop appThemeScheme: string = 'day';
  @Prop panelHeaderHeightValue: number = 30;
  @Prop collapseHeightValue: number = 26;
  @Prop innerWidthValue: number = 338;
  @Prop expandedLayout: boolean = false;
  @Prop inputEnabled: boolean = true;
  onExit: () => void = (): void => {};

  @Builder
  private collapseLabel() {
    Text('收起')
      .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
      .fontFamily(TYPE_READER_DIRECTORY_COLLAPSE.fontFamily)
      .fontWeight(TYPE_READER_DIRECTORY_COLLAPSE.fontWeight)
      .fontSize(TYPE_READER_DIRECTORY_COLLAPSE.fontSizeFp)
      .lineHeight(readerLineHeightFp(TYPE_READER_DIRECTORY_COLLAPSE.lineHeightFp, TYPE_READER_DIRECTORY_COLLAPSE.fontSizeFp))
      .fontColor(readerAppColor('TOK_READ_PRIMARY', this.appThemeScheme))
      .textAlign(TextAlign.Center)
      .accessibilityLevel('no').hitTestBehavior(HitTestMode.None);
  }

  build() {
    Row() {
      Row({ space: TOK_SPACE_XS }) {
        if (this.activeTab === 'bookmarks') {
          Image((this.appThemeScheme === 'night' ? $r('app.media.reader_directory_marker_bookmark_theme_night') : $r('app.media.reader_directory_marker_bookmark')))
            .width(16)
            .height(16);
        } else {
          Image((this.appThemeScheme === 'night' ? $r('app.media.reader_directory_directory_theme_night') : $r('app.media.reader_directory_directory')))
            .width(16)
            .height(16);
        }
        Text(this.activeTab === 'bookmarks' ? '书签' : '目录')
          .fontFamily(TYPE_READER_DIRECTORY_HEADING.fontFamily)
          .fontWeight(TYPE_READER_DIRECTORY_HEADING.fontWeight)
          .fontSize(TYPE_READER_DIRECTORY_HEADING.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_READER_DIRECTORY_HEADING.lineHeightFp, TYPE_READER_DIRECTORY_HEADING.fontSizeFp)).halfLeading(true)
          .fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme));
      }
      .layoutWeight(1)
      .height(this.panelHeaderHeightValue)
      .alignItems(VerticalAlign.Center);

      if (this.expandedLayout) {
        Stack({ alignContent: Alignment.Center }) {
          this.collapseLabel();
        }
        .constraintSize({ minWidth: 44 }).height(this.collapseHeightValue).flexShrink(0)
        .padding({ left: 10, right: 10, top: 0, bottom: 0 })
        .responseRegion(readerActionTouchRegion('100%', this.collapseHeightValue))
        .attributeModifier(new ReaderActionAccessibility('收起目录', true, false, true,
          new ReaderPressFeedback(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appThemeScheme),
            this.appThemeScheme, 8, 8, this.inputEnabled)))
        .onClick((): void => { this.onExit(); });
      } else {
        Button({ type: ButtonType.Normal, stateEffect: false }) {
          this.collapseLabel();
        }
        .constraintSize({ minWidth: 44 }).height(this.collapseHeightValue).flexShrink(0)
        .padding({ left: 10, right: 10, top: 0, bottom: 0 })
        .responseRegion(readerActionTouchRegion('100%', this.collapseHeightValue))
        .attributeModifier(new ReaderActionAccessibility('收起目录', true, false, true,
          new ReaderPressFeedback(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appThemeScheme),
            this.appThemeScheme, 8, 8, this.inputEnabled), 'nativeButton'))
        .onClick((): void => { this.onExit(); });
      }
    }
    .width(this.innerWidthValue)
    .height(this.panelHeaderHeightValue)
    .alignItems(VerticalAlign.Center);
  }
}

@Component
export struct FullDirectoryTabButton {
  @Prop tab: string = 'directory';
  @Prop activeTab: string = 'directory';
  @Prop appThemeScheme: string = 'day';
  @Prop tabHeightValue: number = 44;
  @Prop activeTabLineWidthValue: number = 83;
  @Prop inputEnabled: boolean = true;
  onSelect: () => void = (): void => {};

  build() {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Stack({ alignContent: Alignment.Bottom }) {
        if (this.tab === 'bookmarks') {
          Row({ space: 5 }) {
            if (this.activeTab === 'bookmarks') {
              Image(this.appThemeScheme === 'night' ? $r('app.media.reader_page_bookmark_filled_theme_night') :
                $r('app.media.reader_page_bookmark_filled'))
                .width(14)
                .height(14);
            } else {
              Image((this.appThemeScheme === 'night' ? $r('app.media.reader_directory_marker_bookmark_theme_night') : $r('app.media.reader_directory_marker_bookmark')))
                .width(14)
                .height(14);
            }
            Text('书签')
              .fontFamily(TYPE_READER_DIRECTORY_TAB.fontFamily)
              .fontWeight(TYPE_READER_DIRECTORY_TAB.fontWeight)
              .fontSize(TYPE_READER_DIRECTORY_TAB.fontSizeFp)
              .lineHeight(readerLineHeightFp(TYPE_READER_DIRECTORY_TAB.lineHeightFp, TYPE_READER_DIRECTORY_TAB.fontSizeFp)).halfLeading(true)
              .fontColor(this.activeTab === 'bookmarks' ? readerAppColor('TOK_READ_PRIMARY', this.appThemeScheme) : readerAppColor('TOK_READ_MUTED', this.appThemeScheme));
          }
          .width('100%')
          .height(this.tabHeightValue)
          .justifyContent(FlexAlign.Center)
          .alignItems(VerticalAlign.Center);
        } else {
          Row() {
            Text('目录')
              .fontFamily(TYPE_READER_DIRECTORY_TAB.fontFamily)
              .fontWeight(TYPE_READER_DIRECTORY_TAB.fontWeight)
              .fontSize(TYPE_READER_DIRECTORY_TAB.fontSizeFp)
              .lineHeight(readerLineHeightFp(TYPE_READER_DIRECTORY_TAB.lineHeightFp, TYPE_READER_DIRECTORY_TAB.fontSizeFp)).halfLeading(true)
              .fontColor(this.activeTab === 'directory' ? readerAppColor('TOK_READ_PRIMARY', this.appThemeScheme) : readerAppColor('TOK_READ_MUTED', this.appThemeScheme))
              .textAlign(TextAlign.Center);
          }
          .width('100%')
          .height(this.tabHeightValue)
          .justifyContent(FlexAlign.Center)
          .alignItems(VerticalAlign.Center);
        }
        if (this.activeTab === this.tab) {
          Text('')
            .width(this.activeTabLineWidthValue)
            .height(2)
            .backgroundColor(readerAppColor('TOK_READ_PRIMARY', this.appThemeScheme))
            .borderRadius(Math.min(this.activeTabLineWidthValue, 2) / 2);
        }
      }
      .width('100%').height(this.tabHeightValue)
      .accessibilityLevel('no-hide-descendants').hitTestBehavior(HitTestMode.None);
    }.width('100%').height(this.tabHeightValue).padding(0)
      .attributeModifier(new ReaderActionAccessibility(this.tab === 'bookmarks' ? '书签' : '目录', true, this.activeTab === this.tab, true,
        new ReaderPressFeedback(Color.Transparent, this.appThemeScheme, 0, 0, this.inputEnabled), 'nativeButton'))
      .responseRegion(readerActionTouchRegion('100%', this.tabHeightValue))
      .onClick((): void => { this.onSelect(); });
  }
}

@Component
export struct FullDirectoryPanelTabs {
  @Prop activeTab: string = 'directory';
  @Prop appThemeScheme: string = 'day';
  @Prop tabStripHeightValue: number = 50;
  @Prop tabHeightValue: number = 44;
  @Prop activeTabLineWidthValue: number = 83;
  @Prop inputEnabled: boolean = true;
  onChooseTab: (tab: string) => void = (_tab: string): void => {};

  build() {
    Column({ space: 0 }) {
      Row() {
        Column() {
          FullDirectoryTabButton({
            tab: 'directory',
            activeTab: this.activeTab,
            appThemeScheme: this.appThemeScheme,
            tabHeightValue: this.tabHeightValue,
            activeTabLineWidthValue: this.activeTabLineWidthValue,
            inputEnabled: this.inputEnabled,
            onSelect: (): void => { this.onChooseTab('directory'); },
          });
        }.layoutWeight(1);
        Column() {
          FullDirectoryTabButton({
            tab: 'bookmarks',
            activeTab: this.activeTab,
            appThemeScheme: this.appThemeScheme,
            tabHeightValue: this.tabHeightValue,
            activeTabLineWidthValue: this.activeTabLineWidthValue,
            inputEnabled: this.inputEnabled,
            onSelect: (): void => { this.onChooseTab('bookmarks'); },
          });
        }.layoutWeight(1);
      }
      .width('100%')
      .height(this.tabStripHeightValue - 1)
      .padding({ left: TOK_SPACE_XS, right: TOK_SPACE_XS, top: 5 });
      Text('')
        .width('100%')
        .height(1)
        .backgroundColor(readerAppColor('TOK_LINE', this.appThemeScheme));
    }
    .width('100%')
    .height(this.tabStripHeightValue);
  }
}

@Component
export struct FullDirectoryBookmarkBody {
  @Prop standaloneShort: boolean = false;
  @Prop bookmarkLoadFailed: boolean = false;
  @Prop bookmarkTabLoading: boolean = false;
  @Prop bookmarkLoadMessage: string = '';
  @Prop searchQuery: string = '';
  @Prop projectedBookmarks: ReaderBookmarkRowModel[] = [];
  @Prop shortActionKey: number = 0;
  @Prop listOpenRevision: number = 0;
  @Prop rowWidth: number = 300;
  @Prop standaloneSize: ReaderStandaloneBookmarkSize | undefined = undefined;
  @Prop prefixHeight: number = 0;
  @Prop listPaddingX: number = 16;
  @Prop listPaddingY: number = 4;
  @Prop initialListPositionReady: boolean = false;
  @Prop chapterActionsEnabled: boolean = true;
  @Prop bodyViewportHeight: number = 400;
  listScroller: Scroller = new Scroller();
  @Builder
  private defaultBuilder() {}
  @BuilderParam prefixBuilder: () => void = this.defaultBuilder;
  onShortAction: (generation: number) => void = (_g: number): void => {};
  onRetryBookmarkLoad: () => void = (): void => {};
  onEmptyAction: (generation: number, filtered: boolean) => void = (_g: number, _f: boolean): void => {};
  onViewportChanged: (height: number) => void = (_h: number): void => {};
  onFirstLayout: () => void = (): void => {};
  onUserScrollIntent: () => void = (): void => {};
  onSelectBookmark: (bookmarkId: string, chapterIndex: number, chapterOffset: number, positionScope?: RemoteReadingPositionScope) => void =
    (_b: string, _ci: number, _co: number, _p?: RemoteReadingPositionScope): void => {};

  build() {
    Column() {
      if (this.standaloneShort && (this.bookmarkLoadFailed || this.bookmarkTabLoading || this.projectedBookmarks.length === 0)) {
        List({ space: 0, scroller: this.listScroller }) {
          ListItem() {
            ReaderPageState({
              loading: this.bookmarkTabLoading && !this.bookmarkLoadFailed,
              variant: !this.bookmarkLoadFailed && !this.bookmarkTabLoading && this.searchQuery.length > 0 ? 'inline' : 'default',
              padded: this.bookmarkLoadFailed || this.bookmarkTabLoading || this.searchQuery.length === 0,
              title: this.bookmarkLoadFailed ? '书签载入失败' : this.bookmarkTabLoading ? '' : readerBookmarkEmptyCopy(this.searchQuery.length > 0).title,
              message: this.bookmarkLoadFailed ? this.bookmarkLoadMessage : this.bookmarkTabLoading ? '书签载入中…' :
                readerBookmarkEmptyCopy(this.searchQuery.length > 0).message,
              actionLabel: this.bookmarkLoadFailed ? '重试' : this.bookmarkTabLoading ? '' : readerBookmarkEmptyCopy(this.searchQuery.length > 0).action,
              actionGeneration: this.shortActionKey,
              onAction: (generation: number): void => this.onShortAction(generation),
            });
          }.width('100%').constraintSize({ minHeight: 44 });
        }.width('100%').height('100%').scrollBar(BarState.Off);
      } else if (this.bookmarkLoadFailed) {
        ReaderBookmarkErrorState({
          message: this.bookmarkLoadMessage.length > 0 ? this.bookmarkLoadMessage : '书签载入失败，请稍后重试',
          onRetry: (): void => { this.onRetryBookmarkLoad(); },
        });
      } else if (this.bookmarkTabLoading) {
        ReaderBookmarkLoadingState();
      } else if (this.projectedBookmarks.length === 0) {
        ReaderBookmarkEmptyState({
          filtered: this.searchQuery.length > 0,
          actionGeneration: this.listOpenRevision,
          onAction: (generation: number, filtered: boolean): void => this.onEmptyAction(generation, filtered),
        });
      } else {
        ReaderBookmarkList({
          rows: this.projectedBookmarks,
          rowWidth: this.rowWidth,
          standaloneSize: this.standaloneSize,
          prefixHeight: this.prefixHeight,
          prefixBuilder: (): void => { this.prefixBuilder(); },
          listPaddingX: this.listPaddingX,
          listPaddingY: this.listPaddingY,
          scroller: this.listScroller,
          onViewportChanged: (_width: number, height: number): void => this.onViewportChanged(height),
          onFirstLayout: (): void => this.onFirstLayout(),
          onUserScrollIntent: (): void => this.onUserScrollIntent(),
          onSelectBookmark: (bookmarkId: string, chapterIndex: number, chapterOffset: number, positionScope?: RemoteReadingPositionScope): void => {
            this.onSelectBookmark(bookmarkId, chapterIndex, chapterOffset, positionScope);
          },
        })
          .opacity(this.projectedBookmarks.length > 0 ? 1 : 0)
          .accessibilityLevel(this.standaloneShort || this.initialListPositionReady ? 'auto' : 'no-hide-descendants')
          .hitTestBehavior((this.standaloneShort ? this.chapterActionsEnabled : this.initialListPositionReady) ? HitTestMode.Default : HitTestMode.None);
      }
    }
    .width('100%')
    .height(this.bodyViewportHeight)
    .clip(false);
  }
}
