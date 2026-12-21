import { LengthMetrics } from '@kit.ArkUI';
import type { ShelfBook } from '@reader/foundation-contracts';
import { MainTabShell } from '../../../app/navigation/MainTabShell';
import { bookCoverDisplayUrl, bookCoverKindLabel, rememberBookCoverFailure } from '../../../app/library/BookCoverDisplay';
import { BookCoverFailureCache } from '../../../app/library/BookCoverFailureCache';
import { readerRecoveryView } from '../../../app/ReaderRecoveryProjection';
import { isReaderNativeChromeStyle, isReaderRealtimeBlurEnabled, type ReaderNavigationPreferences } from
  '../../../common/HarmonyCapabilityPolicy';
import { bookshelfFileDropTypes, readBookshelfFileDrop, type BookshelfFileDrop } from '../application/LocalBookImportGateway';
import { BookshelfViewModeHost, type BookshelfViewModeSnapshot } from '../application/BookshelfFlowGateway';
import {
  BookshelfMutationPresentation,
  BookshelfReadPresentation, type BookshelfDetailReturnFocus,
} from '../presentation/BookshelfPresentations';
import {
  bookIdentity, buildShelfBuckets, currentShelfBook, shelfBucketChanged, shelfBucketId, type ShelfRowBucket,
} from '../application/BookshelfRows';
import { ShelfBookPresentation, ShelfFilterOpening } from '../presentation/ShelfBookPresentation';
import { formatBookshelfUnreadBadge, type BookshelfUnreadBadge } from '../presentation/BookshelfBadgeFormat';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { READER_SHELF_SECTION_CONTROL_SIZE, READER_SHELF_SEGMENT_SELECTION_HEIGHT } from '../../../ui/controls/ReaderControlSpecs';
import { ReaderIconButton } from '../../../ui/controls/ReaderIconButton';
import { ReaderOptionGroup, type ReaderOptionChoice } from '../../../ui/controls/ReaderOptionGroup';
import {
  OPTION_FILTER_AXIS_GAP,
  optionFilterAxisLabelWidth,
  searchFilterAxisChipsWidth,
  searchFilterAxisInline,
} from '../../../ui/controls/ReaderOptionGroupGeometry';
import { ReaderPostLayoutFrame } from '../../../ui/layout/ReaderPostLayoutFrame';
import { ReaderImmersiveTopContent, ReaderTabLargeTitle } from '../../../ui/layout/ReaderImmersiveTopVeil';
import { readerScrollDistanceFromTop, readerScrollHeaderScrolled, readerTopFadeProgress } from
  '../../../ui/layout/ReaderScrollLayout';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import { readerMoreSymbol, readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { readerMorePresentation } from '../../../ui/foundation/ReaderUiSymbolCatalog';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import {
  TYPE_APP_ROW_DETAIL,
  TYPE_APP_SECTION_LABEL,
  TYPE_CARD_SECTION_HEADING,
  TYPE_SHELF_ACTION,
  TYPE_SHELF_CONTINUE_AUTHOR,
  TYPE_SHELF_CONTINUE_LABEL,
  TYPE_SHELF_CONTINUE_TITLE,
  TYPE_SHELF_FILTER_LABEL,
  TYPE_SHELF_LIST_AUTHOR,
  TYPE_SHELF_LIST_STATUS,
  TYPE_SHELF_LIST_TITLE,
  TYPE_SHELF_UPDATE_BADGE,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import { READER_FONT_NOTO_SANS_SC_UI_MEDIUM, READER_FONT_NOTO_SANS_SC_UI_REGULAR } from '../../../ui/foundation/ReaderFontFamilies';
import {
  readerExpandedVerticalTouchBounds,
  readerScaledControlHeight,
  resolveAdjacentIconSegmentHitConstraints,
  type ReaderAdjacentSegmentHitConstraints,
} from '../../../ui/foundation/ReaderSurfaceResolvers';
import { readerUnionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { BookshelfViewMotionContract, bookshelfViewMotionContract } from '../../../ui/foundation/MotionSpec';
import { readerMotionAnimateParam, readerMotionReducedFadeParam } from '../../../ui/foundation/ReaderMotionPolicy';
import {
  BOOKSHELF_LIST_MORE_CARRIER_SIZE,
  BOOKSHELF_LIST_MORE_TITLE_RESERVE,
  BOOKSHELF_LIST_TITLE_MORE_GAP,
  BOOKSHELF_VIEW_SEGMENT_CARRIER_HEIGHT,
  BOOKSHELF_VIEW_SEGMENT_GAP,
  BOOKSHELF_VIEW_SEGMENT_PADDING,
  BOOKSHELF_VIEW_SEGMENT_TARGET_SIZE,
  BOOKSHELF_VIEW_SEGMENT_WIDTH,
  projectionBookHeightForProgress,
  projectionBookTranslateXForProgress,
  projectionBookTranslateYForProgress,
  projectionBookWidthForProgress,
  projectionBucketHeightForProgress,
  projectionBucketTopMarginForProgress,
  projectionCoverCompXForProgress,
  projectionCoverCompYForProgress,
  projectionCoverRadiusForProgress,
  projectionCoverScaleXForProgress,
  projectionCoverScaleYForProgress,
  projectionListSlotX,
  projectionListSlotY,
  resolveBookshelfListMoreCarrierX,
  resolveBookshelfListMoreHitLimits,
  resolveBookshelfProjectionMetrics,
  resolveBookshelfViewSwitchPlan,
  type BookshelfProjectionMetrics,
} from '../presentation/BookshelfProjectionGeometry';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { ReaderDelayedRowPress, readerAnimatePress, readerPressScale, readerPressOpacity } from '../../../ui/foundation/ReaderPressMotion';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { TOK_BORDER_W, TOK_SPACE_SM, TOK_SPACE_MD, TOK_SPACE_XS } from '../../../ui/foundation/ReaderTokens';
import { READER_LAYOUT_DEBUG_BUILD, READER_LAYOUT_INVARIANT_PROPERTY } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import type { LayoutInvariantTag } from '../../../ui/layout/LayoutInvariantEvaluator';
import { readerIsExpandedWidth } from '../../../ui/foundation/ReaderWidthClass';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import type { ReaderSecondaryChrome } from '../../../ui/chrome/ReaderSecondaryChrome';
import { readerInteractiveSafeRight, readerStableContentSafeTop } from '../../../ui/foundation/ReaderWindowMetrics';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import type { ReaderSurfaceRect } from '../../../ui/layout/ReaderSurfaceRect';
import { CoverProgressBadge } from '../../../ui/patterns/CoverProgressBadge';
import { NoCoverCover } from '../../../ui/patterns/NoCoverCover';
import { ReaderActionMenuSurface, ReaderMenuActionView } from '../../../ui/surfaces/ReaderActionMenuSurface';
import { ReaderBottomSheet } from '../../../ui/surfaces/ReaderBottomSheet';
import { ReaderBoundedSurface } from '../../../ui/surfaces/ReaderBoundedSurface';
import { ReaderBoundedSurfaceHeader } from '../../../ui/surfaces/ReaderBoundedSurfaceHeader';
import { readerSurfaceElevation, resolveSheetSpec } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import type { RetainedShareFile } from '../../reading/application/ReaderShareActions';
import type { ReadingBookDetail } from '../../../common/reading/ReadingBookDetail';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import { ReadingEntryPresentation, remoteContentVerdictLabel } from '../../reading/presentation/ReadingEntryPresentation';
import { LocalBookDetail } from '../../reading/ui/LocalBookDetail';
import type { CoverChangeScenePorts } from '../../reading/application/CoverChangeSession';
import { resolveEffectiveCover } from '../../../common/reading/CoverChangePolicy';

const SOURCE_FILTERS: ReaderOptionChoice[] = [
  { id: 'all', label: '全部来源' }, { id: 'local', label: '本地' }, { id: 'online', label: '在线' },
];
const CONTENT_FILTERS: ReaderOptionChoice[] = [
  { id: 'all', label: '全部内容' }, { id: 'text', label: '小说' }, { id: 'manga', label: '漫画' },
];
const MODE_OPTIONS: ReaderOptionChoice[] = [{ id: 'list', label: '列表' }, { id: 'cover', label: '封面' }];
const SHELF_SECTION_CONTROL_RADIUS = READER_SHELF_SECTION_CONTROL_SIZE / 2;
const SHELF_SECTION_BUTTON_GAP = 6;
const SHELF_LIST_MORE_HIT_LIMITS = resolveBookshelfListMoreHitLimits();
let nextShelfPresentation = 0;

function rowId(book: ShelfBook, navigation: number, more: boolean): string {
  return 'reader-shelf-book-action:' + JSON.stringify([navigation, book.sourceId, book.bookId, more]);
}

function shelfProgressPercent(book: ShelfBook): number {
  const value = book.readProgress ?? 0;
  return Number.isFinite(value) ? Math.max(0, Math.min(10000, value)) / 100 : 0;
}

function shelfReadingPosition(book: ShelfBook): string {
  const chapter = book.currentChapterTitle?.trim() ?? '';
  if (chapter.length > 0) return `读至：${chapter}`;
  const label = ShelfBookPresentation.listProgress(book);
  return label === '未读' ? '尚未阅读' : `读至：已读 ${label}`;
}

function shelfGridProgressText(book: ShelfBook): string {
  const label = ShelfBookPresentation.listProgress(book);
  return label === '未读' ? '未读' : label === '进度未知' || label === '*%' ? label : `已读 ${label}`;
}

interface BookshelfPageActionParams {
  previous: boolean;
}

interface BookshelfFilterAxisParams {
  readonly axis: 'source' | 'content' | 'group';
  readonly opening: ShelfFilterOpening;
  readonly inline: boolean;
}

@Component
struct BookshelfBookCover {
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @Prop book: ShelfBook;
  @Prop coverWidth: number = 54;
  @Prop coverHeight: number = 76;
  @Prop cornerRadius: number = 6;
  @Prop coverFailed: boolean = false;
  onCoverError: (coverUrl: string) => void = (_coverUrl: string): void => {};

  private effectiveCoverUrl(): string | undefined {
    return bookCoverDisplayUrl(resolveEffectiveCover(
      this.book.sourceId, this.book.coverUrl, this.book.customCoverUrl, this.book.customCoverSourceId,
      this.book.effectiveCoverUrl, this.book.effectiveCoverSourceId,
    ).effectiveCoverUrl);
  }

  private hasCover(): boolean {
    return this.effectiveCoverUrl() !== undefined && !this.coverFailed;
  }

  build() {
    Stack() {
      if (this.hasCover()) {
        Image(this.effectiveCoverUrl() ?? '')
          .width(this.coverWidth).height(this.coverHeight).objectFit(ImageFit.Cover).borderRadius(this.cornerRadius)
          .autoResize(true)
          .sourceSize({
            width: Math.max(1, Math.round(this.coverWidth)),
            height: Math.max(1, Math.round(this.coverHeight)),
          })
          .onError((): void => { this.onCoverError(this.effectiveCoverUrl() ?? ''); });
      } else {
        NoCoverCover({
          coverWidth: this.coverWidth, coverHeight: this.coverHeight, glyph: this.book.title,
          kindLabel: bookCoverKindLabel(this.book.sourceId, this.book.contentKind, this.book.kind),
          author: this.book.author,
          cornerRadius: this.cornerRadius,
          reserveTopBadge: (this.book.unreadCount ?? 0) > 0,
        });
      }
    }
    .width(this.coverWidth).height(this.coverHeight)
    .backgroundColor(readerAppColor(this.hasCover() ? 'app.cover.placeholder' :
      (this.book.contentKind === 'manga' ? 'app.cover.comicSurfaceStart' : 'app.cover.novelSurfaceStart'), this.scheme))
    .borderRadius(this.cornerRadius)
    .clip(true);
  }
}

interface ShelfTagBadgeParams {
  text: string;
  highlight: boolean;
}

interface ShelfCoverUnreadBadgeParams {
  badge: BookshelfUnreadBadge;
}

@Component
struct BookshelfProjectionCard {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @Prop book: ShelfBook;
  @Prop columnIndex: number = 0;
  @Prop metrics: BookshelfProjectionMetrics = resolveBookshelfProjectionMetrics(328, false, 1);
  @Prop mode: string = 'list';
  @Prop visualListProgress: number = 1;
  @Prop gridContentOpacity: number = 0;
  @Prop listContentOpacity: number = 1;
  @Prop scheme: string = 'day';
  @Prop appearance: ReaderNavigationPreferences = defaultNavigationPreferences();
  @Prop navigation: number = 0;
  @Prop feedbackEnabled: boolean = true;
  @Prop pressed: boolean = false;
  @Prop reduceMotion: boolean = false;
  @Prop coverFailed: boolean = false;
  onCoverError: (coverUrl: string) => void = (_coverUrl: string): void => {};
  onRowTouch: (event: TouchEvent, book: ShelfBook) => void = (_event: TouchEvent, _book: ShelfBook): void => {};
  onOpenBook: (book: ShelfBook) => void = (_book: ShelfBook): void => {};
  onOpenMenu: (book: ShelfBook) => void = (_book: ShelfBook): void => {};

  @Builder
  private tagBadge($$: ShelfTagBadgeParams) {
    Text($$.text)
      .flexShrink(0)
      .padding({ left: 4, right: 4, top: 1, bottom: 1 })
      .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM).fontWeight(FontWeight.Medium)
      .fontSize(10).lineHeight('12fp')
      .fontColor(readerAppColor($$.highlight ? 'TOK_GREEN' : 'TOK_MUTED', this.scheme))
      .backgroundColor(readerAppColor($$.highlight ? 'TOK_PRIMARY_SOFT' : 'TOK_FIELD_SURFACE', this.scheme))
      .borderRadius(5)
      .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
  }

  @Builder
  private listAuthorText() {
    Text(this.book.author.trim().length > 0 ? this.book.author : '未知作者')
      .width(this.systemFontScale >= 1.6 ? '100%' : undefined)
      .layoutWeight(this.systemFontScale >= 1.6 ? 0 : 1)
      .constraintSize({ minWidth: 0 })
      .fontFamily(TYPE_SHELF_LIST_AUTHOR.fontFamily).fontWeight(FontWeight.Regular)
      .fontSize(TYPE_SHELF_LIST_AUTHOR.fontSizeFp)
      .lineHeight(readerLineHeightFp(TYPE_SHELF_LIST_AUTHOR.lineHeightFp, TYPE_SHELF_LIST_AUTHOR.fontSizeFp))
      .fontColor(readerAppColor('TOK_MUTED', this.scheme))
      .maxLines(this.systemFontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis });
  }

  @Builder
  private listBadges() {
    if (ShelfBookPresentation.listUpdateBadge(this.book) !== '') {
      this.tagBadge({ text: ShelfBookPresentation.listUpdateBadge(this.book), highlight: true });
    }
    this.tagBadge({ text: this.book.contentKind === 'manga' ? '漫画' : '小说', highlight: false });
    this.tagBadge({ text: this.book.sourceId === 'local' ? '本地' : '在线', highlight: this.book.sourceId !== 'local' });
  }

  @Builder
  private coverUnreadBadge($$: ShelfCoverUnreadBadgeParams) {
    if ($$.badge.visible) {
      Row() {
        Text($$.badge.text)
          .fontFamily(TYPE_SHELF_UPDATE_BADGE.fontFamily).fontWeight(TYPE_SHELF_UPDATE_BADGE.fontWeight)
          .fontSize(TYPE_SHELF_UPDATE_BADGE.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_SHELF_UPDATE_BADGE.lineHeightFp, TYPE_SHELF_UPDATE_BADGE.fontSizeFp))
          .fontColor(readerAppColor('TOK_ON_PRIMARY', this.scheme))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          .accessibilityText($$.badge.accessibilityText);
      }
      .padding({ left: 5, right: 5, top: 2, bottom: 2 })
      .margin({ top: 5, right: 5 })
      .backgroundColor(readerAppColor('TOK_PRIMARY_DARK', this.scheme))
      .borderRadius(5)
      .opacity(this.gridContentOpacity)
      .accessibilityLevel(this.mode === 'cover' ? 'auto' : 'no-hide-descendants')
      .hitTestBehavior(HitTestMode.None);
    }
  }

  @Builder
  private sharedCover() {
    Stack({ alignContent: Alignment.BottomEnd }) {
      Stack({ alignContent: Alignment.TopEnd }) {
        BookshelfBookCover({
          book: this.book,
          coverWidth: this.metrics.gridCardWidth,
          coverHeight: this.metrics.gridCoverHeight,
          cornerRadius: 0,
          coverFailed: this.coverFailed,
          onCoverError: this.onCoverError,
        });
        this.coverUnreadBadge({ badge: formatBookshelfUnreadBadge(this.book.unreadCount) });
      }.width(this.metrics.gridCardWidth).height(this.metrics.gridCoverHeight);

      CoverProgressBadge({
        percent: shelfProgressPercent(this.book),
        variant: 'pill',
        compactScale: Math.max(0.85, Math.min(1.05, this.metrics.gridCardWidth / 100)),
      }).margin({ right: 5, bottom: 5 })
        .opacity(this.gridContentOpacity);
    }
    .width(this.metrics.gridCardWidth).height(this.metrics.gridCoverHeight)
    .borderRadius(projectionCoverRadiusForProgress(this.metrics, this.visualListProgress))
    .clip(true)
    .shadow(readerSurfaceElevation('cover', this.scheme))
    .scale({
      x: projectionCoverScaleXForProgress(this.metrics, this.visualListProgress),
      y: projectionCoverScaleYForProgress(this.metrics, this.visualListProgress),
      centerX: '50%',
      centerY: '50%',
    })
    .translate({
      x: projectionCoverCompXForProgress(this.metrics, this.visualListProgress),
      y: projectionCoverCompYForProgress(this.metrics, this.visualListProgress),
    });
  }

  @Builder
  private gridDetails() {
    Column({ space: 2 }) {
      Text(this.book.title)
        .width('100%')
        .fontFamily(TYPE_SHELF_LIST_TITLE.fontFamily).fontWeight(FontWeight.Medium)
        .fontSize(13).lineHeight('17fp')
        .fontColor(readerAppColor('TOK_INK', this.scheme))
        .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis });
      Text(shelfGridProgressText(this.book))
        .width('100%')
        .fontFamily(TYPE_SHELF_LIST_STATUS.fontFamily).fontWeight(FontWeight.Regular)
        .fontSize(11).lineHeight('14fp')
        .fontColor(readerAppColor(shelfProgressPercent(this.book) > 0 ? 'TOK_PRIMARY_DARK' : 'TOK_MUTED', this.scheme))
        .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis });
    }
    .width(this.metrics.gridCardWidth)
    .alignItems(HorizontalAlign.Start)
    .translate({ y: this.metrics.gridDetailsY })
    .opacity(this.gridContentOpacity)
    .enabled(this.mode === 'cover')
    .hitTestBehavior(this.mode === 'cover' ? HitTestMode.Default : HitTestMode.None)
    .accessibilityLevel(this.mode === 'cover' ? 'auto' : 'no-hide-descendants');
  }

  @Builder
  private listMoreControl() {
    Stack({ alignContent: Alignment.Center }) {
      ReaderIconButton({
        specId: 'shelf-list-more',
        symbol: readerMoreSymbol(isReaderNativeChromeStyle(this.appearance)),
        presentation: readerMorePresentation(isReaderNativeChromeStyle(this.appearance)),
        focusId: rowId(this.book, this.navigation, true),
        accessibilityLabel: `更多操作 ${this.book.title}`,
        actionEnabled: this.mode === 'list',
        interactive: this.feedbackEnabled,
        scheme: this.scheme,
        leadingOverhang: SHELF_LIST_MORE_HIT_LIMITS.leadingOverhang,
        trailingOverhang: SHELF_LIST_MORE_HIT_LIMITS.trailingOverhang,
        topOverhang: SHELF_LIST_MORE_HIT_LIMITS.topOverhang,
        bottomOverhang: SHELF_LIST_MORE_HIT_LIMITS.bottomOverhang,
        onTap: (): void => this.onOpenMenu(this.book),
      });
    }
    .width(BOOKSHELF_LIST_MORE_CARRIER_SIZE)
    .height(BOOKSHELF_LIST_MORE_CARRIER_SIZE)
    .translate({
      x: resolveBookshelfListMoreCarrierX(this.metrics.listCardWidth),
      y: 0,
    })
    .opacity(this.listContentOpacity)
    .enabled(this.mode === 'list')
    .hitTestBehavior(this.feedbackEnabled && this.mode === 'list' ? HitTestMode.Transparent : HitTestMode.None)
    .accessibilityLevel(this.mode === 'list' ? 'auto' : 'no-hide-descendants');
  }

  @Builder
  private listDetails() {
    Column({ space: 2 }) {
      Row({ space: BOOKSHELF_LIST_TITLE_MORE_GAP }) {
        Text(this.book.title)
          .layoutWeight(1).constraintSize({ minWidth: 0 })
          .fontFamily(TYPE_SHELF_LIST_TITLE.fontFamily).fontWeight(FontWeight.Bold)
          .fontSize(TYPE_SHELF_LIST_TITLE.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_SHELF_LIST_TITLE.lineHeightFp, TYPE_SHELF_LIST_TITLE.fontSizeFp))
          .halfLeading(true)
          .fontColor(readerAppColor('TOK_INK', this.scheme))
          .maxLines(this.systemFontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis });
        Row().width(BOOKSHELF_LIST_MORE_TITLE_RESERVE).height(1)
          .accessibilityLevel('no').hitTestBehavior(HitTestMode.None);
      }.width('100%').alignItems(VerticalAlign.Center);

      if (this.systemFontScale >= 1.6) {
        Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center,
          space: { main: LengthMetrics.vp(4), cross: LengthMetrics.vp(4) } }) {
          this.listAuthorText();
          this.listBadges();
        }.width('100%');
      } else {
        Row({ space: 4 }) {
          this.listAuthorText();
          this.listBadges();
        }.width('100%').alignItems(VerticalAlign.Center);
      }

      Text(shelfReadingPosition(this.book))
        .width('100%')
        .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM).fontWeight(FontWeight.Medium)
        .fontSize(12).lineHeight('16fp')
        .fontColor(readerAppColor(shelfReadingPosition(this.book) === '尚未阅读' ? 'TOK_MUTED' : 'TOK_INK', this.scheme))
        .maxLines(this.systemFontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis });

      if (ShelfBookPresentation.listSecondary(this.book) !== '') {
        Text(ShelfBookPresentation.listSecondary(this.book))
          .width('100%')
          .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR).fontWeight(FontWeight.Regular)
          .fontSize(11.5).lineHeight('15fp')
          .fontColor(readerAppColor('TOK_MUTED', this.scheme))
          .maxLines(this.systemFontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis });
      }

      Row({ space: 8 }) {
        Progress({ value: shelfProgressPercent(this.book), total: 100, type: ProgressType.Linear })
          .layoutWeight(1).height(4)
          .color(readerAppColor('TOK_PRIMARY_DARK', this.scheme))
          .backgroundColor(readerAppColor('TOK_FIELD_SURFACE', this.scheme))
          .style({ strokeWidth: 4, strokeRadius: 2, enableSmoothEffect: false })
          .hitTestBehavior(HitTestMode.None);
        Text(ShelfBookPresentation.listProgress(this.book))
          .flexShrink(0)
          .fontFamily(TYPE_SHELF_LIST_STATUS.fontFamily).fontWeight(FontWeight.Medium)
          .fontSize(TYPE_SHELF_LIST_STATUS.fontSizeFp).lineHeight('14fp')
          .fontFeature('"tnum" 1')
          .fontColor(readerAppColor(ShelfBookPresentation.listProgress(this.book) === '未读' ? 'TOK_MUTED' : 'TOK_PRIMARY_DARK', this.scheme))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
      }.width('100%').alignItems(VerticalAlign.Center).margin({ top: 2 });
    }
    .width(this.metrics.listDetailsWidth)
    .height(this.metrics.listContentHeight)
    .justifyContent(FlexAlign.Center)
    .alignItems(HorizontalAlign.Start)
    .translate({ x: this.metrics.listDetailsX, y: this.metrics.listDetailsY })
    .opacity(this.listContentOpacity)
    .enabled(this.mode === 'list')
    .hitTestBehavior(this.mode === 'list' ? HitTestMode.Default : HitTestMode.None)
    .accessibilityLevel(this.mode === 'list' ? 'auto' : 'no-hide-descendants');
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      Stack({ alignContent: Alignment.TopStart }) {
        this.sharedCover();
        this.gridDetails();
        this.listDetails();
        this.listMoreControl();
      }
      .width('100%').height('100%')
      .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.scheme, 10, 10, this.feedbackEnabled,
        this.pressed, false))
      .scale(readerPressScale(this.pressed, this.reduceMotion))
      .opacity(readerPressOpacity(this.pressed, this.reduceMotion));
    }
    .id(rowId(this.book, this.navigation, false))
    .width(projectionBookWidthForProgress(this.metrics, this.visualListProgress))
    .height(projectionBookHeightForProgress(this.metrics, this.visualListProgress))
    .translate({
      x: projectionBookTranslateXForProgress(this.metrics, this.columnIndex, this.visualListProgress),
      y: projectionBookTranslateYForProgress(this.metrics, this.columnIndex, this.visualListProgress),
    })
    .onTouch((event: TouchEvent): void => { this.onRowTouch(event, this.book); })
    .onClick((): void => this.onOpenBook(this.book))
    .priorityGesture(LongPressGesture({ fingers: 1, repeat: false, duration: 500 }).onAction((): void => {
      this.onOpenMenu(this.book);
    }));
  }
}

@Component
struct BookshelfProjectionRow {
  @Prop bucket: ShelfRowBucket;
  @Prop metrics: BookshelfProjectionMetrics = resolveBookshelfProjectionMetrics(328, false, 1);
  @Prop mode: string = 'list';
  @Prop visualListProgress: number = 1;
  @Prop gridContentOpacity: number = 0;
  @Prop listContentOpacity: number = 1;
  @Prop scheme: string = 'day';
  @Prop appearance: ReaderNavigationPreferences = defaultNavigationPreferences();
  @Prop navigation: number = 0;
  @Prop feedbackEnabled: boolean = true;
  @Prop pressedKey: string = '';
  @Prop reduceMotion: boolean = false;
  @Prop coverFailures: string[] = [];
  onCoverError: (coverUrl: string) => void = (_coverUrl: string): void => {};
  onRowTouch: (event: TouchEvent, book: ShelfBook) => void = (_event: TouchEvent, _book: ShelfBook): void => {};
  onOpenBook: (book: ShelfBook) => void = (_book: ShelfBook): void => {};
  onOpenMenu: (book: ShelfBook) => void = (_book: ShelfBook): void => {};

  @Builder
  private listBackdrop() {
    if (this.metrics.expanded) {
      ForEach(this.bucket.books, (book: ShelfBook, col: number): void => {
        Row()
          .width(this.metrics.listCardWidth)
          .height(this.metrics.listRowHeight)
          .translate({
            x: projectionListSlotX(this.metrics, col),
            y: projectionListSlotY(this.metrics, col),
          })
          .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
          .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
          .borderRadius(14)
          .opacity(this.listContentOpacity)
          .accessibilityLevel('no')
          .hitTestBehavior(HitTestMode.None);
      }, (book: ShelfBook): string => 'backdrop:' + bookIdentity(book));
    } else {
      Row()
        .width('100%').height('100%')
        .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
        .border({
          width: {
            left: TOK_BORDER_W,
            right: TOK_BORDER_W,
            top: this.bucket.isFirstRow ? TOK_BORDER_W : 0,
            bottom: this.bucket.isLastRow ? TOK_BORDER_W : 0,
          },
          color: readerAppColor('TOK_LINE', this.scheme),
        })
        .borderRadius({
          topLeft: this.bucket.isFirstRow ? 14 : 0,
          topRight: this.bucket.isFirstRow ? 14 : 0,
          bottomLeft: this.bucket.isLastRow ? 14 : 0,
          bottomRight: this.bucket.isLastRow ? 14 : 0,
        })
        .opacity(this.listContentOpacity)
        .accessibilityLevel('no')
        .hitTestBehavior(HitTestMode.None);

      ForEach(this.bucket.books, (book: ShelfBook, col: number): void => {
        if (!(this.bucket.isFirstRow && col === 0)) {
          Row()
            .width('100%').height(TOK_BORDER_W)
            .backgroundColor(readerAppColor('TOK_LINE', this.scheme))
            .translate({ y: projectionBookTranslateYForProgress(this.metrics, col, this.visualListProgress) })
            .opacity(this.listContentOpacity)
            .accessibilityLevel('no')
            .hitTestBehavior(HitTestMode.None);
        }
      }, (book: ShelfBook): string => 'divider:' + bookIdentity(book));
    }
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      this.listBackdrop();
      ForEach(this.bucket.books, (book: ShelfBook, col: number): void => {
        BookshelfProjectionCard({
          book,
          columnIndex: col,
          metrics: this.metrics,
          mode: this.mode,
          visualListProgress: this.visualListProgress,
          gridContentOpacity: this.gridContentOpacity,
          listContentOpacity: this.listContentOpacity,
          scheme: this.scheme,
          appearance: this.appearance,
          navigation: this.navigation,
          feedbackEnabled: this.feedbackEnabled,
          pressed: this.feedbackEnabled && this.pressedKey === bookIdentity(book),
          reduceMotion: this.reduceMotion,
          coverFailed: this.coverFailures.includes(bookCoverDisplayUrl(resolveEffectiveCover(
            book.sourceId, book.coverUrl, book.customCoverUrl, book.customCoverSourceId,
            book.effectiveCoverUrl, book.effectiveCoverSourceId,
          ).effectiveCoverUrl) ?? ''),
          onCoverError: this.onCoverError,
          onRowTouch: this.onRowTouch,
          onOpenBook: this.onOpenBook,
          onOpenMenu: this.onOpenMenu,
        });
      }, (book: ShelfBook): string => bookIdentity(book));
    }
    .width('100%')
    .height(projectionBucketHeightForProgress(this.metrics, this.bucket.books.length, this.visualListProgress))
    .margin({
      top: projectionBucketTopMarginForProgress(this.metrics, !this.bucket.isFirstRow, this.visualListProgress),
    });
  }
}

export type BookshelfSceneDestination =
  'search' | 'discover' | 'settings' | 'bookshelfSettings' | 'bookshelfManagement' | 'downloads';

export interface BookshelfScenePorts {
  isCurrent: (navigation: number) => boolean;
  isInteractive: (navigation: number) => boolean;
  registerMore: (handler: (() => void) | undefined, identity: string, navigation: number) => void;
  registerBack: (handler: (() => boolean) | undefined, identity: string, navigation: number) => void;
  measureContinueCard: (rect: ReaderSurfaceRect | undefined, navigation: number, bookKey: string) => void;
  prepareVisibleBooks: (books: ShelfBook[]) => void;
  openDestination: (destination: BookshelfSceneDestination) => void;
  openBook: (book: ShelfBook) => void;
  openSelection: (book?: ShelfBook) => void;
  openBookInfo: (book: ShelfBook, focus?: BookshelfDetailReturnFocus) => void;
  takeDetailReturnFocus: (navigation: number) => BookshelfDetailReturnFocus | undefined;
  openGroup: (book: ShelfBook, focusTarget?: string) => void;
  checkCatalog: (books: ShelfBook[], automatic: boolean) => void;
  reconcileCatalog: (generation: number) => void;
}

@Component
export struct BookshelfScene {
  @ObjectLink @Watch('updateRows') read: BookshelfReadPresentation;
  @ObjectLink mutations: BookshelfMutationPresentation;
  @Prop @Watch('bindNavigation') navigation: number = 0;
  @Prop @Watch('updateRows') searchIdle: boolean = true;
  @Prop @Watch('updateRows') headerTopSafeInset: number = -1;
  @Prop @Watch('onFeedbackChanged') feedbackEnabled: boolean = true;
  @Prop continueCardSuppressed: boolean = false;
  @Prop @Watch('onReduceMotionChanged') reduceMotion: boolean = false;
  @Prop tapBottomScrollTop: boolean = false;
  @Prop sharedBottomNavigationHeight: number = -1;
  ports: BookshelfScenePorts | undefined;

  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences') @Watch('updateRows')
  private appearance: ReaderNavigationPreferences = defaultNavigationPreferences();
  @StorageProp('readerWindowMetricsRevision') @Watch('reloadBooks') private metricsRevision: number = 0;
  @StorageProp('readerSystemFontScale') @Watch('reloadBooks') private systemFontScale: number = 1;
  @StorageProp('readerMangaPresentationRevision') @Watch('reloadBooks') private mangaRevision: number = 0;
  @StorageLink('readerBookshelfViewMode') @Watch('viewChanged') private mode: string = 'list';
  private readonly viewMotion: BookshelfViewMotionContract = bookshelfViewMotionContract();
  @State private visualListProgress: number = 1;
  @State private gridContentOpacity: number = 0;
  @State private listContentOpacity: number = 1;
  private appliedVisualMode: 'cover' | 'list' = 'list';
  private viewSwitchToken: number = 0;
  private viewSwitchTimer: number = -1;
  @StorageLink('readerBookshelfSourceFilter') private sourceFilter: string = 'all';
  @StorageLink('readerBookshelfContentFilter') private contentFilter: string = 'all';
  @StorageLink('readerBookshelfGroupFilter') private groupFilter: string = 'all';
  @StorageProp('readerBookshelfGroupsRevision') @Watch('onGroupsRevisionChanged') private groupsRevision: number = 0;
  private lastGroupsRevision: number = 0;
  private autoLoadKey: string = '';
  @State private menuOpen: boolean = false;
  @State private filterOpening: ShelfFilterOpening | undefined = undefined;
  private filterGeneration: number = 0;
  @State private pressed: string = '';
  private readonly rowPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.pressed = key; });
  });
  @State private activeBook?: ShelfBook = undefined;
  @State private footerHeight: number = 0;
  @State private topFadeProgress: number = 0;
  @State @Watch('reloadBooks') private viewportWidth: number = 0;
  @State @Watch('reloadBooks') private coverFailures: string[] = BookCoverFailureCache.snapshotUrls();
  private readonly buckets = new ReaderArrayDataSource<ShelfRowBucket>();
  private readonly scroller = new Scroller();
  private mounted = false;
  private readonly instance = ++nextShelfPresentation;
  private boundNavigation = -1;
  private rows: ShelfBook[] | undefined;
  private afterMenu?: () => void = undefined;
  private appliedScrollTop = 0;
  private appliedStartOffset = 0;
  private firstVisibleIndex = 0;
  private scrollRequest: number = 0;
  private pendingScroll: 'none' | 'anchor' | 'top' = 'none';
  private restoredAnchor = false;
  private returnFocus?: BookshelfDetailReturnFocus = undefined;

  aboutToAppear(): void {
    this.mounted = true;
    this.coverFailures = BookCoverFailureCache.snapshotUrls();
    const initialMode: 'cover' | 'list' = this.mode === 'cover' ? 'cover' : 'list';
    this.appliedVisualMode = initialMode;
    this.settleViewSwitch(initialMode);
    this.appliedScrollTop = this.read.scrollTopToken;
    this.appliedStartOffset = this.startOffset();
    this.lastGroupsRevision = this.groupsRevision;
    this.bindNavigation();
    this.updateRows();
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.viewSwitchToken += 1;
    this.clearViewSwitchTimer();
    this.firstVisibleIndex = 0;
    this.cancelPendingScroll();
    this.restoredAnchor = false;
    this.releaseNavigation();
  }

  private lease(navigation: number): string { return `bookshelf-back:${this.instance}:${navigation}`; }

  private releaseNavigation(): void {
    this.rowPress.cancel();
    const navigation = this.boundNavigation;
    if (navigation >= 0) {
      const identity = this.lease(navigation);
      this.ports?.registerMore(undefined, identity, navigation);
      this.ports?.registerBack(undefined, identity, navigation);
    }
    this.boundNavigation = -1;
    this.returnFocus = undefined;
    this.menuOpen = false;
    this.afterMenu = undefined;
  }

  private bindNavigation(): void {
    if (!this.mounted) return;
    this.cancelPendingScroll();
    this.releaseNavigation();
    const navigation = this.navigation, identity = this.lease(navigation);
    this.boundNavigation = navigation;
    this.renewFilterOpening();
    this.ports?.registerMore((): void => this.openMenu(navigation), identity, navigation);
    this.ports?.registerBack((): boolean => {
      if (this.boundNavigation !== navigation || !this.menuOpen) return false;
      this.menuOpen = false;
      return true;
    }, identity, navigation);
  }

  private isExpanded(): boolean {
    this.metricsRevision;
    const width = this.viewportWidth > 0 ? this.viewportWidth : readerWindowMetrics().windowRect.width;
    return readerIsExpandedWidth(width);
  }

  private gridColumnsCount(): number {
    return this.projectionMetrics().bucketColumns;
  }

  private projectionMetrics(): BookshelfProjectionMetrics {
    this.metricsRevision;
    const contentWidth = this.viewportWidth > 0
      ? this.viewportWidth
      : Math.max(240, readerWindowMetrics().windowRect.width - TOK_SPACE_MD * 2);
    return resolveBookshelfProjectionMetrics(contentWidth, this.isExpanded(), this.systemFontScale);
  }

  private syncBuckets(): void {
    if (!this.mounted) return;
    const metrics = this.projectionMetrics();
    const buckets = buildShelfBuckets(this.read.snapshot.books, metrics.bucketColumns, this.navigation,
      metrics.gridCardWidth, this.coverFailures);
    this.buckets.syncRows(buckets, shelfBucketId, shelfBucketChanged);
  }

  private current(navigation: number): boolean {
    return this.mounted && navigation === this.navigation && this.ports?.isCurrent(navigation) === true;
  }
  private interactive(navigation: number): boolean {
    return this.current(navigation) && this.feedbackEnabled && this.ports?.isInteractive(navigation) === true;
  }

  private reloadBooks(): void {
    if (!this.mounted) return;
    const metrics = this.projectionMetrics();
    const regrouped = this.buckets.totalCount() > 0 && this.buckets.getData(0).columns !== metrics.bucketColumns;
    const anchor = this.read.anchorKey;
    this.syncBuckets();
    if (regrouped && anchor !== '' && this.firstVisibleIndex >= this.preambleCount() &&
      this.pendingScroll === 'none' && this.current(this.navigation)) {
      this.restoreScroll(anchor, this.navigation);
    }
  }

  private clearViewSwitchTimer(): void {
    if (this.viewSwitchTimer >= 0) {
      clearTimeout(this.viewSwitchTimer);
      this.viewSwitchTimer = -1;
    }
  }

  private settleViewSwitch(target: 'cover' | 'list'): void {
    this.viewSwitchToken += 1;
    this.clearViewSwitchTimer();
    this.visualListProgress = target === 'list' ? 1 : 0;
    this.gridContentOpacity = target === 'cover' ? 1 : 0;
    this.listContentOpacity = target === 'list' ? 1 : 0;
  }

  private finishViewSwitch(token: number): void {
    if (!this.mounted || token !== this.viewSwitchToken) return;
    this.clearViewSwitchTimer();
  }

  private onReduceMotionChanged(): void {
    if (!this.mounted || !this.reduceMotion || this.viewSwitchTimer < 0) return;
    this.settleViewSwitch(this.appliedVisualMode);
  }

  private viewChanged(): void {
    if (!this.mounted) return;
    const target: 'cover' | 'list' = this.mode === 'cover' ? 'cover' : 'list';
    if (target === this.appliedVisualMode) return;
    this.appliedVisualMode = target;
    this.rowPress.cancel();
    // Keep buckets mounted across list/cover switches so animateTo morphs covers smoothly.
    if (this.read.snapshot.books.length === 0) {
      this.settleViewSwitch(target);
      return;
    }
    this.runViewSwitch(target);
  }

  private runViewSwitch(target: 'cover' | 'list'): void {
    const token = ++this.viewSwitchToken;
    this.clearViewSwitchTimer();
    try {
      const context = this.getUIContext();
      if (this.reduceMotion) {
        this.visualListProgress = target === 'list' ? 1 : 0;
        this.gridContentOpacity = target === 'cover' ? 0.65 : 0;
        this.listContentOpacity = target === 'list' ? 0.65 : 0;
        context.animateTo(readerMotionReducedFadeParam(), (): void => {
          this.gridContentOpacity = target === 'cover' ? 1 : 0;
          this.listContentOpacity = target === 'list' ? 1 : 0;
        });
        return;
      }
      const plan = resolveBookshelfViewSwitchPlan(
        target,
        false,
        this.viewMotion.totalMs,
        this.viewMotion.outgoingDurationMs,
        this.viewMotion.contentIncomingDurationMs,
      );
      this.viewSwitchTimer = setTimeout((): void => { this.finishViewSwitch(token); }, plan.safetyTimeoutMs);
      context.animateTo({ duration: plan.outgoingDurationMs, curve: this.viewMotion.contentCurve }, (): void => {
        if (plan.outgoingTarget === 'grid') this.gridContentOpacity = plan.targetGridOpacity;
        else this.listContentOpacity = plan.targetListOpacity;
      });
      context.animateTo({
        delay: plan.incomingDelayMs,
        duration: plan.incomingDurationMs,
        curve: this.viewMotion.contentCurve,
      }, (): void => {
        if (plan.outgoingTarget === 'grid') this.listContentOpacity = plan.targetListOpacity;
        else this.gridContentOpacity = plan.targetGridOpacity;
      });
      context.animateTo({
        duration: plan.reflowDurationMs,
        curve: this.viewMotion.coverMoveCurve,
        onFinish: (): void => { this.finishViewSwitch(token); },
      }, (): void => {
        this.visualListProgress = plan.targetListProgress;
      });
    } catch (_detached) {
      // A detached or tearing-down UIContext falls back directly to the resting state.
      this.settleViewSwitch(target);
    }
  }

  private filtersOpen(): boolean { return this.filterOpening !== undefined; }

  private onFeedbackChanged(): void {
    this.rowPress.cancel();
  }

  private renewFilterOpening(): void {
    this.rowPress.cancel();
    if (this.filterOpening !== undefined) {
      this.filterOpening = new ShelfFilterOpening(this.navigation, this.filterOpening.generation);
    }
  }

  private setFilters(open: boolean): void {
    if (open === this.filtersOpen()) return;
    this.rowPress.cancel();
    const next = open ? new ShelfFilterOpening(this.navigation, ++this.filterGeneration) : undefined;
    if (this.reduceMotion) { this.filterOpening = next; return; }
    const motion = open ? 'bookshelf.filter.expand' : 'bookshelf.filter.collapse';
    try {
      this.getUIContext().animateTo(readerMotionAnimateParam(motion, false), (): void => { this.filterOpening = next; });
    } catch (_) { this.filterOpening = next; }
  }

  private filterTransition(): TransitionEffect {
    if (this.reduceMotion) return TransitionEffect.OPACITY.animation(readerMotionAnimateParam('bookshelf.filter.expand', true));
    return TransitionEffect.asymmetric(
      TransitionEffect.OPACITY.combine(TransitionEffect.translate({ y: -8 }))
        .animation(readerMotionAnimateParam('bookshelf.filter.expand', false)),
      TransitionEffect.OPACITY.combine(TransitionEffect.translate({ y: -8 }))
        .animation(readerMotionAnimateParam('bookshelf.filter.collapse', false)));
  }

  private filterCurrent(opening: ShelfFilterOpening): boolean {
    return opening.accepts(this.filterOpening, this.boundNavigation) && this.read.snapshot.visualAdmitted &&
      this.interactive(opening.navigation);
  }

  private onGroupsRevisionChanged(): void {
    if (!this.mounted || this.groupsRevision === this.lastGroupsRevision) return;
    this.lastGroupsRevision = this.groupsRevision;
    this.autoLoadKey = '';
    this.read.refreshForFilter();
  }

  private hasActiveFilter(): boolean {
    return this.sourceFilter !== 'all' || this.contentFilter !== 'all' || this.groupFilter !== 'all';
  }

  private groupFilterChoices(): ReaderOptionChoice[] {
    const choices: ReaderOptionChoice[] = [
      { id: 'all', label: '全部分组' },
      { id: 'default', label: '默认' },
    ];
    for (const group of this.read.visibleGroups()) {
      choices.push({ id: group.groupName.trim(), label: group.groupName.trim() });
    }
    return choices;
  }

  private hasMoreBooks(): boolean {
    return this.read.snapshot.offset + this.read.snapshot.books.length < this.read.snapshot.matchedTotal;
  }

  private autoLoadNextPage(navigation: number): void {
    if (!this.current(navigation) || this.read.snapshot.pageLoading || !this.hasMoreBooks() || this.read.failed) return;
    const key = `${this.read.snapshot.revision}:${this.read.snapshot.offset}:${this.read.snapshot.books.length}`;
    if (this.autoLoadKey === key) return;
    this.autoLoadKey = key;
    this.read.page(false);
  }

  private canReset(opening: ShelfFilterOpening): boolean {
    return this.filterCurrent(opening) && this.hasActiveFilter();
  }

  private filterCardContentWidth(): number {
    this.metricsRevision;
    const cardWidth = this.viewportWidth > 0
      ? this.viewportWidth
      : Math.max(240, readerWindowMetrics().windowRect.width - TOK_SPACE_MD * 2);
    return cardWidth - 2 * (12 + TOK_BORDER_W);
  }

  private filterAxisChipsWidth(): number {
    return Math.max(0, searchFilterAxisChipsWidth(this.filterCardContentWidth(), this.systemFontScale));
  }

  private inlineFilterAxis(): boolean {
    return searchFilterAxisInline(
      this.filterCardContentWidth(),
      this.systemFontScale,
      CONTENT_FILTERS,
      SOURCE_FILTERS,
    );
  }

  private nativeChrome(): boolean {
    return isReaderNativeChromeStyle(this.appearance);
  }

  private immersiveTop(): boolean {
    return this.nativeChrome() && this.searchIdle;
  }

  private safeTop(): number {
    this.metricsRevision;
    return this.headerTopSafeInset >= 0 ? this.headerTopSafeInset : readerStableContentSafeTop(readerWindowMetrics());
  }

  private titleTrailingReserve(): number {
    this.metricsRevision;
    return 94 + Math.max(0, readerInteractiveSafeRight(readerWindowMetrics()) - TOK_SPACE_MD);
  }

  private startOffset(): number {
    return this.immersiveTop() ? this.safeTop() : this.read.headerBottom + TOK_SPACE_XS;
  }

  private updateRows(): void {
    if (!this.mounted) return;
    if (!this.read.snapshot.visualAdmitted && this.filtersOpen()) this.setFilters(false);
    const books = this.read.snapshot.books, navigation = this.navigation;
    if (this.rows !== books) {
      this.rows = books;
      this.autoLoadKey = '';
      this.syncBuckets();
    }
    if (!this.current(navigation)) return;
    const startOffset = this.startOffset();
    const startOffsetChanged = this.appliedStartOffset !== startOffset;
    this.appliedStartOffset = startOffset;
    if (this.appliedScrollTop !== this.read.scrollTopToken) {
      this.appliedScrollTop = this.read.scrollTopToken;
      this.resetScrollTop(navigation);
      return;
    }
    this.returnFocus ??= this.ports?.takeDetailReturnFocus(navigation);
    const focus = this.returnFocus;
    const anchor = focus === undefined ? this.read.anchorKey : bookIdentity(focus);
    if ((focus === undefined && this.restoredAnchor) ||
      !books.some((book: ShelfBook): boolean => bookIdentity(book) === anchor)) {
      if (startOffsetChanged && !this.read.headerScrolled && this.pendingScroll !== 'anchor') {
        this.alignTopAfterLayout(navigation);
      }
      return;
    }
    this.restoredAnchor = true;
    this.returnFocus = undefined;
    this.restoreScroll(anchor, navigation, focus);
  }

  private preambleCount(): number {
    return this.read.preambleCount(this.immersiveTop(), this.filtersOpen());
  }

  private restoreScroll(anchor: string, navigation: number, focus?: BookshelfDetailReturnFocus): void {
    this.pendingScroll = 'anchor';
    const request = ++this.scrollRequest;
    try {
      const ui = this.getUIContext();
      ui.postFrameCallback(new ReaderPostLayoutFrame(ui, (): void => {
        if (this.scrollRequest !== request) return;
        this.pendingScroll = 'none';
        if (!this.current(navigation)) return;
        const books = this.read.snapshot.books;
        const index = books.findIndex((book: ShelfBook): boolean => bookIdentity(book) === anchor);
        if (index < 0) return;
        this.scroller.scrollToIndex(this.preambleCount() + Math.floor(index / this.gridColumnsCount()));
        if (focus !== undefined) {
          try { ui.getFocusController().requestFocus(rowId(books[index], navigation, focus.listMore)); }
          catch (_) { /* Focus may wait for List virtualization. */ }
        }
      }));
    } catch (_detached) {
      this.pendingScroll = 'none';
    }
  }

  private resetScrollTop(navigation: number): void {
    this.alignTopAfterLayout(navigation);
    this.firstVisibleIndex = 0;
    this.topFadeProgress = 0;
    this.read.resetScrollPosition();
  }

  private alignTopAfterLayout(navigation: number): void {
    if (this.pendingScroll === 'top') return;
    this.pendingScroll = 'top';
    const request = ++this.scrollRequest;
    try {
      const ui = this.getUIContext();
      ui.postFrameCallback(new ReaderPostLayoutFrame(ui, (): void => {
        if (this.scrollRequest !== request) return;
        this.pendingScroll = 'none';
        if (!this.current(navigation)) return;
        try { this.scroller.scrollEdge(Edge.Top); }
        catch (_detached) { /* A retired viewport has no active native scroller. */ }
      }));
    } catch (_detached) {
      this.pendingScroll = 'none';
    }
  }

  private cancelPendingScroll(): void {
    this.scrollRequest += 1;
    this.pendingScroll = 'none';
  }

  private updateHeaderScrolled(navigation: number): void {
    if (!this.current(navigation) || this.pendingScroll === 'top') return;
    try {
      const y = this.scroller.currentOffset()?.yOffset;
      const startOffset = this.startOffset();
      const next = readerScrollHeaderScrolled(y, startOffset, 4, this.firstVisibleIndex);
      if (this.immersiveTop()) {
        const progress = readerTopFadeProgress(readerScrollDistanceFromTop(y, startOffset));
        if (progress !== this.topFadeProgress) this.topFadeProgress = progress;
      }
      if (next !== this.read.headerScrolled) this.read.headerScrolled = next;
      if (this.firstVisibleIndex === 0 && !this.read.headerScrolled && this.read.anchorKey !== '') this.read.anchorKey = '';
    } catch (_detached) { /* Scroller may detach during route teardown. */ }
  }

  private visibleRows(first: number, last: number, navigation: number): void {
    if (!this.current(navigation)) return;
    const preamble = this.preambleCount();
    const cols = this.gridColumnsCount();
    const bookFirst = Math.max(0, (first - preamble) * cols);
    const bookLast = Math.max(bookFirst, (last - preamble + 1) * cols - 1);
    const book = this.read.snapshot.books[bookFirst];
    if (this.pendingScroll !== 'top') {
      this.firstVisibleIndex = first;
      this.updateHeaderScrolled(navigation);
      if (first >= preamble && book !== undefined) this.read.anchorKey = bookIdentity(book);
    }
    this.ports?.prepareVisibleBooks(this.read.snapshot.books.slice(bookFirst, bookLast + 1));
    if (last >= preamble + this.buckets.totalCount() - 2 && this.read.snapshot.books.length > 0) {
      this.autoLoadNextPage(navigation);
    }
  }

  private recordCoverFailure(coverUrl: string): void {
    if (coverUrl.length === 0) return;
    BookCoverFailureCache.recordFailure(coverUrl);
    this.coverFailures = rememberBookCoverFailure(this.coverFailures, coverUrl);
  }

  private openShelfRow(member: ShelfBook, more: boolean): void {
    if (more) {
      this.rowPress.cancel();
      if (this.pressed !== '') this.pressed = '';
    }
    if (!this.interactive(this.navigation)) return;
    const book = currentShelfBook(this.read.snapshot.books, member);
    if (book === undefined) return;
    if (more) this.openMenu(this.navigation, book);
    else this.ports?.openBook(book);
  }

  private openMenu(navigation: number, book?: ShelfBook): void {
    if (!this.interactive(navigation) || this.afterMenu !== undefined) return;
    this.activeBook = book;
    this.menuOpen = true;
  }
  private shelfMenuItems(navigation: number): ReaderMenuActionView[] {
    const prefix = this.lease(navigation) + '::';
    if (this.activeBook !== undefined) return [
      new ReaderMenuActionView(prefix + 'multi-select', '批量管理', true, readerUiSymbol('check')),
      new ReaderMenuActionView(prefix + 'book-info', '书籍详情', true, readerUiSymbol('info')),
      new ReaderMenuActionView(prefix + 'edit-group', '编辑分组', true, readerUiSymbol('folder')),
      new ReaderMenuActionView(prefix + 'remove', '移出书架', true, readerUiSymbol('trash'), '移出书架', '', '', '', 'danger'),
    ];
    return [
      new ReaderMenuActionView(prefix + 'selection', '批量管理', this.read.snapshot.books.length > 0, readerUiSymbol('check')),
      new ReaderMenuActionView(prefix + 'import', '本地导入', true, readerUiSymbol('import')),
      new ReaderMenuActionView(prefix + 'refresh', this.read.catalogSnapshot.manualRunning ?
        `检查更新 ${this.read.catalogSnapshot.done}/${this.read.catalogSnapshot.total}` : '检查更新',
        this.read.canCheckUpdates() && !this.read.catalogSnapshot.manualRunning && !this.read.catalogSnapshot.reconciling,
        readerUiSymbol('refresh')),
      new ReaderMenuActionView(prefix + 'downloads', '下载管理', true, readerUiSymbol('download')),
      new ReaderMenuActionView(prefix + 'bookshelfSettings', '书架设置', true, readerUiSymbol('settings')),
      new ReaderMenuActionView(prefix + 'bookshelfManagement', '书架数据管理', true, readerUiSymbol('folder')),
    ];
  }
  private chooseShelfAction(action: string, navigation: number): void {
    const prefix = this.lease(navigation) + '::';
    if (!this.interactive(navigation) || !this.menuOpen || !action.startsWith(prefix)) return;
    action = action.slice(prefix.length);
    const book = this.activeBook;
    this.menuOpen = false;
    this.afterMenu = (): void => {
      if (navigation !== this.boundNavigation || !this.interactive(navigation)) return;
      if (action === 'selection' || action === 'multi-select') this.ports?.openSelection(book);
      else if (action === 'book-info' && book !== undefined)
        this.ports?.openBookInfo(book, { sourceId: book.sourceId, bookId: book.bookId, listMore: this.mode !== 'cover' });
      else if (action === 'edit-group' && book !== undefined) this.ports?.openGroup(book);
      else if (action === 'remove' && book !== undefined) this.mutations.requestSingleRemoval(book);
      else if (action === 'import') this.mutations.openImport();
      else if (action === 'refresh') this.ports?.checkCatalog(this.read.snapshot.books, false);
      else if (action === 'bookshelfSettings' || action === 'bookshelfManagement' || action === 'downloads')
        this.ports?.openDestination(action);
    };
  }
  private handleDrop(event: DragEvent, navigation: number): void {
    event.dragBehavior = DragBehavior.COPY;
    if (this.reduceMotion) event.useCustomDropAnimation = true;
    let accepted = false;
    if (!event.isRemote() && this.interactive(navigation)) {
      let drop: BookshelfFileDrop = { uris: [], failure: 'noLocalFile' };
      try { drop = readBookshelfFileDrop(event.getData().getRecords()); }
      catch (_) { /* Use the scoped unreadable-file result. */ }
      accepted = this.mutations.importDroppedFiles(drop, navigation);
    }
    event.setResult(accepted ? DragResult.DRAG_SUCCESSFUL : DragResult.DRAG_FAILED);
  }

  private continueButtonHeight(): number {
    return readerScaledControlHeight(36, TYPE_SHELF_ACTION.lineHeightFp ?? 16, this.systemFontScale);
  }

  private continueButtonRegion(): Rectangle {
    const bounds = readerExpandedVerticalTouchBounds(this.continueButtonHeight());
    return { x: 0, y: bounds.y, width: '100%', height: bounds.height };
  }

  @Builder
  private continueButton() {
    Stack({ alignContent: Alignment.Center }) {
      Button({ type: ButtonType.Capsule, stateEffect: false }) {
        Text('阅读')
          .fontFamily(TYPE_SHELF_ACTION.fontFamily)
          .fontWeight(TYPE_SHELF_ACTION.fontWeight)
          .fontSize(TYPE_SHELF_ACTION.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_SHELF_ACTION.lineHeightFp, TYPE_SHELF_ACTION.fontSizeFp))
          .letterSpacing(TYPE_SHELF_ACTION.letterSpacingFp as number)
          .maxLines(2)
          .textOverflow({ overflow: TextOverflow.Ellipsis }).textAlign(TextAlign.Center)
          .fontColor(readerAppColor('TOK_ON_PRIMARY', this.scheme));
      }.constraintSize({ minWidth: 64 })
        .height(this.continueButtonHeight())
        .responseRegion(this.continueButtonRegion())
        .padding({ left: 8, right: 8 })
        .enabled(!this.continueCardSuppressed)
        .hitTestBehavior(this.interactive(this.navigation) && !this.continueCardSuppressed ? HitTestMode.Default : HitTestMode.None)
        .attributeModifier(new ReaderPressFeedback(readerAppColor('app.action.fill', this.scheme),
          this.scheme, 18, 18, this.interactive(this.navigation) && !this.continueCardSuppressed,
          this.pressed === 'continue', false))
        .scale(readerPressScale(this.pressed === 'continue', this.reduceMotion))
        .opacity(readerPressOpacity(this.pressed === 'continue', this.reduceMotion))
        .onTouch((event: TouchEvent): void => {
          this.rowPress.observe(event, 'continue', this.interactive(this.navigation) && !this.continueCardSuppressed);
        })
        .onClick((): void => {
          if (this.interactive(this.navigation) && !this.continueCardSuppressed && this.read.snapshot.continueReading !== undefined) {
            this.ports?.openBook(this.read.snapshot.continueReading);
          }
        });
    }.constraintSize({ minHeight: 44 }).hitTestBehavior(HitTestMode.Transparent);
  }

  @Builder
  private continueCard() {
    Column({ space: 6 }) {
      Text('继续阅读')
        .fontFamily(TYPE_SHELF_CONTINUE_LABEL.fontFamily)
        .fontWeight(TYPE_SHELF_CONTINUE_LABEL.fontWeight)
        .fontSize(TYPE_SHELF_CONTINUE_LABEL.fontSizeFp)
        .lineHeight(readerLineHeightFp(TYPE_SHELF_CONTINUE_LABEL.lineHeightFp, TYPE_SHELF_CONTINUE_LABEL.fontSizeFp))
        .fontColor(readerAppColor('TOK_MUTED', this.scheme));
      Row({ space: 14 }) {
        Column({ space: 8 }) {
          BookshelfBookCover({
            book: this.read.snapshot.continueReading!,
            coverWidth: 56,
            coverHeight: 78,
            cornerRadius: 6,
            coverFailed: this.coverFailures.includes(bookCoverDisplayUrl(resolveEffectiveCover(
              this.read.snapshot.continueReading!.sourceId,
              this.read.snapshot.continueReading!.coverUrl,
              this.read.snapshot.continueReading!.customCoverUrl,
              this.read.snapshot.continueReading!.customCoverSourceId,
              this.read.snapshot.continueReading!.effectiveCoverUrl,
              this.read.snapshot.continueReading!.effectiveCoverSourceId,
            ).effectiveCoverUrl) ?? ''),
            onCoverError: (coverUrl: string): void => this.recordCoverFailure(coverUrl),
          });
          if (this.systemFontScale >= 1.6) { this.continueButton(); }
        }
        Column({ space: 2 }) {
          Text(this.read.snapshot.continueReading!.title)
            .width('100%')
            .fontFamily(TYPE_SHELF_CONTINUE_TITLE.fontFamily)
            .fontWeight(TYPE_SHELF_CONTINUE_TITLE.fontWeight)
            .fontSize(TYPE_SHELF_CONTINUE_TITLE.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_SHELF_CONTINUE_TITLE.lineHeightFp, TYPE_SHELF_CONTINUE_TITLE.fontSizeFp))
            .fontColor(readerAppColor('TOK_INK', this.scheme))
            .maxLines(this.systemFontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis });
          Text(this.read.snapshot.continueReading!.author.trim().length > 0 ? this.read.snapshot.continueReading!.author : '未知作者')
            .width('100%')
            .fontFamily(TYPE_SHELF_CONTINUE_AUTHOR.fontFamily)
            .fontWeight(TYPE_SHELF_CONTINUE_AUTHOR.fontWeight)
            .fontSize(TYPE_SHELF_CONTINUE_AUTHOR.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_SHELF_CONTINUE_AUTHOR.lineHeightFp, TYPE_SHELF_CONTINUE_AUTHOR.fontSizeFp))
            .fontColor(readerAppColor('TOK_MUTED', this.scheme))
            .maxLines(this.systemFontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis });
          Text(shelfReadingPosition(this.read.snapshot.continueReading!))
            .width('100%')
            .fontFamily(TYPE_SHELF_CONTINUE_AUTHOR.fontFamily)
            .fontWeight(TYPE_SHELF_CONTINUE_AUTHOR.fontWeight)
            .fontSize(TYPE_SHELF_CONTINUE_AUTHOR.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_SHELF_CONTINUE_AUTHOR.lineHeightFp, TYPE_SHELF_CONTINUE_AUTHOR.fontSizeFp))
            .fontColor(readerAppColor('TOK_MUTED', this.scheme))
            .maxLines(this.systemFontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis });
          Row({ space: 8 }) {
            Progress({ value: shelfProgressPercent(this.read.snapshot.continueReading!), total: 100, type: ProgressType.Linear })
              .layoutWeight(1).height(4)
              .color(readerAppColor('TOK_PRIMARY_DARK', this.scheme))
              .backgroundColor(readerAppColor('TOK_FIELD_SURFACE', this.scheme))
              .style({ strokeWidth: 4, strokeRadius: 2, enableSmoothEffect: false })
              .hitTestBehavior(HitTestMode.None);
            Text(ShelfBookPresentation.listProgress(this.read.snapshot.continueReading!))
              .fontFamily(TYPE_SHELF_LIST_STATUS.fontFamily)
              .fontWeight(FontWeight.Medium)
              .fontSize(TYPE_SHELF_LIST_STATUS.fontSizeFp)
              .lineHeight(readerLineHeightFp(TYPE_SHELF_LIST_STATUS.lineHeightFp, TYPE_SHELF_LIST_STATUS.fontSizeFp))
              .fontFeature('"tnum" 1')
              .fontColor(readerAppColor('TOK_PRIMARY_DARK', this.scheme))
              .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
          }.width('100%').alignItems(VerticalAlign.Center).margin({ top: 2 });
        }.layoutWeight(1).alignItems(HorizontalAlign.Start);
        if (this.systemFontScale < 1.6) { this.continueButton(); }
      }.id('reader.bookshelf.continue-card:' + this.navigation.toString() + ':' + bookIdentity(this.read.snapshot.continueReading!))
        .width('100%').padding(14)
        .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
        .borderRadius(16)
        .shadow(readerSurfaceElevation('card', this.scheme))
        .opacity(this.continueCardSuppressed ? 0 : 1)
        .onAreaChange((_old: Area, area: Area): void => {
          if (!this.current(this.navigation) || this.read.snapshot.continueReading === undefined) return;
          const rect: ReaderSurfaceRect = { x: readerPageAreaLength(area.globalPosition.x), y: readerPageAreaLength(area.globalPosition.y),
            width: readerPageAreaLength(area.width), height: readerPageAreaLength(area.height) };
          this.ports?.measureContinueCard(rect, this.navigation, bookIdentity(this.read.snapshot.continueReading));
        });
    }.width('100%').alignItems(HorizontalAlign.Start).margin({ bottom: 6 })
      .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
        ? { role: 'scroll-content', id: 'shelf-continue-card', scope: 'bookshelf', active: !this.read.headerScrolled,
          expectedContentGapVp: TOK_SPACE_XS } as LayoutInvariantTag : undefined);
  }

  @Builder
  private filterCard(opening: ShelfFilterOpening) {
    Column({ space: 10 }) {
      Row() {
        Text('筛选条件')
          .fontFamily(TYPE_CARD_SECTION_HEADING.fontFamily)
          .fontWeight(TYPE_CARD_SECTION_HEADING.fontWeight)
          .fontSize(TYPE_CARD_SECTION_HEADING.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_CARD_SECTION_HEADING.lineHeightFp, TYPE_CARD_SECTION_HEADING.fontSizeFp))
          .fontColor(readerAppColor('TOK_INK', this.scheme))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
        Blank();
        Button({ type: ButtonType.Normal, stateEffect: false }) {
          Text('重置')
            .fontFamily(TYPE_SHELF_FILTER_LABEL.fontFamily)
            .fontWeight(TYPE_SHELF_FILTER_LABEL.fontWeight)
            .fontSize(TYPE_SHELF_FILTER_LABEL.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_SHELF_FILTER_LABEL.lineHeightFp, TYPE_SHELF_FILTER_LABEL.fontSizeFp))
            .fontColor(readerAppColor('TOK_PRIMARY_DARK', this.scheme));
        }.padding({ left: 8, right: 8 }).constraintSize({ minWidth: 44, minHeight: 32 })
          .responseRegion(readerUnionTouchRegion('100%', 32))
          .enabled(this.hasActiveFilter())
          .hitTestBehavior(this.filterCurrent(opening) ? HitTestMode.Default : HitTestMode.None)
          .accessibilityLevel(this.filterCurrent(opening) ? 'auto' : 'no-hide-descendants')
          .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.scheme, 16, 16,
            this.hasActiveFilter() && this.filterCurrent(opening), this.pressed === 'reset', false))
          .scale(readerPressScale(this.pressed === 'reset', this.reduceMotion))
          .opacity(readerPressOpacity(this.pressed === 'reset', this.reduceMotion, this.hasActiveFilter() ? 1 : 0.45))
          .onTouch((event: TouchEvent): void => {
            if (this.filterCurrent(opening)) this.rowPress.observe(event, 'reset', this.hasActiveFilter());
          })
          .onClick((): void => {
            if (!this.canReset(opening)) return;
            this.sourceFilter = 'all';
            this.contentFilter = 'all';
            this.groupFilter = 'all';
            this.autoLoadKey = '';
            this.read.refreshForFilter();
          });
      }.width('100%').alignItems(VerticalAlign.Center);

      this.filterAxisRow({ axis: 'content', opening, inline: this.inlineFilterAxis() });
      this.filterAxisRow({ axis: 'source', opening, inline: this.inlineFilterAxis() });
      if (this.read.visibleGroups().length > 0) {
        this.filterAxisRow({ axis: 'group', opening, inline: false });
      }
    }
    .width('100%')
    .padding(12)
    .margin({ bottom: 6 })
    .hitTestBehavior(this.filterCurrent(opening) ? HitTestMode.Default : HitTestMode.None)
    .accessibilityLevel(this.filterCurrent(opening) ? 'auto' : 'no-hide-descendants')
    .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
    .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
    .borderRadius(14);
  }

  @Builder
  private shelfContent() {
    Column() {
      List({ scroller: this.scroller, space: 0 }) {
        if (this.immersiveTop()) {
          ListItem() {
            ReaderTabLargeTitle({ title: '书架', scheme: this.scheme, trailingReserve: this.titleTrailingReserve() });
          }
        }
        if (this.read.snapshot.continueReading !== undefined) {
          ListItem() { this.continueCard(); }
        }
        if (this.read.snapshot.visualAdmitted) {
          ListItem() {
            Row({ space: SHELF_SECTION_BUTTON_GAP }) {
              Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center,
                space: { main: LengthMetrics.vp(6), cross: LengthMetrics.vp(2) } }) {
                Text('我的书架')
                  .fontFamily(TYPE_APP_SECTION_LABEL.fontFamily)
                  .fontWeight(FontWeight.Bold)
                  .fontSize(TYPE_APP_SECTION_LABEL.fontSizeFp)
                  .lineHeight(readerLineHeightFp(TYPE_APP_SECTION_LABEL.lineHeightFp, TYPE_APP_SECTION_LABEL.fontSizeFp))
                  .fontColor(readerAppColor('TOK_INK', this.scheme))
                  .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
                Text(`${this.read.snapshot.matchedTotal} 本`)
                  .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily)
                  .fontWeight(FontWeight.Regular)
                  .fontSize(12).lineHeight('16fp')
                  .fontFeature('"tnum" 1')
                  .fontColor(readerAppColor('TOK_MUTED', this.scheme))
                  .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
              }.layoutWeight(1).constraintSize({ minWidth: 0 });
              BookshelfModeControls({ navigation: this.navigation, idPrefix: 'reader-bookshelf-view', compactToolbar: true,
                allowed: (generation: number): boolean => this.interactive(generation) });
              Stack({ alignContent: Alignment.Center }) {
                ReaderIconButton({ specId: 'shelf-section',
                  symbol: readerUiSymbol('filter'),
                  focusId: 'reader-bookshelf-filter-toggle',
                  accessibilityLabel: '筛选',
                  actionEnabled: true,
                  interactive: this.interactive(this.navigation),
                  scheme: this.scheme,
                  selectionState: this.filterOpening !== undefined ? 'selected' : 'none',
                  onTap: (): void => { if (this.interactive(this.navigation)) this.setFilters(!this.filtersOpen()); } });
                Row().width(6).height(6).borderRadius(3)
                  .position({
                    x: BOOKSHELF_VIEW_SEGMENT_TARGET_SIZE - BOOKSHELF_VIEW_SEGMENT_PADDING - 5 - 6,
                    y: BOOKSHELF_VIEW_SEGMENT_PADDING + 5,
                  })
                  .backgroundColor(readerAppColor('TOK_ACCENT', this.scheme))
                  .opacity(this.hasActiveFilter() ? 1 : 0)
                  .accessibilityLevel('no').hitTestBehavior(HitTestMode.None);
              }.width(BOOKSHELF_VIEW_SEGMENT_TARGET_SIZE).height(BOOKSHELF_VIEW_SEGMENT_TARGET_SIZE)
                .hitTestBehavior(HitTestMode.Transparent);
            }.width('100%').alignItems(VerticalAlign.Center).padding({ bottom: 8 })
              .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' &&
                READER_LAYOUT_DEBUG_BUILD && this.read.snapshot.continueReading === undefined
                ? { role: 'scroll-content', id: 'shelf-first-content', scope: 'bookshelf', active: !this.read.headerScrolled,
                  expectedContentGapVp: TOK_SPACE_XS } as LayoutInvariantTag : undefined);
          }
        }
        if (this.read.snapshot.visualAdmitted && this.filterOpening !== undefined) {
          ForEach([this.filterOpening], (opening: ShelfFilterOpening): void => {
            ListItem() { this.filterCard(opening); }.transition(this.filterTransition());
          }, (opening: ShelfFilterOpening): string => String(opening.generation));
        }
        ListItem() { this.recovery(); }
        if (this.read.snapshot.books.length > 0) {
          LazyForEach(this.buckets, (bucket: ShelfRowBucket): void => {
            ListItem() {
              BookshelfProjectionRow({
                bucket,
                metrics: this.projectionMetrics(),
                mode: this.mode,
                visualListProgress: this.visualListProgress,
                gridContentOpacity: this.gridContentOpacity,
                listContentOpacity: this.listContentOpacity,
                scheme: this.scheme,
                appearance: this.appearance,
                navigation: this.navigation,
                feedbackEnabled: this.feedbackEnabled,
                pressedKey: this.pressed,
                reduceMotion: this.reduceMotion,
                coverFailures: this.coverFailures,
                onCoverError: (coverUrl: string): void => this.recordCoverFailure(coverUrl),
                onRowTouch: (event: TouchEvent, target: ShelfBook): void => {
                  this.rowPress.observe(event, bookIdentity(target), this.interactive(this.navigation));
                },
                onOpenBook: (target: ShelfBook): void => this.openShelfRow(target, false),
                onOpenMenu: (target: ShelfBook): void => this.openShelfRow(target, true),
              });
            }
          }, (bucket: ShelfRowBucket): string => this.buckets.renderKey(bucket));
        } else {
          ListItem() {
            ReaderPageState({ padded: false, title: this.read.failed ? '书架载入失败' :
              this.read.snapshot.coreEmpty ? '书架还没有书籍' : this.read.snapshot.visualAdmitted ? '没有符合条件的书籍' : '',
              loading: !this.read.snapshot.visualAdmitted && !this.read.snapshot.coreEmpty && !this.read.failed,
              actionLabel: this.read.failed ? '重试' : this.read.snapshot.coreEmpty ? '搜索书籍' :
                this.read.snapshot.visualAdmitted ? '重置筛选' : '',
              actionFocusId: this.read.snapshot.coreEmpty ?
                (this.immersiveTop() ? 'reader-bookshelf-empty-search' : 'reader-bookshelf-search-entry') : '',
              secondaryActionLabel: this.read.snapshot.coreEmpty ? '本地导入' : '',
              onAction: (): void => {
                if (!this.interactive(this.navigation)) return;
                if (this.read.failed) this.read.refresh();
                else if (this.read.snapshot.coreEmpty) this.ports?.openDestination('search');
                else {
                  this.sourceFilter = 'all';
                  this.contentFilter = 'all';
                  this.groupFilter = 'all';
                  this.autoLoadKey = '';
                  this.setFilters(false);
                  this.read.refreshForFilter();
                }
              },
              onSecondaryAction: (): void => { if (this.interactive(this.navigation)) this.mutations.openImport(); } }).padding({ top: 24, bottom: 24 });
          }
        }
        if (this.read.snapshot.books.length > 0 &&
          (this.read.snapshot.offset > 0 || this.hasMoreBooks())) {
          ListItem() {
            Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center,
              space: { main: LengthMetrics.vp(TOK_SPACE_SM), cross: LengthMetrics.vp(TOK_SPACE_SM) } }) {
              if (this.read.snapshot.offset > 0) {
                this.pageAction({ previous: true });
              }
              if (this.read.snapshot.pageLoading) {
                ReaderPageState({ variant: 'inline', padded: false, loading: true, message: '正在加载更多…' });
              } else if (this.hasMoreBooks()) {
                this.pageAction({ previous: false });
              }
            }.padding({ top: 10 });
          }
        }
      }.id('reader.bookshelf.viewport:0')
        .width('100%').layoutWeight(1)
        .contentStartOffset(this.startOffset())
        .contentEndOffset(this.footerHeight + TOK_SPACE_XS)
        .maintainVisibleContentPosition(this.nativeChrome())
        .scrollBar(BarState.Off)
        .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' &&
          READER_LAYOUT_DEBUG_BUILD && this.read.snapshot.continueReading === undefined && !this.read.snapshot.visualAdmitted
          ? { role: 'scroll-content', id: 'shelf-first-content', scope: 'bookshelf', active: !this.read.headerScrolled,
            expectedContentGapVp: TOK_SPACE_XS } as LayoutInvariantTag : undefined)
        .onAreaChange((_old: Area, area: Area): void => {
          const w = readerPageAreaLength(area.width);
          if (w > 0 && Math.abs(w - this.viewportWidth) >= 0.5) this.viewportWidth = w;
        })
        .onDidScroll((): void => this.updateHeaderScrolled(this.navigation))
        .onWillStartDragging((): void => this.cancelPendingScroll())
        .onWillScroll((_offset: number, _state: ScrollState, source: ScrollSource): void => {
          if (source === ScrollSource.DRAG || source === ScrollSource.FLING || source === ScrollSource.OTHER_USER_INPUT ||
            source === ScrollSource.SCROLL_BAR || source === ScrollSource.SCROLL_BAR_FLING) this.cancelPendingScroll();
        })
        .onScrollStart((): void => this.rowPress.cancel())
        .onScrollIndex((first: number, last: number): void => this.visibleRows(first, last, this.navigation))
        .onReachEnd((): void => this.autoLoadNextPage(this.navigation))
        .onScrollStop((): void => this.updateHeaderScrolled(this.navigation));
    }.width('100%').height('100%').alignItems(HorizontalAlign.Start)
      .padding({ left: TOK_SPACE_MD, right: TOK_SPACE_MD })
      .hitTestBehavior(this.feedbackEnabled ? HitTestMode.Default : HitTestMode.None)
      .accessibilityLevel(this.feedbackEnabled ? 'auto' : 'no-hide-descendants')
      .allowDrop(this.feedbackEnabled ? bookshelfFileDropTypes() : null)
      .onDrop((event: DragEvent): void => this.handleDrop(event, this.navigation));
  }

  @Builder
  private recovery() {
    ReaderRecoveryNotice({ view: this.mutations.recovery(), busy: this.mutations.snapshot.reconcileBusy,
      secondaryActionLabel: !this.mutations.canContinueRemoval() ? '' :
        this.mutations.snapshot.removalMutation?.confirmation === 'confirmed' ? '完成原删除清理' : '继续原删除操作',
      onSecondaryAction: (generation: number): void => {
        if (this.interactive(this.navigation)) void this.mutations.continueRemoval(generation);
      },
      onReconcile: (generation: number): void => {
        if (this.interactive(this.navigation)) void this.mutations.reconcile(generation);
      } });
    if (this.feedbackEnabled && this.read.catalogSnapshot.facts?.canRetry === true) {
      ReaderRecoveryNotice({ view: readerRecoveryView(undefined, this.read.catalogSnapshot.facts), actionLabel: '刷新书架',
        busy: this.read.catalogSnapshot.reconciling,
        onReconcile: (generation: number): void => {
          if (this.interactive(this.navigation)) this.ports?.reconcileCatalog(generation);
        } });
    }
    ReaderRecoveryNotice({ view: this.read.recovery(), actionLabel: '重试',
      onReconcile: (generation: number): void => { if (this.interactive(this.navigation)) this.read.retry(generation); } });
  }

  @Builder
  private filterAxisLabel($$: BookshelfFilterAxisParams) {
    Text($$.axis === 'content' ? '类型' : $$.axis === 'group' ? '分组' : '来源')
      .fontFamily(TYPE_SHELF_FILTER_LABEL.fontFamily).fontWeight(FontWeight.Medium)
      .fontSize(TYPE_SHELF_FILTER_LABEL.fontSizeFp)
      .lineHeight(readerLineHeightFp(TYPE_SHELF_FILTER_LABEL.lineHeightFp, TYPE_SHELF_FILTER_LABEL.fontSizeFp))
      .fontColor(readerAppColor('TOK_MUTED', this.scheme))
      .width($$.inline ? optionFilterAxisLabelWidth(this.systemFontScale) : undefined);
  }

  @Builder
  private filterAxisRow($$: BookshelfFilterAxisParams) {
    if ($$.inline) {
      Row({ space: OPTION_FILTER_AXIS_GAP }) {
        this.filterAxisLabel($$);
        Column() {
          this.filter($$);
        }.layoutWeight(1).alignItems(HorizontalAlign.Start);
      }.width('100%').alignItems(VerticalAlign.Center);
    } else {
      Column({ space: 6 }) {
        this.filterAxisLabel($$);
        this.filter($$);
      }.width('100%').alignItems(HorizontalAlign.Start);
    }
  }

  @Builder
  private filter($$: BookshelfFilterAxisParams) {
    ReaderOptionGroup({
      variant: 'chips',
      compact: true,
      surfaceContext: 'card',
      actionEnabled: true,
      scrollPress: this.rowPress,
      scrollPressedKey: this.pressed,
      choices: $$.axis === 'source' ? SOURCE_FILTERS : $$.axis === 'group' ? this.groupFilterChoices() : CONTENT_FILTERS,
      selectedId: $$.axis === 'source' ? this.sourceFilter : $$.axis === 'group' ? this.groupFilter : this.contentFilter,
      availableWidth: $$.inline ? this.filterAxisChipsWidth() : this.filterCardContentWidth(),
      idPrefix: `reader-bookshelf-filter-${$$.axis}`,
      groupAccessibilityLabel: $$.axis === 'source' ? '书籍来源' : $$.axis === 'group' ? '书籍分组' : '书籍类型',
      onSelect: (value: string): void => {
        if (!this.filterCurrent($$.opening)) return;
        if ($$.axis === 'source') this.sourceFilter = value;
        else if ($$.axis === 'group') this.groupFilter = value;
        else this.contentFilter = value;
        this.autoLoadKey = '';
        this.read.refreshForFilter();
      },
    });
  }

  @Builder
  private pageAction($$: BookshelfPageActionParams) {
    ReaderButton({ specId: 'source-action', label: $$.previous ? '上一页' : '加载更多', scheme: this.scheme,
      actionEnabled: !this.read.snapshot.pageLoading && ($$.previous ? this.read.snapshot.offset > 0 : this.hasMoreBooks()),
      onAction: (): void => { if (this.interactive(this.navigation)) this.read.page($$.previous); } });
  }

  @Builder
  private menuSheetHeader() {
    ReaderBoundedSurfaceHeader({
      specId: 'bookshelf-book-action',
      title: this.activeBook?.title ?? '书架操作',
      showCloseButton: true,
      onClose: (): void => { this.menuOpen = false; },
    });
  }

  @Builder
  private menuSheetContent() {
    Column() {
      ReaderActionMenuSurface({ variant: 'bookshelf', actions: this.shelfMenuItems(this.boundNavigation),
        actionIdPrefix: this.activeBook === undefined ? 'reader-bookshelf-more-action-' : 'reader-bookshelf-book-action-',
        onAction: (action: string): void => this.chooseShelfAction(action, this.boundNavigation) });
    }.width('100%').padding({
      left: resolveSheetSpec('bookshelf-book-action').horizontalInset,
      right: resolveSheetSpec('bookshelf-book-action').horizontalInset,
    });
  }

  @Builder
  private menuSheetBoundedSurface() {
    ReaderBoundedSurface({
      specId: 'bookshelf-book-action',
      header: (): void => { this.menuSheetHeader(); },
      actions: (): void => { this.menuSheetContent(); },
    });
  }

  @Builder
  private shelfBody() {
    ReaderImmersiveTopContent({ immersiveEnabled: this.immersiveTop(), safeTop: this.safeTop(),
      progress: this.topFadeProgress, scheme: this.scheme, effects: isReaderRealtimeBlurEnabled(this.appearance),
      content: (): void => { this.shelfContent(); } });
  }

  build() {
    Stack() {
      MainTabShell({
        activeTab: 'bookshelf', headerKind: 'floating', headerVisible: false,
        navigationGeneration: this.navigation,
        sharedBottomNavigationHeight: this.sharedBottomNavigationHeight,
        onFooterHeightChange: (height: number): void => { if (this.mounted) this.footerHeight = height; },
        onMainTab: (tab: string, navigation?: number): void => {
          if ((tab === 'discover' || tab === 'settings') && this.interactive(navigation ?? this.navigation))
            this.ports?.openDestination(tab);
        },
        onCurrentTabTap: (_tab: string, navigation?: number): void => {
          const currentNavigation = navigation ?? this.navigation;
          if (this.interactive(currentNavigation)) this.resetScrollTop(currentNavigation);
        },
        content: (): void => { this.shelfBody(); },
      });
      ReaderBottomSheet({ visible: this.menuOpen, specId: 'bookshelf-book-action',
        surfaceWidth: resolveSheetSpec('bookshelf-book-action').maxWidth, scheme: this.scheme,
        reduceMotion: this.reduceMotion, drainPendingClose: true, hostTransientToast: true,
        nativeId: this.activeBook === undefined ? 'reader-bookshelf-more-sheet' : 'reader-bookshelf-book-action-sheet',
        onRequestClose: (): void => { this.menuOpen = false; },
        onClosed: (): void => {
          const action = this.afterMenu;
          this.afterMenu = undefined;
          action?.();
        },
        content: (): void => { this.menuSheetBoundedSurface(); } });
    }.width('100%').height('100%');
  }
}

@Component
export struct BookshelfModeControls {
  @Prop @Watch('load') navigation: number = 0;
  @Prop idPrefix: string = '';
  @Prop compactToolbar: boolean = false;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @StorageLink('readerBookshelfViewMode') private mode: string = 'list';
  @State private status: BookshelfViewModeSnapshot = { canonical: undefined };
  allowed: (generation: number) => boolean = (_generation: number): boolean => false;
  private mounted = false;
  private requestRevision: number = 0;
  private readonly modes = BookshelfViewModeHost.instance;

  aboutToAppear(): void { this.mounted = true; this.load(); }
  aboutToDisappear(): void { this.mounted = false; }
  private current(generation: number): boolean { return this.mounted && generation === this.navigation; }
  private load(): void {
    const generation = this.navigation;
    const revision = ++this.requestRevision;
    if (this.current(generation)) this.project(this.modes.load((): boolean => this.current(generation)), generation, revision);
  }
  private project(request: Promise<BookshelfViewModeSnapshot | undefined>, generation: number, revision: number,
    fallbackMode?: string): void {
    void request.then((result: BookshelfViewModeSnapshot | undefined): void => {
      if (!this.current(generation) || revision !== this.requestRevision) return;
      if (result === undefined) {
        if (fallbackMode !== undefined) this.mode = this.status.canonical ?? fallbackMode;
        return;
      }
      this.status = result;
      if (result.canonical !== undefined) this.mode = result.canonical;
      else if (fallbackMode !== undefined) this.mode = fallbackMode;
    }).catch((): void => {
      if (fallbackMode !== undefined && this.current(generation) && revision === this.requestRevision) {
        this.mode = this.status.canonical ?? fallbackMode;
      }
    });
  }
  private selectMode(value: string, generation: number): void {
    const current = (): boolean => this.current(generation) && this.allowed(generation);
    if (!current() || (value !== 'cover' && value !== 'list')) return;
    if (value === this.mode && this.status.receipt?.receipt.confirmation !== 'unknown') return;
    const previousMode = this.mode;
    if (this.status.receipt?.receipt.confirmation !== 'unknown') this.mode = value;
    const revision = ++this.requestRevision;
    this.project(this.modes.save(value, current), generation, revision, previousMode);
  }
  private modeIcon(target: 'cover' | 'list'): Resource {
    return readerUiSymbol(target === 'cover' ? 'grid' : 'list');
  }
  private segmentHitLimits(index: number): ReaderAdjacentSegmentHitConstraints {
    return resolveAdjacentIconSegmentHitConstraints(
      2,
      index,
      BOOKSHELF_VIEW_SEGMENT_PADDING,
      BOOKSHELF_VIEW_SEGMENT_GAP,
      0,
      SHELF_SECTION_BUTTON_GAP,
    );
  }

  @Builder
  private toolbarSegments() {
    Stack({ alignContent: Alignment.Center }) {
      Row().width('100%').height(READER_SHELF_SECTION_CONTROL_SIZE).borderRadius(SHELF_SECTION_CONTROL_RADIUS).translate({ y: 0.75 })
        .backgroundColor(readerAppColor(this.scheme === 'night' ? 'TOK_LINE' : 'TOK_SURFACE_ELEVATED', this.scheme))
        .opacity(this.scheme === 'night' ? 1 : 0.85)
        .accessibilityLevel('no').hitTestBehavior(HitTestMode.None);
      Row().width('100%').height(READER_SHELF_SECTION_CONTROL_SIZE).borderRadius(SHELF_SECTION_CONTROL_RADIUS)
        .backgroundColor(readerAppColor('app.segment.surface', this.scheme))
        .accessibilityLevel('no').hitTestBehavior(HitTestMode.None);
      Row().width('100%').height(READER_SHELF_SECTION_CONTROL_SIZE).borderRadius(SHELF_SECTION_CONTROL_RADIUS).clip(true)
        .linearGradient({
          direction: GradientDirection.Bottom,
          colors: [
            [readerAppColor(this.scheme === 'night' ? 'app.segment.border' : 'app.chrome.raisedShadowAmbient', this.scheme), 0.0],
            [readerAppColor('app.surface.transparent', this.scheme), 0.42],
          ],
        })
        .border({ width: 0.75, color: readerAppColor('app.segment.border', this.scheme) })
        .accessibilityLevel('no').hitTestBehavior(HitTestMode.None);
      Stack({ alignContent: Alignment.Start }) {
        // Keep the sliding thumb mounted. With reduced motion only the paint fades at its new lane.
        ForEach([this.reduceMotion ? this.mode : 'slide'], (lane: string): void => {
          Row().width(READER_SHELF_SECTION_CONTROL_SIZE).height(READER_SHELF_SEGMENT_SELECTION_HEIGHT)
            .borderRadius(READER_SHELF_SEGMENT_SELECTION_HEIGHT / 2)
            .backgroundColor(readerAppColor('app.segment.selected', this.scheme))
            .border({ width: 0.5, color: readerAppColor('TOK_LINE', this.scheme) })
            .translate({
              x: (this.reduceMotion ? lane : this.mode) === 'cover'
                ? 0
                : READER_SHELF_SECTION_CONTROL_SIZE + BOOKSHELF_VIEW_SEGMENT_GAP,
            })
            .animation(this.reduceMotion ? null : readerMotionAnimateParam('app.navigation.pill', false))
            .transition(this.reduceMotion ? TransitionEffect.OPACITY.animation(readerMotionAnimateParam('app.navigation.pill', true)) :
              TransitionEffect.IDENTITY)
            .accessibilityLevel('no').hitTestBehavior(HitTestMode.None);
        }, (lane: string): string => lane);
      }.width('100%').height(READER_SHELF_SEGMENT_SELECTION_HEIGHT)
        .padding({ left: BOOKSHELF_VIEW_SEGMENT_PADDING, right: BOOKSHELF_VIEW_SEGMENT_PADDING })
        .accessibilityLevel('no').hitTestBehavior(HitTestMode.None);
      Row({ space: BOOKSHELF_VIEW_SEGMENT_GAP }) {
        ReaderIconButton({ specId: 'shelf-view-segment', symbol: this.modeIcon('cover'),
          symbolColor: readerAppColor(this.mode === 'cover' ? 'TOK_PRIMARY_DARK' : 'TOK_MUTED', this.scheme),
          focusId: `${this.idPrefix}-cover`, accessibilityLabel: '封面模式',
          leadingOverhang: this.segmentHitLimits(0).leadingOverhang,
          trailingOverhang: this.segmentHitLimits(0).trailingOverhang,
          actionEnabled: true, scheme: this.scheme, selectionState: this.mode === 'cover' ? 'selected' : 'none',
          onTap: (): void => this.selectMode('cover', this.navigation) });
        ReaderIconButton({ specId: 'shelf-view-segment', symbol: this.modeIcon('list'),
          symbolColor: readerAppColor(this.mode === 'list' ? 'TOK_PRIMARY_DARK' : 'TOK_MUTED', this.scheme),
          focusId: `${this.idPrefix}-list`, accessibilityLabel: '列表模式',
          leadingOverhang: this.segmentHitLimits(1).leadingOverhang,
          trailingOverhang: this.segmentHitLimits(1).trailingOverhang,
          actionEnabled: true, scheme: this.scheme, selectionState: this.mode === 'list' ? 'selected' : 'none',
          onTap: (): void => this.selectMode('list', this.navigation) });
      }.height('100%').alignItems(VerticalAlign.Center)
        .padding({ left: BOOKSHELF_VIEW_SEGMENT_PADDING, right: BOOKSHELF_VIEW_SEGMENT_PADDING });
    }.width(BOOKSHELF_VIEW_SEGMENT_WIDTH).height(BOOKSHELF_VIEW_SEGMENT_CARRIER_HEIGHT)
      .hitTestBehavior(HitTestMode.Transparent);
  }

  @Builder
  private controls() {
    ReaderOptionGroup({ choices: MODE_OPTIONS, idPrefix: this.idPrefix, selectedId: this.mode, groupAccessibilityLabel: '书架视图',
      onSelect: (value: string): void => this.selectMode(value, this.navigation) });
    ReaderRecoveryNotice({ view: readerRecoveryView(this.status.receipt, this.status.readFacts), actionLabel: '核对',
      onReconcile: (expected: number): void => {
        const revision = ++this.requestRevision;
        this.project(this.modes.reconcile(expected, (): boolean => this.current(this.navigation) && this.allowed(this.navigation)), this.navigation, revision);
      } });
  }

  build() {
    if (this.compactToolbar) {
      this.toolbarSegments();
    } else {
      Column() { this.controls(); }.width('100%');
    }
  }
}

export interface BookshelfDetailScenePorts {
  captureAction: (identity: string) => (() => boolean);
  captureDocumentSave?: (identity: string) => (() => boolean);
  retainedShareFile?: RetainedShareFile;
  openReading: (chapterIndex?: number) => void;
  openDirectory: () => void;
  retryCatalog: () => void;
  openSourceSwitch: (focusId?: string) => void;
  projectCurrentChapter?: (identity: string) => void;
  projectGroup?: (identity: string) => void;
  openDownloads?: () => void;
  openGroup?: (identity: string, focusId?: string) => void;
  registerMoreBack?: (handler: (() => boolean) | undefined, identity: string) => void;
  coverChange?: CoverChangeScenePorts;
  back: () => void;
}

interface BookshelfDetailPaint {
  chapterIndex: number;
  readProgress: number;
  chapterProgress: number;
  mutationEnabled: boolean;
  admissionIdentity: string;
  headerTopSafeInset: number;
  groupName?: string;
  sourceSwitchEnabled: boolean;
  readingEnabled: boolean;
  readingBlockedReason: string;
  inBookshelf: boolean;
  loadingMessage: string;
  catalogBusy: boolean;
  removing: boolean;
  adding: boolean;
  cancellingAdd: boolean;
  shelfMessage: string;
}

@Component
export struct BookshelfDetailScene {
  @ObjectLink @Watch('scheduleBodyUpdate') entry: ReadingEntryPresentation;
  @ObjectLink @Watch('scheduleBodyUpdate') detail: BookshelfMutationPresentation;
  @Prop @Watch('scheduleBodyUpdate') identity: string = '';
  @Prop @Watch('scheduleBodyUpdate') foreground: boolean = false;
  @Prop @Watch('scheduleBodyUpdate') laneActive: boolean = true;
  @Prop directoryRetained: boolean = false;
  @Prop auditDetailRoute: boolean = false;
  @Prop @Watch('scheduleBodyUpdate') mutationEnabled: boolean = false;
  @Prop @Watch('scheduleBodyUpdate') headerTopSafeInset: number = -1;
  ports: BookshelfDetailScenePorts | undefined;
  secondaryChrome: ReaderSecondaryChrome | undefined = undefined;
  isActiveLane: (() => boolean) | undefined = undefined;

  // Adapt stable feature DTO references to the V1 child @Prop source contract.
  // Membership/busy updates still reach the detail, while the SDK can retain
  // its existing observed book/TOC sources until those inputs really change.
  @State private bodyBook: ReadingBookDetail | undefined = undefined;
  @State private bodyToc: LocalReadingTocEntry[] = [];
  @State private bodyPaint: BookshelfDetailPaint | undefined = undefined;
  private sourceBook: ReadingBookDetail | undefined = undefined;
  private sourceToc: LocalReadingTocEntry[] | undefined = undefined;
  private sourceInBookshelf: boolean = false;
  private mounted: boolean = false;
  private bodyUpdateScheduled: boolean = false;
  private wasDetailActive: boolean = false;

  aboutToAppear(): void {
    this.mounted = true;
    this.updateBody();
    if (this.bodyPaint === undefined) this.scheduleBodyUpdate();
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.bodyUpdateScheduled = false;
    this.wasDetailActive = false;
  }

  private detailForeground(): boolean {
    return this.foreground && (this.isActiveLane?.() ?? this.laneActive);
  }

  private detailIsTopRoute(): boolean {
    return this.laneActive && (this.isActiveLane?.() ?? true);
  }

  private detailBodyActive(): boolean {
    // Publishing a new detail admission must refresh both the visible input
    // state and the live lane check after a retained directory closes.
    return this.bodyPaint?.admissionIdentity === this.identity && this.detailForeground();
  }

  private scheduleBodyUpdate(): void {
    if (!this.detailForeground()) this.wasDetailActive = false;
    if (!this.mounted || this.bodyUpdateScheduled) return;
    this.bodyUpdateScheduled = true;
    void Promise.resolve().then((): void => {
      if (!this.mounted) return;
      this.bodyUpdateScheduled = false;
      this.updateBody();
    });
  }

  private updateBody(): void {
    const book = this.entry.book, toc = this.entry.toc;
    // Retirement clears position and TOC before clearing the book.
    if (!this.detailForeground() || book === undefined) {
      this.wasDetailActive = false;
      return;
    }
    const admission = this.detail.admission(book), verdict = this.entry.verdict;
    this.bodyPaint = {
      chapterIndex: book.contentKind === 'manga' ? book.mangaPosition?.chapterIndex ?? -1 : this.entry.directoryCurrentChapterIndex,
      readProgress: book.contentKind === 'manga' ? -1 : this.entry.directoryReadProgress,
      chapterProgress: book.contentKind === 'manga' ? -1 : this.entry.directoryChapterProgress,
      mutationEnabled: this.mutationEnabled, admissionIdentity: this.identity, headerTopSafeInset: this.headerTopSafeInset,
      groupName: this.entry.detailGroupName, sourceSwitchEnabled: this.detail.sourceSwitchEnabled(book),
      readingEnabled: verdict === 'readable', readingBlockedReason: remoteContentVerdictLabel(verdict),
      inBookshelf: this.entry.inBookshelf, loadingMessage: this.entry.loadingMessage, catalogBusy: this.entry.catalogBusy,
      removing: this.detail.removing(), adding: admission.adding, cancellingAdd: admission.cancelling, shelfMessage: this.detail.message(book),
    };
    if (toc !== this.sourceToc) {
      this.sourceToc = toc;
      this.bodyToc = toc;
    }
    const key = bookIdentity(book);
    const projectChapter = this.sourceBook === undefined || bookIdentity(this.sourceBook) !== key || !this.wasDetailActive;
    const projectGroup = this.entry.inBookshelf && (projectChapter || !this.sourceInBookshelf);
    this.wasDetailActive = true;
    this.sourceInBookshelf = this.entry.inBookshelf;
    if (book !== this.sourceBook) {
      this.sourceBook = book;
      this.bodyBook = book;
    }
    if (projectChapter || projectGroup) {
      const identity = this.identity;
      void Promise.resolve().then((): void => {
        if (!this.mounted) return;
        if (identity !== this.identity || !this.detailInputCurrent(key)) {
          if (this.sourceBook !== undefined && bookIdentity(this.sourceBook) === key) this.wasDetailActive = false;
          return;
        }
        if (projectChapter) this.ports?.projectCurrentChapter?.(identity);
        if (projectGroup) this.ports?.projectGroup?.(identity);
      });
    }
  }

  private detailInputCurrent(key?: string): boolean {
    const identity = this.bodyPaint?.admissionIdentity;
    const book = this.entry.book;
    return this.detailBodyActive() && identity !== undefined &&
      book !== undefined && (key === undefined || bookIdentity(book) === key) &&
      this.ports?.captureAction(identity)() === true;
  }

  private captureDocumentSave(key?: string): () => boolean {
    const current = this.ports?.captureDocumentSave?.(this.bodyPaint?.admissionIdentity ?? '');
    return current === undefined ? (): boolean => this.detailInputCurrent(key) :
      (): boolean => this.isActiveLane?.() !== false && current();
  }

  build() {
    if (this.bodyBook !== undefined && this.bodyPaint !== undefined) this.detailSurface();
  }

  @Builder private detailSurface() {
    // A stable surface key keeps LocalBookDetail mounted when candidate admission swaps sourceId/bookId.
    ForEach(['bookshelf-detail'], (_key: string): void => {
      LocalBookDetail({
        book: this.bodyBook!, secondaryChrome: this.secondaryChrome,
        detailIsTopRoute: this.detailIsTopRoute(),
        directoryFocusContext: this.detailBodyActive() ? 'detail' : this.directoryRetained ? 'directory' : 'inactive',
        toc: this.bodyToc,
        currentChapterIndex: this.bodyPaint!.chapterIndex,
        readProgress: this.bodyPaint!.readProgress,
        chapterProgress: this.bodyPaint!.chapterProgress,
        groupEnabled: this.bodyPaint!.inBookshelf && this.ports?.openGroup !== undefined,
        groupName: this.bodyPaint!.groupName ?? '',
        groupNameKnown: this.bodyPaint!.groupName !== undefined,
        downloadsEnabled: this.ports?.openDownloads !== undefined,
        sourceSwitchEnabled: this.bodyPaint!.sourceSwitchEnabled,
        headerTopSafeInset: this.bodyPaint!.headerTopSafeInset,
        readingEnabled: this.bodyPaint!.readingEnabled,
        readingBlockedReason: this.bodyPaint!.readingBlockedReason,
        inBookshelf: this.bodyPaint!.inBookshelf,
        loadingMessage: this.bodyPaint!.loadingMessage,
        catalogBusy: this.bodyPaint!.catalogBusy,
        removalEnabled: this.bodyPaint!.mutationEnabled,
        removing: this.bodyPaint!.removing,
        adding: this.bodyPaint!.adding,
        cancellingAdd: this.bodyPaint!.cancellingAdd,
        shelfMessage: this.bodyPaint!.shelfMessage,
        isDetailActionCurrent: (): boolean => this.detailInputCurrent(),
        captureDocumentSave: (): (() => boolean) => this.captureDocumentSave(),
        retainedShareFile: this.ports?.retainedShareFile,
        coverChangePorts: this.ports?.coverChange,
        onContinue: this.ports?.openReading ?? (() => {}),
        onSelectChapter: (chapterIndex: number): void => { if (this.detailInputCurrent()) this.ports?.openReading(chapterIndex); },
        onOpenDirectory: this.ports?.openDirectory ?? (() => {}),
        onRetryCatalog: this.ports?.retryCatalog ?? (() => {}),
        onOpenDownloads: this.ports?.openDownloads ?? (() => {}),
        onOpenGroup: (focusId: string): void => this.ports?.openGroup?.(this.bodyPaint!.admissionIdentity, focusId),
        onMoreBack: (handler: (() => boolean) | undefined, lease: string): void => {
          if (handler === undefined || this.detailInputCurrent()) this.ports?.registerMoreBack?.(handler, lease);
        },
        onSwitchSource: this.ports?.openSourceSwitch ?? (() => {}),
        admissionIdentity: this.bodyPaint!.admissionIdentity,
        onRemove: (identity?: string): void => this.detail.request(identity),
        onCancelAdd: (identity?: string): void => this.detail.cancel(identity),
        onBack: (): void => { if (this.detailInputCurrent()) this.ports?.back(); },
      })
        .width('100%').height('100%')
        .focusable(this.detailBodyActive())
        .hitTestBehavior(this.detailBodyActive() ? HitTestMode.Default : HitTestMode.None)
        // A modal can own input without retiring this visible detail or its dock.
        .customProperty('readerLayoutDebugExcluded', !this.auditDetailRoute || !this.detailIsTopRoute())
        .accessibilityLevel(this.detailBodyActive() ? 'auto' : 'no-hide-descendants');
    }, (_key: string): string => _key);
  }
}

@Component
export struct BookshelfDetailNotice {
  @Prop grouped: boolean = false;
  @Prop follows: boolean = false;
  @Prop layoutWidthVp: number = -1;
  @ObjectLink presentation: BookshelfMutationPresentation;
  canInteract: () => boolean = (): boolean => false;

  build() {
    Column() {
      if (this.presentation.addRecovery() !== undefined) {
        ForEach([this.presentation.identity()], (identity: string): void => {
          ReaderRecoveryNotice({ grouped: this.grouped, follows: this.follows, layoutWidthVp: this.layoutWidthVp,
            tag: '书架', actionLabel: '重试取消并核对', view: this.presentation.addRecovery()!,
            onReconcile: (generation: number): void => {
              if (this.canInteract()) this.presentation.retryCancellation(identity, generation);
            } });
        }, (identity: string): string => identity);
      }
      if (this.presentation.removalRecovery() !== undefined) {
        ForEach([JSON.stringify([this.presentation.identity(), this.presentation.operationGeneration()])], (key: string): void => {
          ReaderRecoveryNotice({ grouped: this.grouped, follows: this.follows || this.presentation.addRecovery() !== undefined,
            layoutWidthVp: this.layoutWidthVp, tag: '书架', view: this.presentation.removalRecovery()!, actionLabel: '核对原操作',
            secondaryActionLabel: !this.presentation.canContinueDetailRemoval() ? '' :
              this.presentation.snapshot.removalMutation?.confirmation === 'confirmed' ? '完成原删除清理' : '继续原删除操作',
            busy: this.presentation.reconciliationBusy(),
            onSecondaryAction: (generation: number): void => {
              const identity = this.presentation.identity();
              if (this.canInteract() && key === JSON.stringify([identity, generation])) {
                void this.presentation.continueDetailRemoval(generation, identity);
              }
            },
            onReconcile: (): void => {
              const identity = this.presentation.identity(), generation = this.presentation.operationGeneration();
              if (this.canInteract() && key === JSON.stringify([identity, generation])) {
                void this.presentation.reconcileDetail(generation, identity);
              }
            } });
        }, (key: string): string => key);
      }
    }.width('100%');
  }
}
