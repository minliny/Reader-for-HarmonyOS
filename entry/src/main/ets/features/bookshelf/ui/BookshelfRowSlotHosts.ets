import { bookCoverDisplayUrl, isBookCoverLoaded } from '../../../app/library/BookCoverDisplay';
import type { ShelfBook } from '../../../app/ReaderCoreGateway';
import { ReaderActionAccessibility } from '../../../ui/controls/ReaderActionAccessibility';
import { TYPE_SHELF_LIST_AUTHOR, TYPE_SHELF_LIST_TITLE, TYPE_SHELF_UPDATE_BADGE } from '../../../ui/foundation/ReaderTypography';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { readerPressOpacity, readerPressScale, readerPressSurface } from '../../../ui/foundation/ReaderPressMotion';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { CoverProgressBadge } from '../../../ui/patterns/CoverProgressBadge';
import { NoCoverCover, noCoverGlyph } from '../../../ui/patterns/NoCoverCover';
import { noCoverFooterInsets } from '../../../ui/patterns/NoCoverLayout';
import { readerSurfaceElevation } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { DEFAULT_BOOKSHELF_VIEW, type BookshelfViewMode } from '../application/BookshelfViewMode';
import { ShelfBookPresentation } from '../presentation/ShelfBookPresentation';
import {
  BOOKSHELF_GRID_TEXT_GAP,
  BOOKSHELF_GRID_TITLE_LINES,
  BOOKSHELF_LIST_CARD_PADDING,
  BOOKSHELF_LIST_COVER_HEIGHT,
  BOOKSHELF_LIST_COVER_WIDTH,
  bookshelfColumnCount,
  bookshelfListTextFrame,
  BookshelfListTextFrame,
} from './BookshelfGridSpec';
import { BookshelfBookSlot, BookshelfRowSlot } from './BookshelfPageDataSource';
import {
  buildBookshelfProjectionMetrics,
  gridProgressLabelValue,
  projectionBookTranslateXForProgress,
  projectionBookTranslateYForProgress,
  projectionCoverCompensationXForProgress,
  projectionCoverCompensationYForProgress,
  projectionCoverRadiusForProgress,
  projectionCoverScaleForProgress,
  projectionListSlotX,
  projectionListSlotY,
  projectionRowHeightForProgress,
  type BookshelfProjectionMetrics,
} from './BookshelfProjectionGeometry';
import { ShelfBookListDetails } from './ShelfBookListDetails';

export interface BookshelfCoverImageCompletion {
  loadingStatus: number;
}

export function defaultBookshelfProjectionMetrics(): BookshelfProjectionMetrics {
  return buildBookshelfProjectionMetrics(
    0,
    false,
    1,
    BOOKSHELF_LIST_COVER_WIDTH,
    BOOKSHELF_LIST_COVER_HEIGHT,
    BOOKSHELF_LIST_COVER_HEIGHT + 2 * BOOKSHELF_LIST_CARD_PADDING,
  );
}

export function bookshelfCardActionFocusKey(book: ShelfBook, listMore: boolean, navigation: number): string {
  return `reader-shelf-book-action:${JSON.stringify([navigation, book.sourceId, book.bookId, listMore])}`;
}

export function bookshelfCardCoverMotionId(book: ShelfBook, navigation: number): string {
  return `reader.bookshelf.cover:${navigation}:shelf:${JSON.stringify([book.sourceId, book.bookId])}`;
}

@Component
export struct BookshelfRowSlotHost {
  @ObjectLink slot: BookshelfRowSlot;
  @Prop expandedLayout: boolean = false;
  @Prop rowCount: number = 0;
  @Prop metrics: BookshelfProjectionMetrics = defaultBookshelfProjectionMetrics();
  @Prop listTextFrame: BookshelfListTextFrame = bookshelfListTextFrame();
  @Prop continueCardFontScale: number = 1;
  @Prop viewMode: BookshelfViewMode = DEFAULT_BOOKSHELF_VIEW;
  @Prop visualListProgress: number = DEFAULT_BOOKSHELF_VIEW === 'list' ? 1 : 0;
  @Prop viewSwitchGridContentOpacity: number = 0;
  @Prop viewSwitchListContentOpacity: number = 1;
  @Prop visibleBookCount: number = 0;
  @Prop shelfPressKey: string = '';
  @Prop reduceMotion: boolean = false;
  @Prop appThemeScheme: string = 'day';
  @Prop failedCoverUrls: string[] = [];
  @Prop navigationGeneration: number = 0;
  onObservePress: (event: TouchEvent, key: string) => void = (_event: TouchEvent, _key: string): void => {};
  onSelectBook: (book: ShelfBook) => void = (_book: ShelfBook): void => {};
  onOpenBookActions: (book: ShelfBook, listMore: boolean) => void = (_book: ShelfBook, _listMore: boolean): void => {};
  onCoverError: (url: string | undefined) => void = (_url: string | undefined): void => {};
  onCoverLoaded: (url: string | undefined) => void = (_url: string | undefined): void => {};

  private layoutDebugMountedIds(row: ShelfBook[]): string {
    const ids: string[] = [];
    for (const book of row) {
      ids.push(bookshelfCardActionFocusKey(book, false, this.navigationGeneration));
      ids.push(bookshelfCardCoverMotionId(book, this.navigationGeneration));
    }
    return JSON.stringify(ids);
  }

  @Builder
  private projectionListRowBackdrop(metrics: BookshelfProjectionMetrics) {
    if (this.expandedLayout) {
      ForEach(this.slot.slots, (bookSlot: BookshelfBookSlot) => {
        Row()
          .width(metrics.listCardWidth)
          .height(metrics.listRowHeight)
          .translate({
            x: projectionListSlotX(metrics, bookSlot.columnIndex),
            y: projectionListSlotY(metrics, bookSlot.columnIndex),
          })
          .backgroundColor(readerAppColor('TOK_CARD_BG', this.appThemeScheme))
          .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appThemeScheme) })
          .borderRadius(14)
          .shadow(readerSurfaceElevation('card', this.appThemeScheme))
          .opacity(this.viewSwitchListContentOpacity)
          .accessibilityLevel('no')
          .hitTestBehavior(HitTestMode.None);
      }, (bookSlot: BookshelfBookSlot): string => `backdrop:${bookSlot.key}`);
    } else {
      Row().width('100%').height('100%')
        .backgroundColor(readerAppColor('TOK_CARD_BG', this.appThemeScheme))
        .border({
          width: {
            left: TOK_BORDER_W,
            right: TOK_BORDER_W,
            top: this.slot.rowIndex === 0 ? TOK_BORDER_W : 0,
            bottom: this.slot.rowIndex === Math.max(0, this.rowCount - 1) ? TOK_BORDER_W : 0,
          },
          color: readerAppColor('TOK_LINE', this.appThemeScheme),
        })
        .borderRadius({
          topLeft: this.slot.rowIndex === 0 ? 14 : 0,
          topRight: this.slot.rowIndex === 0 ? 14 : 0,
          bottomLeft: this.slot.rowIndex === Math.max(0, this.rowCount - 1) ? 14 : 0,
          bottomRight: this.slot.rowIndex === Math.max(0, this.rowCount - 1) ? 14 : 0,
        })
        .opacity(this.viewSwitchListContentOpacity)
        .accessibilityLevel('no')
        .hitTestBehavior(HitTestMode.None);
      ForEach(this.slot.slots, (bookSlot: BookshelfBookSlot) => {
        if (this.slot.rowIndex * metrics.gridColumns + bookSlot.columnIndex > 0) {
          Row() {
            Row().width('100%').height(1).backgroundColor(readerAppColor('TOK_ROW_DIVIDER', this.appThemeScheme));
          }
          .width('100%')
          .padding({ left: BOOKSHELF_LIST_CARD_PADDING, right: BOOKSHELF_LIST_CARD_PADDING })
          .translate({ y: projectionListSlotY(metrics, bookSlot.columnIndex) })
          .opacity(this.viewSwitchListContentOpacity)
          .accessibilityLevel('no')
          .hitTestBehavior(HitTestMode.None);
        }
      }, (bookSlot: BookshelfBookSlot): string => `divider:${bookSlot.key}`);
    }
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      this.projectionListRowBackdrop(this.metrics);
      ForEach(this.slot.slots, (bookSlot: BookshelfBookSlot) => {
        BookshelfBookSlotHost({
          bookSlot,
          rowIndex: this.slot.rowIndex,
          expandedLayout: this.expandedLayout,
          metrics: this.metrics,
          listTextFrame: this.listTextFrame,
          continueCardFontScale: this.continueCardFontScale,
          viewMode: this.viewMode,
          visualListProgress: this.visualListProgress,
          viewSwitchGridContentOpacity: this.viewSwitchGridContentOpacity,
          viewSwitchListContentOpacity: this.viewSwitchListContentOpacity,
          visibleBookCount: this.visibleBookCount,
          shelfPressKey: this.shelfPressKey,
          reduceMotion: this.reduceMotion,
          appThemeScheme: this.appThemeScheme,
          failedCoverUrls: this.failedCoverUrls,
          navigationGeneration: this.navigationGeneration,
          onObservePress: this.onObservePress,
          onSelectBook: this.onSelectBook,
          onOpenBookActions: this.onOpenBookActions,
          onCoverError: this.onCoverError,
          onCoverLoaded: this.onCoverLoaded,
        });
      }, (bookSlot: BookshelfBookSlot): string => bookSlot.key);
    }
    .width(this.metrics.contentWidth)
    .height(projectionRowHeightForProgress(this.metrics, this.slot.books.length, false, this.visualListProgress))
    // The native no-expand child range can expose only the first generated
    // card of this ForEach row. Publish the already-mounted card and cover
    // actors by their stable ids so the developer scanner can resolve every
    // column and the cover boundary at each column.
    .customProperty('readerLayoutDebugMountedIds',
      this.layoutDebugMountedIds(this.slot.books));
  }
}

@Component
export struct BookshelfBookSlotHost {
  @ObjectLink bookSlot: BookshelfBookSlot;
  @Prop rowIndex: number = 0;
  @Prop expandedLayout: boolean = false;
  @Prop metrics: BookshelfProjectionMetrics = defaultBookshelfProjectionMetrics();
  @Prop listTextFrame: BookshelfListTextFrame = bookshelfListTextFrame();
  @Prop continueCardFontScale: number = 1;
  @Prop viewMode: BookshelfViewMode = DEFAULT_BOOKSHELF_VIEW;
  @Prop visualListProgress: number = DEFAULT_BOOKSHELF_VIEW === 'list' ? 1 : 0;
  @Prop viewSwitchGridContentOpacity: number = 0;
  @Prop viewSwitchListContentOpacity: number = 1;
  @Prop visibleBookCount: number = 0;
  @Prop shelfPressKey: string = '';
  @Prop reduceMotion: boolean = false;
  @Prop appThemeScheme: string = 'day';
  @Prop failedCoverUrls: string[] = [];
  @Prop navigationGeneration: number = 0;
  onObservePress: (event: TouchEvent, key: string) => void = (_event: TouchEvent, _key: string): void => {};
  onSelectBook: (book: ShelfBook) => void = (_book: ShelfBook): void => {};
  onOpenBookActions: (book: ShelfBook, listMore: boolean) => void = (_book: ShelfBook, _listMore: boolean): void => {};
  onCoverError: (url: string | undefined) => void = (_url: string | undefined): void => {};
  onCoverLoaded: (url: string | undefined) => void = (_url: string | undefined): void => {};

  private bookIndex(): number {
    return this.rowIndex * bookshelfColumnCount(this.expandedLayout) + this.bookSlot.columnIndex;
  }

  private coverUrl(book: ShelfBook | undefined): string | undefined {
    const url = bookCoverDisplayUrl(book?.coverUrl);
    return url !== undefined && !this.failedCoverUrls.includes(url) ? url : undefined;
  }

  private hasCover(book: ShelfBook | undefined): boolean {
    return this.coverUrl(book) !== undefined;
  }

  private projectionCoverRadius(_expandedLayout: boolean): number {
    return projectionCoverRadiusForProgress(this.metrics, this.visualListProgress);
  }

  private bookCardAccessibilityText(book: ShelfBook): string {
    const progress = gridProgressLabelValue(book);
    return `${book.title}，${book.author}${progress.length > 0 ? `，${progress}` : ''}${(book.unreadCount ?? 0) > 0 ? `，更新 ${book.unreadCount} 章` : ''}`;
  }

  private pressed(book: ShelfBook): boolean {
    return this.shelfPressKey === bookshelfCardActionFocusKey(book, false, this.navigationGeneration);
  }

  @Builder
  private coverProgressOverlay(book: ShelfBook, metrics: BookshelfProjectionMetrics) {
    Stack({ alignContent: Alignment.BottomEnd }) {
      if (this.hasCover(book)) {
        CoverProgressBadge({
          percent: ShelfBookPresentation.progressPercent(book),
          variant: 'pill',
          compactScale: noCoverFooterInsets(metrics.gridCardWidth, metrics.gridCoverHeight).scale,
        })
          .margin({ right: 5, bottom: 5 })
          .opacity(this.viewSwitchGridContentOpacity);
      } else {
        CoverProgressBadge({
          percent: ShelfBookPresentation.progressPercent(book),
          variant: 'inline',
          compactScale: noCoverFooterInsets(metrics.gridCardWidth, metrics.gridCoverHeight).scale,
        })
          .margin({
            right: noCoverFooterInsets(metrics.gridCardWidth, metrics.gridCoverHeight).right,
            bottom: noCoverFooterInsets(metrics.gridCardWidth, metrics.gridCoverHeight).bottom,
          })
          .opacity(this.viewSwitchGridContentOpacity);
      }
    }
    .width('100%')
    .height('100%')
    .hitTestBehavior(HitTestMode.None)
    .accessibilityLevel('no-hide-descendants');
  }

  @Builder
  private projectionBookCover(book: ShelfBook, expandedLayout: boolean, metrics: BookshelfProjectionMetrics) {
    Stack({ alignContent: Alignment.TopStart }) {
      this.projectionBookCoverLayer(book, expandedLayout, metrics);
    }
    .width(metrics.gridCardWidth)
    .height(metrics.gridCoverHeight)
    .id(bookshelfCardCoverMotionId(book, this.navigationGeneration))
    .backgroundColor(readerAppColor(
      this.hasCover(book) ? 'app.cover.placeholder' : 'app.cover.novelSurfaceStart',
      this.appThemeScheme,
    ))
    .borderRadius(this.projectionCoverRadius(expandedLayout))
    .shadow(readerSurfaceElevation('cover', this.appThemeScheme))
    .scale({
      x: projectionCoverScaleForProgress(metrics, this.visualListProgress),
      y: projectionCoverScaleForProgress(metrics, this.visualListProgress),
      centerX: '50%',
      centerY: '50%',
    })
    .translate({
      x: projectionCoverCompensationXForProgress(metrics, this.visualListProgress),
      y: projectionCoverCompensationYForProgress(metrics, this.visualListProgress),
    })
    .zIndex(4)
    // Visual actor only. The enclosing card alone owns click/long press;
    // None alone would still hit the Image descendants.
    .enabled(false)
    .hitTestBehavior(HitTestMode.None);
  }

  @Builder
  private projectionBookCoverLayer(book: ShelfBook, expandedLayout: boolean, metrics: BookshelfProjectionMetrics) {
    Stack({ alignContent: Alignment.TopEnd }) {
      if (this.hasCover(book)) {
        Image(this.coverUrl(book) as string)
          .width(metrics.gridCardWidth)
          .height(metrics.gridCoverHeight)
          .autoResize(true).sourceSize({
            width: Math.max(1, Math.round(this.getUIContext().vp2px(metrics.gridCardWidth))),
            height: Math.max(1, Math.round(this.getUIContext().vp2px(metrics.gridCoverHeight))),
          })
          .objectFit(ImageFit.Cover)
          .syncLoad(isBookCoverLoaded(this.coverUrl(book)))
          .borderRadius(this.projectionCoverRadius(expandedLayout))
          .onComplete((event?: BookshelfCoverImageCompletion): void => {
            if (event?.loadingStatus === 1) this.onCoverLoaded(this.coverUrl(this.bookSlot.book));
          })
          .onError((): void => this.onCoverError(this.coverUrl(this.bookSlot.book)));
      } else {
        NoCoverCover({
          coverWidth: metrics.gridCardWidth,
          coverHeight: metrics.gridCoverHeight,
          glyph: noCoverGlyph(book.title),
          kindLabel: ShelfBookPresentation.contentLabel(book),
          cornerRadius: this.projectionCoverRadius(expandedLayout),
          reserveTopBadge: (book.unreadCount ?? 0) > 0,
        });
      }
      if ((book.unreadCount ?? 0) > 0) {
        Row() {
          Text(`更新 ${book.unreadCount} 章`)
            .fontFamily(TYPE_SHELF_UPDATE_BADGE.fontFamily)
            .fontWeight(TYPE_SHELF_UPDATE_BADGE.fontWeight)
            .fontSize(TYPE_SHELF_UPDATE_BADGE.fontSizeFp)
            .lineHeight(`${TYPE_SHELF_UPDATE_BADGE.lineHeightFp}fp`)
            .fontColor(readerAppColor('TOK_ON_PRIMARY', this.appThemeScheme))
            .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).textAlign(TextAlign.Center)
            .constraintSize({ maxWidth: Math.max(0, metrics.gridCardWidth - 28) });
        }
          .justifyContent(FlexAlign.Center).alignItems(VerticalAlign.Center)
          .constraintSize({ maxWidth: Math.max(0, metrics.gridCardWidth - 14) })
          .padding({ left: 7, right: 7, top: 3, bottom: 3 })
          .backgroundColor(readerAppColor('app.action.fill', this.appThemeScheme))
          .borderRadius(Math.min(Math.max(0, metrics.gridCardWidth - 14),
            (TYPE_SHELF_UPDATE_BADGE.lineHeightFp as number) * this.continueCardFontScale + 6) / 2)
          .margin({ top: 7, right: 7 })
          .opacity(this.viewSwitchGridContentOpacity);
      }
      if (ShelfBookPresentation.progressPercent(book) > 0) {
        this.coverProgressOverlay(book, metrics);
      }
    }
    .width(metrics.gridCardWidth)
    .height(metrics.gridCoverHeight)
    .backgroundColor(readerAppColor(
      this.hasCover(book) ? 'app.cover.placeholder' : 'app.cover.novelSurfaceStart',
      this.appThemeScheme,
    ))
    .borderRadius(this.projectionCoverRadius(expandedLayout))
    .clip(true)
    .hitTestBehavior(HitTestMode.Transparent);
  }

  @Builder
  private projectionGridDetails(book: ShelfBook, metrics: BookshelfProjectionMetrics) {
    Column({ space: BOOKSHELF_GRID_TEXT_GAP }) {
      Text(book.title)
        .width(metrics.gridCardWidth)
        .fontFamily(TYPE_SHELF_LIST_TITLE.fontFamily)
        .fontWeight(TYPE_SHELF_LIST_TITLE.fontWeight)
        .fontSize(TYPE_SHELF_LIST_TITLE.fontSizeFp)
        .lineHeight(`${TYPE_SHELF_LIST_TITLE.lineHeightFp}fp`)
        .letterSpacing(TYPE_SHELF_LIST_TITLE.letterSpacingFp)
        .fontColor(readerAppColor('TOK_INK', this.appThemeScheme))
        .maxLines(BOOKSHELF_GRID_TITLE_LINES)
        .textOverflow({ overflow: TextOverflow.Ellipsis });
      Text(book.author)
        .width(metrics.gridCardWidth)
        .fontFamily(TYPE_SHELF_LIST_AUTHOR.fontFamily)
        .fontWeight(TYPE_SHELF_LIST_AUTHOR.fontWeight)
        .fontSize(TYPE_SHELF_LIST_AUTHOR.fontSizeFp)
        .lineHeight(`${TYPE_SHELF_LIST_AUTHOR.lineHeightFp}fp`)
        .letterSpacing(TYPE_SHELF_LIST_AUTHOR.letterSpacingFp)
        .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
        .maxLines(1)
        .textOverflow({ overflow: TextOverflow.Ellipsis });
    }
    .width(metrics.gridCardWidth)
    .alignItems(HorizontalAlign.Start)
    .translate({ y: metrics.gridDetailsY })
    .opacity(this.viewSwitchGridContentOpacity)
    .accessibilityLevel(this.viewMode === 'cover' ? 'auto' : 'no-hide-descendants')
    .enabled(this.viewMode === 'cover')
    .hitTestBehavior(this.viewMode === 'cover' ? HitTestMode.Default : HitTestMode.None);
  }

  @Builder
  private projectionListDetails(book: ShelfBook, metrics: BookshelfProjectionMetrics) {
    Row() {
      ShelfBookListDetails({
        book, textFrame: this.listTextFrame, targetHeight: metrics.listContentHeight,
        moreFocusId: bookshelfCardActionFocusKey(book, true, this.navigationGeneration),
        moreAccessibilityLabel: `${book.title}更多操作`,
        moreEnabled: this.viewMode === 'list',
        onMore: (): void => this.onOpenBookActions(this.bookSlot.book, true),
      });
    }
    .width(metrics.listDetailsWidth)
    .height(metrics.listContentHeight)
    .translate({
      x: metrics.listDetailsX,
      y: metrics.listDetailsY,
    })
    .opacity(this.viewSwitchListContentOpacity)
    // None skips only this Row. Disable its retained More button whenever the
    // list projection is hidden so it cannot intercept a neighboring cover.
    .accessibilityLevel(this.viewMode === 'list' ? 'auto' : 'no-hide-descendants')
    .enabled(this.viewMode === 'list')
    .hitTestBehavior(this.viewMode === 'list' ? HitTestMode.Default : HitTestMode.None);
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      Stack({ alignContent: Alignment.TopStart }) {
        this.projectionBookCover(this.bookSlot.book, this.expandedLayout, this.metrics);
        this.projectionGridDetails(this.bookSlot.book, this.metrics);
        this.projectionListDetails(this.bookSlot.book, this.metrics);
        Row().width('100%').height('100%')
          .borderRadius(this.expandedLayout || this.viewMode === 'cover' ? 14 : {
            topLeft: this.bookIndex() === 0 ? 14 : 0,
            topRight: this.bookIndex() === 0 ? 14 : 0,
            bottomLeft: this.bookIndex() === Math.max(0, this.visibleBookCount - 1) ? 14 : 0,
            bottomRight: this.bookIndex() === Math.max(0, this.visibleBookCount - 1) ? 14 : 0,
          })
          .backgroundColor(readerPressSurface(Color.Transparent, this.appThemeScheme,
            this.pressed(this.bookSlot.book), this.reduceMotion))
          .accessibilityLevel('no').hitTestBehavior(HitTestMode.None);
      }.width('100%').height('100%')
        .scale(readerPressScale(this.pressed(this.bookSlot.book), this.reduceMotion))
        .opacity(readerPressOpacity(this.pressed(this.bookSlot.book), this.reduceMotion));
    }
    .width(this.viewMode === 'list' ? this.metrics.listCardWidth : this.metrics.gridCardWidth)
    .height(this.viewMode === 'list' ? this.metrics.listRowHeight : this.metrics.gridCardHeightNoProgress)
    .translate({
      x: projectionBookTranslateXForProgress(this.metrics, this.bookSlot.columnIndex, this.visualListProgress),
      y: projectionBookTranslateYForProgress(this.metrics, this.bookSlot.columnIndex, this.visualListProgress),
    })
    .id(bookshelfCardActionFocusKey(this.bookSlot.book, false, this.navigationGeneration))
    .attributeModifier(new ReaderActionAccessibility(this.bookCardAccessibilityText(this.bookSlot.book)))
    .onTouch((event: TouchEvent): void =>
      this.onObservePress(event, bookshelfCardActionFocusKey(this.bookSlot.book, false, this.navigationGeneration)))
    .onClick((): void => this.onSelectBook(this.bookSlot.book))
    .gesture(
      LongPressGesture({ fingers: 1, repeat: false, duration: 500 })
        .onAction((): void => this.onOpenBookActions(this.bookSlot.book, false)),
    );
  }
}
