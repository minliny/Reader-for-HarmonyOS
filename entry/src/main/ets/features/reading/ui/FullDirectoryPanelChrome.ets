import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderActionAccessibility, readerActionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { TOK_SPACE_CONTROL_INLINE, TOK_SPACE_SM, TOK_SPACE_XS } from '../../../ui/foundation/ReaderTokens';
import {
  TYPE_READER_DIRECTORY_COLLAPSE,
  TYPE_READER_DIRECTORY_CURRENT_CAPTION,
  TYPE_READER_DIRECTORY_CURRENT_TITLE,
  TYPE_READER_DIRECTORY_HEADING,
  TYPE_READER_DIRECTORY_POSITION_INTER,
  TYPE_READER_DIRECTORY_TAB,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import { ReaderDirectoryQuickActions } from './ReaderDirectoryQuickActions';
import { ReaderDirectoryToolbar } from './ReaderDirectoryToolbar';
import { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import { ReaderBookmarkList } from './ReaderBookmarkList';
import { ReaderBookmarkEmptyState } from './ReaderBookmarkEmptyState';
import { ReaderBookmarkLoadingState } from './ReaderBookmarkLoadingState';
import { ReaderBookmarkErrorState } from './ReaderBookmarkErrorState';
import type { ReaderStandaloneBookmarkSize } from './ReaderBookmarkRow';
import type { ReaderBookmarkRowModel } from '../presentation/ReaderBookmarkProjection';
import { readerBookmarkEmptyCopy } from '../presentation/ReaderBookmarkProjection';
import type { RemoteReadingPositionScope } from '../application/RemoteReadingPositionMigration';
import type { LocalReadingTocEntry } from '../application/LocalReadingFlowTypes';
import type { ReaderDirectoryChapterStartBookmarkRequest } from '../presentation/ReaderDirectoryMarkerState';
import { sameReaderDirectoryData } from '../presentation/ReaderDirectoryDataSnapshot';
import { ReaderDirectoryChapterRow } from './ReaderDirectoryChapterRow';
import { ReaderDirectoryList } from './ReaderDirectoryList';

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
export struct FullDirectoryCatalogEmptyState {
  @Prop loading: boolean = false;
  @Prop message: string = '';
  @Prop actionLabel: string = '';
  @Prop appThemeScheme: string = 'day';
  onAction: () => void = (): void => {};

  build() {
    ReaderPageState({
      loading: this.loading,
      message: this.message,
      actionLabel: this.actionLabel,
      mutedColor: readerAppColor('TOK_READ_MUTED', this.appThemeScheme),
      onAction: (): void => { this.onAction(); },
    });
  }
}

@Component
export struct FullDirectoryCatalogFooter {
  @Prop title: string = '';
  @Prop positionLabel: string = '';
  @Prop appThemeScheme: string = 'day';
  @Prop fontScaleValue: number = 1;
  @Prop standaloneShort: boolean = false;
  @Prop locateEnabled: boolean = false;
  @Prop edgeEnabled: boolean = false;
  @Prop innerWidthValue: number = 338;
  @Prop footerHeightValue: number = 48;
  onLocateCurrent: () => void = (): void => {};
  onTop: () => void = (): void => {};
  onBottom: () => void = (): void => {};

  build() {
    Stack({ alignContent: Alignment.Top }) {
      if (!this.standaloneShort) {
        Stack({ alignContent: Alignment.TopStart }) {
          Column()
            .width(this.innerWidthValue)
            .height(this.footerHeightValue + 44)
            .position({ x: 0, y: -24 })
            .linearGradient({
              direction: GradientDirection.Top,
              colors: [
                [readerAppColor('app.detail.footerFadeSolid', this.appThemeScheme), 0],
                [readerAppColor('app.detail.footerFadeSoft', this.appThemeScheme), .68],
                [readerAppColor('app.detail.footerFadeTransparent', this.appThemeScheme), 1],
              ],
            })
            .hitTestBehavior(HitTestMode.None)
            .accessibilityLevel('no');
        }.width('100%').height(0).clip(false).hitTestBehavior(HitTestMode.None);
      }

      ReaderDirectoryQuickActions({
        title: this.title,
        positionLabel: this.positionLabel,
        scheme: this.appThemeScheme,
        fontScale: this.fontScaleValue,
        locateEnabled: this.locateEnabled,
        edgeEnabled: this.edgeEnabled,
        onLocateCurrent: (): void => this.onLocateCurrent(),
        onTop: (): void => this.onTop(),
        onBottom: (): void => this.onBottom(),
      }).width(Math.min(540, this.innerWidthValue));
    }.width('100%').height(this.footerHeightValue).clip(false);
  }
}

@Component
export struct FullDirectoryStatusFooter {
  @Prop title: string = '';
  @Prop positionLabel: string = '';
  @Prop appThemeScheme: string = 'day';
  @Prop footerHeightValue: number = 48;

  build() {
    Column({ space: 0 }) {
      Text('')
        .width('100%')
        .height(1)
        .backgroundColor(readerAppColor('TOK_LINE', this.appThemeScheme));
      Row({ space: TOK_SPACE_CONTROL_INLINE }) {
        Text('当前章节')
          .flexShrink(0)
          .fontFamily(TYPE_READER_DIRECTORY_CURRENT_CAPTION.fontFamily)
          .fontWeight(TYPE_READER_DIRECTORY_CURRENT_CAPTION.fontWeight)
          .fontSize(TYPE_READER_DIRECTORY_CURRENT_CAPTION.fontSizeFp)
          .fontColor(readerAppColor('TOK_READ_MUTED', this.appThemeScheme))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
        Text(this.title)
          .layoutWeight(1)
          .constraintSize({ minWidth: 0 })
          .fontFamily(TYPE_READER_DIRECTORY_CURRENT_TITLE.fontFamily)
          .fontWeight(TYPE_READER_DIRECTORY_CURRENT_TITLE.fontWeight)
          .fontSize(TYPE_READER_DIRECTORY_CURRENT_TITLE.fontSizeFp)
          .fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme))
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis });
        Text(this.positionLabel)
          .flexShrink(0)
          .fontFamily(TYPE_READER_DIRECTORY_POSITION_INTER.fontFamily)
          .fontWeight(TYPE_READER_DIRECTORY_POSITION_INTER.fontWeight)
          .fontSize(TYPE_READER_DIRECTORY_POSITION_INTER.fontSizeFp)
          .fontColor(readerAppColor('TOK_READ_MUTED', this.appThemeScheme))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          .textAlign(TextAlign.End);
      }
      .width('100%')
      .height(this.footerHeightValue - 1)
      .padding({ left: TOK_SPACE_SM, right: TOK_SPACE_SM, top: 1 })
      .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appThemeScheme))
      .alignItems(VerticalAlign.Center);
    }
    .width('100%')
    .height(this.footerHeightValue);
  }
}

@Component
export struct FullDirectorySearchControls {
  editingHost: ReaderEditingVisibility = new ReaderEditingVisibility();
  editingCurrent: () => boolean = (): boolean => true;
  @Prop catalogToolbar: boolean = false;
  @Prop readingPalette: boolean = true;
  @Prop embeddedInControl: boolean = false;
  @Prop searchDraft: string = '';
  @Prop searchPlaceholder: string = '';
  @Prop ascending: boolean = true;
  @Prop showChapterTools: boolean = true;
  @Prop showCacheTool: boolean = true;
  @Prop availableWidthVp: number = 338;
  @Prop inputMinimumWidthVp: number = 100;
  @Prop naturalFieldHeightVp: number = 36;
  @Prop searchControlsHeightValue: number = 52;
  @Prop appThemeScheme: string = 'day';
  onTextChange: (value: string) => void = (_v: string): void => {};
  onSearch: () => void = (): void => {};
  onTop: () => void = (): void => {};
  onBottom: () => void = (): void => {};
  onToggleSort: () => void = (): void => {};
  onOpenCacheManagement: () => void = (): void => {};

  build() {
    Column({ space: 0 }) {
      ReaderDirectoryToolbar({
        editingHost: this.editingHost,
        editingCurrent: this.editingCurrent,
        variant: this.catalogToolbar ? 'standalone-catalog' : 'full-directory',
        readingPalette: this.readingPalette,
        text: this.searchDraft,
        placeholder: this.searchPlaceholder,
        ascending: this.ascending,
        showChapterTools: this.showChapterTools,
        showCacheTool: this.showCacheTool,
        availableWidthVp: this.availableWidthVp,
        inputMinimumWidthVp: this.inputMinimumWidthVp,
        naturalFieldHeightVp: this.naturalFieldHeightVp,
        naturalToolbarHeightVp: this.searchControlsHeightValue - (this.embeddedInControl ? 0 : 1),
        onTextChange: (value: string): void => this.onTextChange(value),
        onSearch: (): void => this.onSearch(),
        onTop: (): void => this.onTop(),
        onBottom: (): void => this.onBottom(),
        onToggleSort: (): void => this.onToggleSort(),
        onOpenCacheManagement: (): void => this.onOpenCacheManagement(),
      });
      if (!this.embeddedInControl) {
        Text('')
          .width('100%')
          .height(1)
          .backgroundColor(readerAppColor('TOK_LINE', this.appThemeScheme));
      }
    }
    .width('100%')
    .height(this.searchControlsHeightValue);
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
  @Prop embeddedInControl: boolean = false;
  @Prop motionProgress: number = 1;
  @Prop rowWidth: number = 300;
  @Prop standaloneSize: ReaderStandaloneBookmarkSize | undefined = undefined;
  @Prop prefixHeight: number = 0;
  @Prop listPaddingX: number = 16;
  @Prop listPaddingY: number = 4;
  @Prop layoutRowHeight: number = 0;
  @Prop layoutViewportWidth: number = 0;
  @Prop layoutViewportHeight: number = 0;
  @Prop layoutPaddingX: number = -1;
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
          embeddedInControl: this.embeddedInControl,
          motionProgress: this.motionProgress,
          rowWidth: this.rowWidth,
          standaloneSize: this.standaloneSize,
          prefixHeight: this.prefixHeight,
          prefixBuilder: (): void => { this.prefixBuilder(); },
          listPaddingX: this.listPaddingX,
          listPaddingY: this.listPaddingY,
          layoutRowHeight: this.layoutRowHeight,
          layoutViewportWidth: this.layoutViewportWidth,
          layoutViewportHeight: this.layoutViewportHeight,
          layoutPaddingX: this.layoutPaddingX,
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
    .clip(this.embeddedInControl);
  }
}

@Component
export struct FullDirectoryFlatChapterList {
  @Prop projectedEntries: LocalReadingTocEntry[] = [];
  @Prop prefixHeight: number = 0;
  @Prop showEmpty: boolean = false;
  @Prop tailHeight: number = 0;
  @Prop deferEntriesDuringMotion: boolean = false;
  @Prop rowHeight: number = 44;
  @Prop expandedLayout: boolean = false;
  @Prop listPaddingX: number = 16;
  @Prop listPaddingY: number = 5;
  @Prop currentChapterIndex: number = -1;
  @Prop chapterDownloadEnabled: boolean = false;
  @Prop chapterStartBookmarkCreationEnabled: boolean = false;
  @Prop bookmarkActionsEnabled: boolean = true;
  @Prop geometryProbeEnabled: boolean = false;
  @Prop motionProgress: number = 1;
  listScroller: Scroller = new Scroller();
  @Builder
  private defaultBuilder() {}
  @BuilderParam prefixBuilder: () => void = this.defaultBuilder;
  @BuilderParam emptyBuilder: () => void = this.defaultBuilder;
  @BuilderParam tailBuilder: () => void = this.defaultBuilder;
  canActOnEntry: (entry: LocalReadingTocEntry) => boolean = (_e: LocalReadingTocEntry): boolean => false;
  onViewportChanged: (height: number) => void = (_h: number): void => {};
  onFirstLayout: () => void = (): void => {};
  onUserScrollIntent: () => void = (): void => {};
  onGeometryProbe: (event: string) => void = (_e: string): void => {};
  onSelectChapter: (index: number) => void = (_i: number): void => {};
  onDownloadChapter: (index: number) => void = (_i: number): void => {};
  onDeleteBookmarks: (times: number[]) => void = (_t: number[]): void => {};
  onCreateChapterStartBookmark: (request: ReaderDirectoryChapterStartBookmarkRequest) => void =
    (_r: ReaderDirectoryChapterStartBookmarkRequest): void => {};

  @Builder
  private chapterRow(entry: LocalReadingTocEntry) {
    ReaderDirectoryChapterRow({
      variant: 'standalone',
      entry: entry,
      rowHeight: this.rowHeight,
      expandedLayout: this.expandedLayout,
      currentChapterIndex: this.currentChapterIndex,
      chapterDownloadEnabled: this.chapterDownloadEnabled,
      chapterStartBookmarkCreationEnabled: this.chapterStartBookmarkCreationEnabled,
      bookmarkActionsEnabled: this.bookmarkActionsEnabled,
      canActOnEntry: (current: LocalReadingTocEntry): boolean =>
        sameReaderDirectoryData([current], [entry]) && this.canActOnEntry(entry),
      onSelectChapter: (index: number): void => this.onSelectChapter(index),
      onDownloadChapter: (index: number): void => this.onDownloadChapter(index),
      onDeleteBookmarks: (times: number[]): void => { if (this.bookmarkActionsEnabled) this.onDeleteBookmarks(times); },
      onCreateChapterStartBookmark: (request: ReaderDirectoryChapterStartBookmarkRequest): void => {
        if (this.bookmarkActionsEnabled) this.onCreateChapterStartBookmark(request);
      },
    });
  }

  build() {
    ReaderDirectoryList({
      entries: this.projectedEntries,
      prefixHeight: this.prefixHeight,
      prefixBuilder: (): void => { this.prefixBuilder(); },
      emptyBuilder: (): void => { if (this.showEmpty) this.emptyBuilder(); },
      tailHeight: this.tailHeight,
      tailBuilder: (): void => { this.tailBuilder(); },
      deferEntriesDuringMotion: this.deferEntriesDuringMotion,
      rowHeight: this.rowHeight,
      expandedLayout: this.expandedLayout,
      listPaddingX: this.listPaddingX,
      listPaddingY: this.listPaddingY,
      edgeEffectMode: EdgeEffect.Spring,
      scroller: this.listScroller,
      onViewportChanged: (_width: number, height: number): void => this.onViewportChanged(height),
      onFirstLayout: (): void => this.onFirstLayout(),
      onUserScrollIntent: (): void => this.onUserScrollIntent(),
      onGeometryProbe: (event: string): void => this.onGeometryProbe(`p=${this.motionProgress} ${event}`),
      geometryProbeEnabled: this.geometryProbeEnabled,
      rowBuilder: (repeatItem: RepeatItem<LocalReadingTocEntry>) => {
        this.chapterRow(repeatItem.item);
      },
    });
  }
}
