import type { ShelfBook } from '@reader/foundation-contracts';
import { MainTabShell } from '../../../app/navigation/MainTabShell';
import { bookCoverDisplayUrl, bookCoverKindLabel, rememberBookCoverFailure } from '../../../app/library/BookCoverDisplay';
import { readerRecoveryView } from '../../../app/ReaderRecoveryProjection';
import { bookshelfFileDropTypes, readBookshelfFileDrop, type BookshelfFileDrop } from '../application/LocalBookImportGateway';
import { BookshelfViewModeHost, type BookshelfViewModeSnapshot } from '../application/BookshelfFlowGateway';
import {
  BookshelfMutationPresentation,
  BookshelfReadPresentation, type BookshelfDetailReturnFocus,
} from '../presentation/BookshelfPresentations';
import { ShelfBookPresentation } from '../presentation/ShelfBookPresentation';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderIconButton } from '../../../ui/controls/ReaderIconButton';
import { ReaderOptionGroup, type ReaderOptionChoice } from '../../../ui/controls/ReaderOptionGroup';
import { ReaderPostLayoutFrame } from '../../../ui/layout/ReaderPostLayoutFrame';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { TYPE_SHELF_ACTION, readerLineHeightFp } from '../../../ui/foundation/ReaderTypography';
import { ReaderDelayedRowPress } from '../../../ui/foundation/ReaderPressMotion';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { TOK_SPACE_SM, TOK_SPACE_MD, TOK_SPACE_XS } from '../../../ui/foundation/ReaderTokens';
import { READER_LAYOUT_DEBUG_BUILD, READER_LAYOUT_INVARIANT_PROPERTY } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import type { LayoutInvariantTag } from '../../../ui/layout/LayoutInvariantEvaluator';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import type { ReaderSurfaceRect } from '../../../ui/layout/ReaderSurfaceRect';
import { NoCoverCover } from '../../../ui/patterns/NoCoverCover';
import { ReaderActionMenuSurface, ReaderMenuActionView } from '../../../ui/surfaces/ReaderActionMenuSurface';
import { ReaderBottomSheet } from '../../../ui/surfaces/ReaderBottomSheet';
import type { RetainedShareFile } from '../../reading/application/ReaderShareActions';
import type { ReadingBookDetail } from '../../../common/reading/ReadingBookDetail';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import { ReadingEntryPresentation, remoteContentVerdictLabel } from '../../reading/presentation/ReadingEntryPresentation';
import { LocalBookDetail } from '../../reading/ui/LocalBookDetail';

const SOURCE_FILTERS: ReaderOptionChoice[] = [
  { id: 'all', label: '全部来源' }, { id: 'local', label: '本地' }, { id: 'online', label: '在线' },
];
const CONTENT_FILTERS: ReaderOptionChoice[] = [
  { id: 'all', label: '全部内容' }, { id: 'text', label: '小说' }, { id: 'manga', label: '漫画' },
];
const MODE_OPTIONS: ReaderOptionChoice[] = [{ id: 'list', label: '列表' }, { id: 'cover', label: '封面' }];
let nextShelfPresentation = 0;

function bookIdentity(book: ShelfBook | ReadingBookDetail | BookshelfDetailReturnFocus): string {
  return JSON.stringify([book.sourceId, book.bookId]);
}
function renderBook(book: ShelfBook): string {
  return JSON.stringify([bookIdentity(book), book.title, book.author, book.coverUrl, book.contentKind, book.group,
    book.readProgress, book.currentChapterTitle, book.chapterCount, book.unreadCount]);
}

function rowId(book: ShelfBook, navigation: number, more: boolean): string {
  return 'reader-shelf-book-action:' + JSON.stringify([navigation, book.sourceId, book.bookId, more]);
}

interface BookshelfPageActionParams {
  previous: boolean;
}

@Component
struct BookshelfBookCover {
  @Prop book: ShelfBook;
  @Prop coverWidth: number = 56;
  @Prop coverHeight: number = 78;
  @Prop coverFailed: boolean = false;
  onCoverError: (coverUrl: string) => void = (_coverUrl: string): void => {};

  build() {
    if (bookCoverDisplayUrl(this.book.coverUrl) !== undefined && !this.coverFailed) {
      Image(bookCoverDisplayUrl(this.book.coverUrl) ?? '')
        .width(this.coverWidth).height(this.coverHeight).objectFit(ImageFit.Cover).borderRadius(8)
        .autoResize(true)
        .sourceSize({
          width: Math.max(1, Math.round(this.getUIContext().vp2px(this.coverWidth))),
          height: Math.max(1, Math.round(this.getUIContext().vp2px(this.coverHeight))),
        })
        .onError((): void => { this.onCoverError(this.book.coverUrl ?? ''); });
    } else {
      NoCoverCover({
        coverWidth: this.coverWidth, coverHeight: this.coverHeight, glyph: this.book.title,
        kindLabel: bookCoverKindLabel(this.book.sourceId, this.book.contentKind, this.book.kind),
        author: this.book.author,
      });
    }
  }
}

@Component
struct BookshelfBookLabels {
  @Prop book: ShelfBook;
  @Prop scheme: string = 'day';
  @Prop showProgress: boolean = true;
  @Prop resume: boolean = false;

  build() {
    Column({ space: TOK_SPACE_XS }) {
      if (this.resume) Text('继续阅读').fontColor(readerAppColor('TOK_MUTED', this.scheme));
      Text(this.book.title).fontWeight(FontWeight.Medium).fontColor(readerAppColor('TOK_INK', this.scheme))
        .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis });
      if (this.showProgress) {
        Text(ShelfBookPresentation.listProgress(this.book)).fontColor(readerAppColor('TOK_MUTED', this.scheme))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
        if (!this.resume && (this.book.unreadCount ?? 0) > 0) {
          Text(ShelfBookPresentation.listUpdateBadge(this.book)).fontColor(readerAppColor('TOK_MUTED', this.scheme));
        }
      }
    }.alignItems(HorizontalAlign.Start).width('100%');
  }
}

@Component
struct BookshelfBookCardRow {
  @Prop book: ShelfBook;
  @Prop mode: string = 'list';
  @Prop scheme: string = 'day';
  @Prop navigation: number = 0;
  @Prop feedbackEnabled: boolean = true;
  @Prop pressedKey: string = '';
  @Prop coverFailed: boolean = false;
  onCoverError: (coverUrl: string) => void = (_coverUrl: string): void => {};
  onRowTouch: (event: TouchEvent, book: ShelfBook) => void = (_event: TouchEvent, _book: ShelfBook): void => {};
  onOpenBook: (book: ShelfBook) => void = (_book: ShelfBook): void => {};
  onOpenMenu: (book: ShelfBook) => void = (_book: ShelfBook): void => {};

  build() {
    Flex({
      direction: this.mode === 'cover' ? FlexDirection.Column : FlexDirection.Row,
      alignItems: ItemAlign.Center,
    }) {
      BookshelfBookCover({
        book: this.book,
        coverWidth: this.mode === 'cover' ? 80 : 56,
        coverHeight: this.mode === 'cover' ? 112 : 78,
        coverFailed: this.coverFailed,
        onCoverError: this.onCoverError,
      });
      BookshelfBookLabels({
        book: this.book,
        scheme: this.scheme,
        showProgress: this.mode !== 'cover',
        resume: false,
      })
        .layoutWeight(this.mode !== 'cover' ? 1 : 0)
        .margin({ left: this.mode !== 'cover' ? TOK_SPACE_SM : 0, top: this.mode !== 'cover' ? 0 : TOK_SPACE_XS });
      if (this.mode !== 'cover') {
        ReaderButton({
          specId: 'source-action', label: '更多', scheme: this.scheme,
          actionEnabled: this.feedbackEnabled,
          focusId: rowId(this.book, this.navigation, true),
          onAction: (): void => this.onOpenMenu(this.book),
        });
      }
    }.id(this.mode === 'cover' ? undefined : rowId(this.book, this.navigation, false))
      .width('100%').padding(this.mode === 'cover' ? TOK_SPACE_XS : TOK_SPACE_SM)
      .backgroundColor(this.pressedKey === bookIdentity(this.book) ? readerAppColor('TOK_PRIMARY_SOFT', this.scheme) : Color.Transparent)
      .onTouch((event: TouchEvent): void => {
        this.onRowTouch(event, this.book);
      })
      .onClick((): void => this.onOpenBook(this.book));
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
  @Prop feedbackEnabled: boolean = true;
  @Prop continueCardSuppressed: boolean = false;
  @Prop reduceMotion: boolean = false;
  @Prop tapBottomScrollTop: boolean = false;
  @Prop sharedBottomNavigationHeight: number = -1;
  ports: BookshelfScenePorts | undefined;

  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageLink('readerBookshelfViewMode') @Watch('reloadBooks') private mode: string = 'list';
  @StorageLink('readerBookshelfSourceFilter') private sourceFilter: string = 'all';
  @StorageLink('readerBookshelfContentFilter') private contentFilter: string = 'all';
  @State private menuOpen: boolean = false;
  @State private filters: boolean = false;
  @State private pressed: string = '';
  private readonly rowPress = new ReaderDelayedRowPress((key: string): void => { this.pressed = key; });
  @State private activeBook?: ShelfBook = undefined;
  @State private footerHeight: number = 0;
  @State @Watch('reloadBooks') private coverFailures: string[] = [];
  private readonly books = new ReaderArrayDataSource<ShelfBook>();
  private readonly scroller = new Scroller();
  private mounted = false;
  private readonly instance = ++nextShelfPresentation;
  private boundNavigation = -1;
  private rows: ShelfBook[] | undefined;
  private afterMenu?: () => void = undefined;
  private appliedScrollTop = 0;
  private restoredAnchor = false;
  private returnFocus?: BookshelfDetailReturnFocus = undefined;

  aboutToAppear(): void {
    this.mounted = true;
    this.appliedScrollTop = this.read.scrollTopToken;
    this.bindNavigation();
    this.updateRows();
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.restoredAnchor = false;
    this.rowPress.cancel();
    this.releaseNavigation();
  }

  private lease(navigation: number): string { return `bookshelf-back:${this.instance}:${navigation}`; }

  private releaseNavigation(): void {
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
    this.releaseNavigation();
    const navigation = this.navigation, identity = this.lease(navigation);
    this.boundNavigation = navigation;
    this.ports?.registerMore((): void => this.openMenu(navigation), identity, navigation);
    this.ports?.registerBack((): boolean => {
      if (this.boundNavigation !== navigation || !this.menuOpen) return false;
      this.menuOpen = false;
      return true;
    }, identity, navigation);
    this.books.replaceRows(this.read.snapshot.books);
  }

  private current(navigation: number): boolean {
    return this.mounted && navigation === this.navigation && this.ports?.isCurrent(navigation) === true;
  }
  private interactive(navigation: number): boolean {
    return this.current(navigation) && this.feedbackEnabled && this.ports?.isInteractive(navigation) === true;
  }

  private reloadBooks(): void {
    if (!this.mounted) return;
    this.books.replaceRows(this.read.snapshot.books);
  }

  private updateRows(): void {
    if (!this.mounted) return;
    const books = this.read.snapshot.books, navigation = this.navigation;
    if (this.rows !== books) { this.rows = books; this.books.replaceRows(books); }
    if (!this.current(navigation)) return;
    if (this.appliedScrollTop !== this.read.scrollTopToken) {
      this.appliedScrollTop = this.read.scrollTopToken;
      this.restoreScroll(0, navigation);
      return;
    }
    this.returnFocus ??= this.ports?.takeDetailReturnFocus(navigation);
    const focus = this.returnFocus;
    const anchor = focus === undefined ? this.read.anchorKey : bookIdentity(focus);
    const index = books.findIndex((book: ShelfBook): boolean => bookIdentity(book) === anchor);
    if (index < 0 || focus === undefined && this.restoredAnchor) return;
    this.restoredAnchor = true;
    this.returnFocus = undefined;
    this.restoreScroll(index, navigation, focus === undefined ? undefined : rowId(books[index], navigation, focus.listMore));
  }

  private restoreScroll(index: number, navigation: number, focus?: string): void {
    try {
      const ui = this.getUIContext();
      ui.postFrameCallback(new ReaderPostLayoutFrame(ui, (): void => {
        if (!this.current(navigation)) return;
        this.scroller.scrollToIndex(index);
        if (focus !== undefined) {
          try { ui.getFocusController().requestFocus(focus); } catch (_) { /* Focus may wait for List virtualization. */ }
        }
      }));
    } catch (_) { /* A retired viewport has no active native scroller. */ }
  }
  private visibleRows(first: number, last: number, navigation: number): void {
    if (!this.current(navigation)) return;
    const book = this.read.snapshot.books[first];
    this.read.headerScrolled = first > 0;
    if (book !== undefined) this.read.anchorKey = bookIdentity(book);
    this.ports?.prepareVisibleBooks(this.read.snapshot.books.slice(first, last + 1));
  }
  private openMenu(navigation: number, book?: ShelfBook): void {
    if (!this.interactive(navigation) || this.afterMenu !== undefined) return;
    this.activeBook = book;
    this.menuOpen = true;
  }
  private shelfMenuItems(navigation: number): ReaderMenuActionView[] {
    const prefix = this.lease(navigation) + '::';
    if (this.activeBook !== undefined) return [
      new ReaderMenuActionView(prefix + 'book-info', '书籍详情'),
      new ReaderMenuActionView(prefix + 'edit-group', '设置分组'),
      new ReaderMenuActionView(prefix + 'multi-select', '批量管理'),
      new ReaderMenuActionView(prefix + 'remove', '移出书架', true, undefined, '移出书架', '', '', '', 'danger'),
    ];
    return [
      new ReaderMenuActionView(prefix + 'selection', '批量管理', this.read.snapshot.books.length > 0),
      new ReaderMenuActionView(prefix + 'import', '本地导入'),
      new ReaderMenuActionView(prefix + 'refresh', this.read.catalogSnapshot.manualRunning ?
        `检查更新 ${this.read.catalogSnapshot.done}/${this.read.catalogSnapshot.total}` : '检查更新',
        this.read.canCheckUpdates() && !this.read.catalogSnapshot.manualRunning),
      new ReaderMenuActionView(prefix + 'downloads', '下载管理'),
      new ReaderMenuActionView(prefix + 'bookshelfSettings', '书架设置'),
      new ReaderMenuActionView(prefix + 'bookshelfManagement', '书架数据管理'),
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

  @Builder
  private continueCard() {
    Row({ space: TOK_SPACE_SM }) {
      BookshelfBookCover({
        book: this.read.snapshot.continueReading!,
        coverWidth: 52,
        coverHeight: 72,
        coverFailed: this.coverFailures.includes(this.read.snapshot.continueReading!.coverUrl ?? ''),
        onCoverError: (coverUrl: string): void => {
          this.coverFailures = rememberBookCoverFailure(this.coverFailures, coverUrl);
        },
      });
      BookshelfBookLabels({
        book: this.read.snapshot.continueReading!,
        scheme: this.scheme,
        showProgress: true,
        resume: true,
      }).layoutWeight(1);
      Button({ type: ButtonType.Capsule, stateEffect: false }) {
        Text('阅读')
          .fontFamily(TYPE_SHELF_ACTION.fontFamily)
          .fontWeight(TYPE_SHELF_ACTION.fontWeight)
          .fontSize(TYPE_SHELF_ACTION.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_SHELF_ACTION.lineHeightFp, TYPE_SHELF_ACTION.fontSizeFp))
          .letterSpacing(TYPE_SHELF_ACTION.letterSpacingFp as number)
          .minFontScale(1).maxFontScale(1.15).maxLines(2)
          .textOverflow({ overflow: TextOverflow.Ellipsis }).textAlign(TextAlign.Center)
          .fontColor(readerAppColor('TOK_ON_PRIMARY', this.scheme));
      }.width(64).height(36).padding(0)
        .backgroundColor(readerAppColor('app.action.fill', this.scheme))
        .borderRadius(18)
        .onClick((): void => {
          if (this.interactive(this.navigation) && this.read.snapshot.continueReading !== undefined) {
            this.ports?.openBook(this.read.snapshot.continueReading);
          }
        });
    }.id('reader.bookshelf.continue-card:' + this.navigation.toString() + ':' + bookIdentity(this.read.snapshot.continueReading!))
      .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
        ? { role: 'scroll-content', id: 'shelf-continue-card', scope: 'bookshelf', active: !this.read.headerScrolled,
          expectedContentGapVp: TOK_SPACE_XS } as LayoutInvariantTag : undefined)
      .width('100%').padding(TOK_SPACE_SM).backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme)).borderRadius(12)
      .opacity(this.continueCardSuppressed ? 0 : 1)
      .onAreaChange((_old: Area, area: Area): void => {
        if (!this.current(this.navigation) || this.read.snapshot.continueReading === undefined) return;
        const rect: ReaderSurfaceRect = { x: readerPageAreaLength(area.globalPosition.x), y: readerPageAreaLength(area.globalPosition.y),
          width: readerPageAreaLength(area.width), height: readerPageAreaLength(area.height) };
        this.ports?.measureContinueCard(rect, this.navigation, bookIdentity(this.read.snapshot.continueReading));
      });
  }

  @Builder
  private shelfContent() {
    Column({ space: TOK_SPACE_XS }) {
      if (this.read.snapshot.continueReading !== undefined) this.continueCard();
      if (this.read.snapshot.visualAdmitted) {
        Row({ space: 6 }) {
          Text('我的书架')
            .fontColor(readerAppColor('TOK_INK', this.scheme))
            .fontWeight(FontWeight.Medium)
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
            .layoutWeight(1)
            .constraintSize({ minWidth: 0 });
          BookshelfModeControls({ navigation: this.navigation, idPrefix: 'reader-bookshelf-view', compactToolbar: true,
            allowed: (generation: number): boolean => this.interactive(generation) });
          Stack({ alignContent: Alignment.TopEnd }) {
            ReaderIconButton({ specId: 'shelf-section',
              icon: this.filterIconAsset(),
              focusId: 'reader-bookshelf-filter-toggle',
              accessibilityLabel: '筛选',
              actionEnabled: this.interactive(this.navigation),
              scheme: this.scheme,
              selectionState: this.filters ? 'selected' : 'none',
              onTap: (): void => { if (this.interactive(this.navigation)) this.filters = !this.filters; } });
            Row().width(6).height(6).borderRadius(3)
              .margin({ top: 5, right: 5 })
              .backgroundColor(readerAppColor('TOK_ACCENT', this.scheme))
              .opacity(this.sourceFilter !== 'all' || this.contentFilter !== 'all' ? 1 : 0)
              .accessibilityLevel('no').hitTestBehavior(HitTestMode.None);
          }.width(34).height(34).hitTestBehavior(HitTestMode.Transparent);
        }.width('100%').alignItems(VerticalAlign.Center)
          .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' &&
            READER_LAYOUT_DEBUG_BUILD && this.read.snapshot.continueReading === undefined
            ? { role: 'scroll-content', id: 'shelf-first-content', scope: 'bookshelf', active: !this.read.headerScrolled,
              expectedContentGapVp: TOK_SPACE_XS } as LayoutInvariantTag : undefined);
      }
      if (this.read.snapshot.visualAdmitted && this.filters) {
        this.filter('source');
        this.filter('content');
      }
      this.recovery();
      List({ scroller: this.scroller, space: TOK_SPACE_XS }) {
        if (this.read.snapshot.books.length > 0) {
          LazyForEach(this.books, (book: ShelfBook): void => {
            ListItem() {
              BookshelfBookCardRow({
                book,
                mode: this.mode,
                scheme: this.scheme,
                navigation: this.navigation,
                feedbackEnabled: this.feedbackEnabled,
                pressedKey: this.pressed,
                coverFailed: this.coverFailures.includes(book.coverUrl ?? ''),
                onCoverError: (coverUrl: string): void => {
                  this.coverFailures = rememberBookCoverFailure(this.coverFailures, coverUrl);
                },
                onRowTouch: (event: TouchEvent, target: ShelfBook): void => {
                  this.rowPress.observe(event, bookIdentity(target), this.interactive(this.navigation));
                },
                onOpenBook: (target: ShelfBook): void => {
                  if (this.interactive(this.navigation)) this.ports?.openBook(target);
                },
                onOpenMenu: (target: ShelfBook): void => {
                  this.openMenu(this.navigation, target);
                },
              });
            }
          }, (book: ShelfBook): string =>
            `${this.navigation}:${this.mode}:${this.coverFailures.includes(book.coverUrl ?? '') ? 1 : 0}:${renderBook(book)}`);
        } else {
          ListItem() {
            ReaderPageState({ title: this.read.failed ? '书架载入失败' :
              this.read.snapshot.coreEmpty ? '书架还没有书籍' : this.read.snapshot.visualAdmitted ? '没有符合条件的书籍' : '',
              loading: !this.read.snapshot.visualAdmitted && !this.read.snapshot.coreEmpty && !this.read.failed,
              actionLabel: this.read.failed ? '重试' : this.read.snapshot.coreEmpty ? '搜索书籍' : '',
              actionFocusId: 'reader-bookshelf-search-entry', secondaryActionLabel: this.read.snapshot.coreEmpty ? '本地导入' : '',
              onAction: (): void => {
                if (!this.interactive(this.navigation)) return;
                if (this.read.failed) this.read.refresh();
                else this.ports?.openDestination('search');
              },
              onSecondaryAction: (): void => { if (this.interactive(this.navigation)) this.mutations.openImport(); } });
          }
        }
      }.id('reader.bookshelf.viewport:' + this.navigation.toString())
        .lanes(this.mode === 'cover' && this.read.snapshot.books.length > 0 ? 3 : 1).layoutWeight(1).width('100%')
        .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' &&
          READER_LAYOUT_DEBUG_BUILD && this.read.snapshot.continueReading === undefined && !this.read.snapshot.visualAdmitted
          ? { role: 'scroll-content', id: 'shelf-first-content', scope: 'bookshelf', active: !this.read.headerScrolled,
            expectedContentGapVp: TOK_SPACE_XS } as LayoutInvariantTag : undefined)
        .onScrollStart((): void => this.rowPress.cancel())
        .onScrollIndex((first: number, last: number): void => this.visibleRows(first, last, this.navigation));
      if (this.read.snapshot.books.length > 0) {
        Row({ space: TOK_SPACE_SM }) {
          this.pageAction({ previous: true });
          this.pageAction({ previous: false });
        }
      }
    }.width('100%').height('100%').alignItems(HorizontalAlign.Start)
      .padding({ top: this.read.headerBottom + TOK_SPACE_XS, left: TOK_SPACE_MD, right: TOK_SPACE_MD,
        bottom: this.footerHeight + TOK_SPACE_XS })
      .hitTestBehavior(this.feedbackEnabled ? HitTestMode.Default : HitTestMode.None)
      .accessibilityLevel(this.feedbackEnabled ? 'auto' : 'no-hide-descendants')
      .allowDrop(this.feedbackEnabled ? bookshelfFileDropTypes() : null)
      .onDrop((event: DragEvent): void => this.handleDrop(event, this.navigation));
  }

  private filterIconAsset(): Resource {
    if (this.filters) {
      return this.scheme === 'night' ? $r('app.media.bookshelf_filter_active_theme_night') : $r('app.media.bookshelf_filter_active');
    }
    return this.scheme === 'night' ? $r('app.media.bookshelf_filter_theme_night') : $r('app.media.bookshelf_filter');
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
        onReconcile: (generation: number): void => {
          if (this.interactive(this.navigation)) this.ports?.reconcileCatalog(generation);
        } });
    }
    ReaderRecoveryNotice({ view: this.read.recovery(), actionLabel: '重试',
      onReconcile: (generation: number): void => { if (this.interactive(this.navigation)) this.read.retry(generation); } });
  }

  @Builder
  private filter(axis: 'source' | 'content') {
    ReaderOptionGroup({
      choices: axis === 'source' ? SOURCE_FILTERS : CONTENT_FILTERS,
      selectedId: axis === 'source' ? this.sourceFilter : this.contentFilter,
      idPrefix: `reader-bookshelf-filter-${axis}`,
      groupAccessibilityLabel: axis === 'source' ? '书籍来源' : '书籍类型',
      onSelect: (value: string): void => {
        if (!this.interactive(this.navigation)) return;
        if (axis === 'source') this.sourceFilter = value;
        else this.contentFilter = value;
        this.read.refreshForFilter();
      },
    });
  }

  @Builder
  private pageAction($$: BookshelfPageActionParams) {
    ReaderButton({ specId: 'source-action', label: $$.previous ? '上一页' : '下一页', scheme: this.scheme,
      actionEnabled: this.interactive(this.navigation) && !this.read.snapshot.pageLoading && ($$.previous ? this.read.snapshot.offset > 0 :
        this.read.snapshot.offset + this.read.snapshot.books.length < this.read.snapshot.matchedTotal),
      onAction: (): void => { if (this.interactive(this.navigation)) this.read.page($$.previous); } });
  }

  @Builder
  private menuSheetHeader() {
    Text(this.activeBook?.title ?? '书架操作').fontColor(readerAppColor('TOK_INK', this.scheme))
      .fontWeight(FontWeight.Medium).padding(TOK_SPACE_SM);
  }

  @Builder
  private menuSheetContent() {
    ReaderActionMenuSurface({ variant: 'bookshelf', actions: this.shelfMenuItems(this.boundNavigation),
      actionIdPrefix: this.activeBook === undefined ? 'reader-bookshelf-more-action-' : 'reader-bookshelf-book-action-',
      onAction: (action: string): void => this.chooseShelfAction(action, this.boundNavigation) });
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
          if (this.interactive(navigation ?? this.navigation)) this.scroller.scrollToIndex(0);
        },
        content: (): void => { this.shelfContent(); },
      });
      ReaderBottomSheet({ visible: this.menuOpen, specId: 'bookshelf-book-action', scheme: this.scheme,
        reduceMotion: this.reduceMotion, drainPendingClose: true, hasHeader: true,
        nativeId: this.activeBook === undefined ? 'reader-bookshelf-more-sheet' : 'reader-bookshelf-book-action-sheet',
        header: (): void => { this.menuSheetHeader(); },
        onRequestClose: (): void => { this.menuOpen = false; },
        onClosed: (): void => {
          const action = this.afterMenu;
          this.afterMenu = undefined;
          action?.();
        },
        content: (): void => { this.menuSheetContent(); } });
    }.width('100%').height('100%');
  }
}

@Component
export struct BookshelfModeControls {
  @Prop @Watch('load') navigation: number = 0;
  @Prop idPrefix: string = '';
  @Prop compactToolbar: boolean = false;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageLink('readerBookshelfViewMode') private mode: string = 'list';
  @State private status: BookshelfViewModeSnapshot = { canonical: undefined };
  allowed: (generation: number) => boolean = (_generation: number): boolean => false;
  private mounted = false;
  private readonly modes = BookshelfViewModeHost.instance;

  aboutToAppear(): void { this.mounted = true; this.load(); }
  aboutToDisappear(): void { this.mounted = false; }
  private current(generation: number): boolean { return this.mounted && generation === this.navigation; }
  private load(): void {
    const generation = this.navigation;
    if (this.current(generation)) this.project(this.modes.load((): boolean => this.current(generation)), generation);
  }
  private project(request: Promise<BookshelfViewModeSnapshot | undefined>, generation: number): void {
    void request.then((result: BookshelfViewModeSnapshot | undefined): void => {
      if (!this.current(generation) || result === undefined) return;
      this.status = result;
      if (result.canonical !== undefined) this.mode = result.canonical;
    }).catch((): void => { /* The mode operation retains its own receipt. */ });
  }
  private selectMode(value: string, generation: number): void {
    const current = (): boolean => this.current(generation) && this.allowed(generation);
    if (current() && (value === 'cover' || value === 'list')) this.project(this.modes.save(value, current), generation);
  }
  private modeIcon(target: 'cover' | 'list'): Resource {
    if (target === 'cover') {
      return this.mode === 'cover'
        ? (this.scheme === 'night' ? $r('app.media.bookshelf_grid_theme_night') : $r('app.media.bookshelf_grid'))
        : (this.scheme === 'night' ? $r('app.media.bookshelf_grid_outline_theme_night') : $r('app.media.bookshelf_grid_outline'));
    }
    return this.mode === 'list'
      ? (this.scheme === 'night' ? $r('app.media.bookshelf_list_active_theme_night') : $r('app.media.bookshelf_list_active'))
      : (this.scheme === 'night' ? $r('app.media.bookshelf_list_theme_night') : $r('app.media.bookshelf_list'));
  }

  @Builder
  private toolbarSegments() {
    Stack({ alignContent: Alignment.Center }) {
      Row().width('100%').height(34).borderRadius(17).translate({ y: 0.75 })
        .backgroundColor(readerAppColor(this.scheme === 'night' ? 'TOK_LINE' : 'TOK_SURFACE_ELEVATED', this.scheme))
        .opacity(this.scheme === 'night' ? 1 : 0.85)
        .accessibilityLevel('no').hitTestBehavior(HitTestMode.None);
      Row().width('100%').height(34).borderRadius(17)
        .backgroundColor(readerAppColor('app.segment.surface', this.scheme))
        .accessibilityLevel('no').hitTestBehavior(HitTestMode.None);
      Row().width('100%').height(34).borderRadius(17).clip(true)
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
        Row().width(30).height(28).borderRadius(14)
          .backgroundColor(readerAppColor('app.segment.selected', this.scheme))
          .border({ width: 0.5, color: readerAppColor('TOK_LINE', this.scheme) })
          .translate({ x: (this.mode === 'cover' ? 0 : 1) * 30 })
          .accessibilityLevel('no').hitTestBehavior(HitTestMode.None);
      }.width('100%').height(28).padding({ left: 3, right: 3 })
        .accessibilityLevel('no').hitTestBehavior(HitTestMode.None);
      Row() {
        ReaderIconButton({ specId: 'shelf-view-segment', icon: this.modeIcon('cover'),
          focusId: `${this.idPrefix}-cover`, accessibilityLabel: '封面模式',
          actionEnabled: true, scheme: this.scheme, selectionState: this.mode === 'cover' ? 'selected' : 'none',
          onTap: (): void => this.selectMode('cover', this.navigation) });
        ReaderIconButton({ specId: 'shelf-view-segment', icon: this.modeIcon('list'),
          focusId: `${this.idPrefix}-list`, accessibilityLabel: '列表模式',
          actionEnabled: true, scheme: this.scheme, selectionState: this.mode === 'list' ? 'selected' : 'none',
          onTap: (): void => this.selectMode('list', this.navigation) });
      }.height(34).padding({ left: 3, right: 3 });
    }.width(66).height(34).hitTestBehavior(HitTestMode.Transparent);
  }

  @Builder
  private controls() {
    ReaderOptionGroup({ choices: MODE_OPTIONS, idPrefix: this.idPrefix, selectedId: this.mode, groupAccessibilityLabel: '书架视图',
      onSelect: (value: string): void => this.selectMode(value, this.navigation) });
    ReaderRecoveryNotice({ view: readerRecoveryView(this.status.receipt, this.status.readFacts), actionLabel: '核对',
      onReconcile: (expected: number): void => {
        this.project(this.modes.reconcile(expected, (): boolean => this.current(this.navigation) && this.allowed(this.navigation)), this.navigation);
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
  openDownloads?: () => void;
  openGroup?: (identity: string, focusId?: string) => void;
  registerMoreBack?: (handler: (() => boolean) | undefined, identity: string) => void;
  back: () => void;
}

@Component
export struct BookshelfDetailScene {
  @ObjectLink @Watch('onEntryChanged') entry: ReadingEntryPresentation;
  @ObjectLink detail: BookshelfMutationPresentation;
  @Prop identity: string = '';
  @Prop foreground: boolean = false;
  @Prop directoryRetained: boolean = false;
  @Prop mutationEnabled: boolean = false;
  @Prop headerTopSafeInset: number = -1;
  ports: BookshelfDetailScenePorts | undefined;

  // Adapt stable feature DTO references to the V1 child @Prop source contract.
  // Membership/busy updates still reach the detail, while the SDK can retain
  // its existing observed book/TOC sources until those inputs really change.
  @State private bodyBook: ReadingBookDetail | undefined = undefined;
  @State private bodyToc: LocalReadingTocEntry[] = [];
  private sourceBook: ReadingBookDetail | undefined = undefined;
  private sourceToc: LocalReadingTocEntry[] | undefined = undefined;

  aboutToAppear(): void { this.onEntryChanged(); }

  private onEntryChanged(): void {
    const book = this.entry.book, toc = this.entry.toc;
    // The visible owner retires first on Back. Keep the departing visual data
    // until Navigation removes its lane. The unqualified actions stay fenced.
    if (book === undefined) return;
    if (toc !== this.sourceToc) {
      this.sourceToc = toc;
      this.bodyToc = toc;
    }
    if (book === this.sourceBook) return;
    const key = bookIdentity(book);
    const projectChapter = this.sourceBook === undefined || bookIdentity(this.sourceBook) !== key;
    this.sourceBook = book;
    this.bodyBook = book;
    if (projectChapter) {
      const identity = this.identity;
      void Promise.resolve().then((): void => {
        if (identity === this.identity && this.sourceBook !== undefined && bookIdentity(this.sourceBook) === key)
          this.ports?.projectCurrentChapter?.(identity);
      });
    }
  }

  private detailInputCurrent(key: string): boolean {
    return this.foreground && this.entry.book !== undefined && bookIdentity(this.entry.book) === key &&
      this.ports?.captureAction(this.identity)() === true;
  }

  build() {
    if (this.bodyBook !== undefined) this.detailSurface();
  }

  @Builder private detailSurface() {
    ForEach([bookIdentity(this.bodyBook!)], (key: string): void => {
      LocalBookDetail({
        book: this.bodyBook!,
        directoryFocusContext: this.foreground ? 'detail' : this.directoryRetained ? 'directory' : 'inactive',
        toc: this.bodyToc,
        currentChapterIndex: this.bodyBook!.contentKind === 'manga' ?
          this.bodyBook!.mangaPosition?.chapterIndex ?? -1 : this.entry.directoryCurrentChapterIndex,
        groupEnabled: this.entry.inBookshelf && this.ports?.openGroup !== undefined,
        downloadsEnabled: this.ports?.openDownloads !== undefined,
        sourceSwitchEnabled: this.detail.sourceSwitchEnabled(this.bodyBook!),
        headerTopSafeInset: this.headerTopSafeInset,
        readingEnabled: this.entry.verdict === 'readable',
        readingBlockedReason: remoteContentVerdictLabel(this.entry.verdict),
        inBookshelf: this.entry.inBookshelf,
        loadingMessage: this.entry.loadingMessage,
        catalogBusy: this.entry.catalogBusy,
        removalEnabled: this.mutationEnabled,
        removing: this.detail.removing(),
        adding: this.detail.admission(this.bodyBook!).adding,
        cancellingAdd: this.detail.admission(this.bodyBook!).cancelling,
        shelfMessage: this.detail.message(this.bodyBook!),
        isDetailActionCurrent: (): boolean => this.detailInputCurrent(key),
        captureDocumentSave: (): (() => boolean) => this.ports?.captureDocumentSave?.(this.identity) ?? (() => this.detailInputCurrent(key)),
        retainedShareFile: this.ports?.retainedShareFile,
        onContinue: this.ports?.openReading ?? (() => {}),
        onSelectChapter: (chapterIndex: number): void => { if (this.detailInputCurrent(key)) this.ports?.openReading(chapterIndex); },
        onOpenDirectory: this.ports?.openDirectory ?? (() => {}),
        onRetryCatalog: this.ports?.retryCatalog ?? (() => {}),
        onOpenDownloads: this.ports?.openDownloads ?? (() => {}),
        onOpenGroup: (focusId: string): void => this.ports?.openGroup?.(this.identity, focusId),
        onMoreBack: (handler: (() => boolean) | undefined, lease: string): void => {
          if (handler === undefined || this.detailInputCurrent(key)) this.ports?.registerMoreBack?.(handler, lease);
        },
        onSwitchSource: this.ports?.openSourceSwitch ?? (() => {}),
        admissionIdentity: this.identity,
        onRemove: (identity?: string): void => this.detail.request(identity),
        onCancelAdd: (identity?: string): void => this.detail.cancel(identity),
        onBack: (): void => { if (this.detailInputCurrent(key)) this.ports?.back(); },
      })
        .width('100%').height('100%')
        .focusable(this.foreground)
        .hitTestBehavior(this.foreground ? HitTestMode.Default : HitTestMode.None)
        .customProperty('readerLayoutDebugExcluded', !this.foreground)
        .accessibilityLevel(this.foreground ? 'auto' : 'no-hide-descendants');
    }, (key: string): string => key);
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
        ReaderRecoveryNotice({ grouped: this.grouped, follows: this.follows, layoutWidthVp: this.layoutWidthVp, tag: '书架', actionLabel: '', view: this.presentation.addRecovery()! });
      }
      if (this.presentation.removalRecovery() !== undefined) {
        ForEach([JSON.stringify([this.presentation.identity(), this.presentation.operationGeneration()])], (key: string): void => {
          ReaderRecoveryNotice({ grouped: this.grouped, follows: this.follows || this.presentation.addRecovery() !== undefined,
            layoutWidthVp: this.layoutWidthVp, tag: '书架', view: this.presentation.removalRecovery()!, actionLabel: '核对原操作',
            busy: this.presentation.reconciliationBusy(),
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
