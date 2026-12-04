import { LengthMetrics } from '@kit.ArkUI';
import { PageBackBar } from '../../../ui/chrome/PageBackBar';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { ReaderStandardPage } from '../../../ui/layout/ReaderStandardPage';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import { ReaderDialogHost } from '../../../ui/surfaces/ReaderDialogHost';
import { DialogActionView, ReaderDialogSurface } from '../../../ui/surfaces/ReaderDialogSurface';
import { newReaderLayoutModalId, publishReaderLayoutModal } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import { ReaderBottomSheet } from '../../../ui/surfaces/ReaderBottomSheet';
import { DownloadBookView, DownloadChapter, formatDownloadStorageBytes } from '../application/DownloadCore';
import type { SharedDownloadAction, SharedDownloadJob } from '../application/SharedDownloadCoordinator';
import {
  SharedDownloadPresentation, downloadInitialView, type DownloadPaint, type DownloadReadingEntry,
} from '../presentation/SharedDownloadPresentation';
import type {
  SharedDownloadReadingControl, SharedDownloadReadingFocus, SharedDownloadViewState,
} from '../presentation/SharedDownloadUiContract';

type Sheet = '' | 'filter' | 'storage' | 'actions' | 'range' | 'delete' | 'cleanup';
const MIB = 1024 * 1024;

@Component
export struct SharedDownloadScene {
  @ObjectLink @Watch('capturePaint') presentation: SharedDownloadPresentation;
  @Prop @Watch('capturePaint') active: boolean = true;
  @Prop covered: boolean = false;
  @Prop embeddedWide: boolean = false;
  @Prop headerTopSafeInset: number = 0;
  @Prop reduceMotion: boolean = false;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  isPaintCurrent: (() => boolean) | undefined = undefined;
  onBack: () => void = (): void => {};
  onTemporaryBackBridge: (handler: (() => boolean) | undefined, identity: string, blocksSettingsSwitch?: () => boolean) => void =
    (_handler, _identity, _blocks): void => {};
  onRead: (entry: DownloadReadingEntry) => void = (_entry): void => {};
  onFeedback: (message: string) => void = (_message): void => {};

  @State private view: SharedDownloadViewState = downloadInitialView();
  @State private paint: DownloadPaint = { rows: [], jobs: [], loading: false, error: '', storage: {}, storageBusy: false };
  @State private recovery: ReaderRecoveryView = { message: '', visible: false, canRetry: false, generation: 0 };
  @State private sheet: Sheet = '';
  @State private selected: number[] = [];
  @State private targetBook: string = '';
  @State private rangeFirst: string = '';
  @State private rangeLast: string = '';
  @State private sortTitle: boolean = false;
  @State private selecting: boolean = false;
  @State private selectedBooks: string[] = [];
  private identity: string = '';
  private mounted: boolean = false;
  private readonly books: ReaderArrayDataSource<DownloadBookView> = new ReaderArrayDataSource();
  private readonly chapters: ReaderArrayDataSource<DownloadChapter> = new ReaderArrayDataSource();
  private readonly dialogModalId: number = newReaderLayoutModalId();
  private readonly scroll: Scroller = new Scroller();
  private focus?: SharedDownloadReadingFocus;

  aboutToAppear(): void {
    this.mounted = true;
    this.capturePaint();
  }

  aboutToDisappear(): void {
    if (this.current()) this.saveView();
    this.mounted = false;
  }

  private capturePaint(): void {
    const identity = this.presentation.identity;
    if (!this.mounted || !this.active || this.isPaintCurrent?.() === false || !this.presentation.isCurrent(identity)) return;
    if (this.identity !== identity) {
      this.identity = identity;
      this.view = this.presentation.initialView();
      this.sheet = '';
      this.selecting = false;
      this.selectedBooks = [];
      this.focus = this.presentation.takeReadingFocus(identity);
      this.onTemporaryBackBridge((): boolean => this.consumeBack(), identity,
        (): boolean => this.sheet.length > 0 || this.selecting);
      this.restoreScroll(this.view.detailKey.length > 0 ? this.view.chapterScroll : this.view.listScroll);
    }
    this.paint = this.presentation.paint;
    this.recovery = this.presentation.recovery;
    this.reloadRows();
  }

  private current(): boolean {
    return this.active && !this.covered && this.isPaintCurrent?.() !== false && this.presentation.isCurrent(this.identity);
  }

  private reloadRows(): void {
    const query = this.view.query.trim().toLowerCase();
    const matches = this.paint.rows.filter(book => {
      const active = this.job(book)?.status === 'downloading' || book.running();
      const saved = book.saved();
      return (this.view.type === 'all' || this.view.type === book.kind) &&
        (query.length === 0 || `${book.book.title} ${book.book.author ?? ''}`.toLowerCase().includes(query)) &&
        (this.view.state === 'all' || (this.view.state === 'active' && active) ||
          (this.view.state === 'saved' && saved > 0) || (this.view.state === 'missing' && book.ready && saved < book.total()));
    });
    if (this.sortTitle) matches.sort((left, right) => left.book.title.localeCompare(right.book.title));
    this.books.replaceRows(matches);
    const chapters = this.detail()?.chapters ?? [];
    this.chapters.replaceRows(chapters);
    const focus = this.focus;
    if (focus !== undefined && this.view.detailKey === focus.bookKey &&
      chapters.some(chapter => chapter.index === focus.chapterIndex && chapter.chapterId === focus.chapterId)) {
      this.focus = undefined;
      const identity = this.identity;
      setTimeout((): void => {
        if (this.current() && identity === this.identity)
          this.getUIContext().getFocusController().requestFocus(this.readingId(focus.bookKey, focus.chapterIndex, focus.chapterId, focus.control));
      }, 0);
    }
  }

  private saveView(): void {
    if (!this.current()) return;
    const offset = this.scroll.currentOffset()?.yOffset;
    if (typeof offset === 'number' && Number.isFinite(offset)) {
      if (this.view.detailKey.length === 0) this.view.listScroll = offset;
      else this.view.chapterScroll = offset;
    }
    this.presentation.updateView(this.identity, this.view);
  }

  private restoreScroll(offset: number): void {
    const identity = this.identity;
    setTimeout((): void => {
      if (this.current() && this.identity === identity) this.scroll.scrollTo({ xOffset: 0, yOffset: offset });
    }, 0);
  }

  private openBook(book: DownloadBookView): void {
    if (!this.current()) return;
    if (this.selecting) {
      this.selectedBooks = this.selectedBooks.includes(book.key) ? this.selectedBooks.filter(key => key !== book.key) :
        this.selectedBooks.concat(book.key);
      return;
    }
    this.saveView();
    this.view = { query: this.view.query, type: this.view.type, state: this.view.state,
      detailKey: book.key, listScroll: this.view.listScroll, chapterScroll: 0 };
    this.presentation.updateView(this.identity, this.view);
    this.reloadRows();
    this.restoreScroll(0);
    if (!book.ready) void this.presentation.refreshBook(this.identity, book.book);
  }

  private consumeBack(): boolean {
    if (!this.current()) return false;
    if (this.sheet !== '') { this.sheet = ''; return true; }
    if (this.selecting) { this.selecting = false; this.selectedBooks = []; return true; }
    if (this.view.detailKey.length === 0) return false;
    this.saveView();
    this.view = { query: this.view.query, type: this.view.type, state: this.view.state,
      detailKey: '', listScroll: this.view.listScroll, chapterScroll: 0 };
    this.presentation.updateView(this.identity, this.view);
    this.reloadRows();
    this.restoreScroll(this.view.listScroll);
    return true;
  }

  private detail(): DownloadBookView | undefined { return this.paint.rows.find(book => book.key === this.view.detailKey); }
  private job(book: DownloadBookView): SharedDownloadJob | undefined { return this.paint.jobs.find(job => job.key === book.key); }
  private chosenBook(): DownloadBookView | undefined { return this.paint.rows.find(book => book.key === this.targetBook); }

  private chapterKey(book: string, chapter: number): string {
    const identity = this.paint.rows.find(row => row.key === book)?.book;
    return JSON.stringify([identity?.sourceId ?? '', identity?.bookId ?? '', chapter]);
  }

  private readingId(book: string, chapter: number, chapterId: string, control: SharedDownloadReadingControl): string {
    return 'reader-download:chapter-reading:' + JSON.stringify([this.chapterKey(book, chapter), chapterId, control]);
  }

  private chapterAction(book: DownloadBookView, chapter: DownloadChapter): void {
    if (!this.current()) return;
    this.selected = [chapter.index];
    this.targetBook = book.key;
    this.sheet = 'actions';
  }

  private openBookActions(book: DownloadBookView): void {
    if (!this.current()) return;
    this.selected = [];
    this.targetBook = book.key;
    this.sheet = 'actions';
  }

  private perform(action: SharedDownloadAction): void {
    if (!this.current()) return;
    const book = this.chosenBook();
    const books = this.selecting && this.targetBook.length === 0 ?
      this.paint.rows.filter(row => this.selectedBooks.includes(row.key)) : book === undefined ? [] : [book];
    const chapters = this.selected.length === 0 ? undefined :
      book?.chapters.filter(row => this.selected.includes(row.index) && row.navigable);
    this.sheet = '';
    this.selecting = false;
    this.selectedBooks = [];
    if (books.length > 0) void this.presentation.operate(this.identity, action, books, chapters, this.onFeedback);
  }

  private setRange(): void {
    const book = this.chosenBook();
    if (book === undefined) return;
    const first = Number(this.rangeFirst), last = Number(this.rangeLast);
    if (!Number.isInteger(first) || !Number.isInteger(last) || first < 1 || first > last || last > book.chapters.length) {
      this.onFeedback('请输入有效的起始章和结束章');
      return;
    }
    this.selected = book.chapters.slice(first - 1, last).filter(row => row.navigable).map(row => row.index);
    if (this.selected.length === 0) { this.onFeedback('此范围没有可下载的章节'); return; }
    this.perform('download');
  }

  private openReading(book: DownloadBookView, chapter: DownloadChapter, control: SharedDownloadReadingControl): void {
    if (!this.current()) return;
    this.saveView();
    void this.presentation.read(this.identity, book, chapter, control, this.onRead, this.onFeedback);
  }

  private bookCount(book: DownloadBookView): string {
    if (book.error.length > 0) return book.error;
    if (!book.ready) return '等待读取章节';
    if (book.book.sourceId === 'local') return `本地 ${book.total()} 章`;
    return `已下载 ${book.saved()} / ${book.total()} 章`;
  }

  @Builder
  line(label: string, value: string) {
    Row() {
      Text(label).fontSize(14).fontColor(readerAppColor('app.text.secondary', this.scheme));
      Blank();
      Text(value).fontSize(14).fontColor(readerAppColor('app.text.heading', this.scheme));
    }.width('100%').height(38);
  }

  @Builder
  button(label: string, id: string, invoke: () => void, destructive: boolean = false, enabled: boolean = true) {
    Button(label, { type: ButtonType.Normal }).id(id).constraintSize({ minHeight: 40 }).borderRadius(10)
      .fontSize(14).enabled(enabled)
      .fontColor(readerAppColor(destructive ? 'app.action.destructive' : 'TOK_PRIMARY_TEXT', this.scheme))
      .backgroundColor(readerAppColor(destructive ? 'app.action.destructiveSoft' : 'TOK_PRIMARY_SOFT', this.scheme))
      .onClick((): void => { if (this.current()) invoke(); });
  }

  @Builder
  bookRow(book: DownloadBookView) {
    ListItem() {
      Row({ space: 10 }) {
        Column({ space: 5 }) {
          Text(this.selecting && this.selectedBooks.includes(book.key) ? '✓ ' + book.book.title : book.book.title)
            .fontSize(16).fontWeight(FontWeight.Medium).maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontColor(readerAppColor('app.text.heading', this.scheme));
          if ((book.book.author ?? '').length > 0) {
            Text(book.book.author ?? '').fontSize(13).fontColor(readerAppColor('app.text.secondary', this.scheme));
          }
          Text(this.bookCount(book)).fontSize(13).fontColor(readerAppColor('app.text.secondary', this.scheme));
          if (this.job(book)?.status === 'downloading') {
            Text(`下载中 ${this.job(book)?.completedChapters ?? 0} / ${this.job(book)?.totalChapters ?? 0}`)
              .fontSize(13).fontColor(readerAppColor('app.status.good', this.scheme));
          } else if (this.job(book)?.status === 'failed') {
            Text(this.job(book)?.error ?? '下载失败').fontSize(13).fontColor(readerAppColor('app.action.destructive', this.scheme));
          }
        }.layoutWeight(1).alignItems(HorizontalAlign.Start).padding({ top: 10, bottom: 10 })
          .id('reader-download:book-title:' + book.key).focusable(true).onClick((): void => this.openBook(book));
        if (!this.selecting && book.book.sourceId !== 'local') {
          this.button('操作', 'reader-download:book-menu:' + book.key, (): void => this.openBookActions(book));
        }
      }.padding({ left: 12, right: 12 }).width('100%').backgroundColor(readerAppColor('TOK_SURFACE_SOLID', this.scheme)).borderRadius(12);
    }
  }

  @Builder
  chapterRow(chapter: DownloadChapter) {
    ListItem() {
      Row({ space: 8 }) {
        Column({ space: 4 }) {
          Text(chapter.title).fontSize(16).fontColor(readerAppColor('app.text.heading', this.scheme));
          if (chapter.navigable) {
            Text(chapter.label()).fontSize(13).fontColor(readerAppColor('app.text.secondary', this.scheme));
          }
        }.alignItems(HorizontalAlign.Start).layoutWeight(1).padding({ top: 9, bottom: 9 })
          .id(this.readingId(this.view.detailKey, chapter.index, chapter.chapterId, 'title'))
          .focusable(chapter.readable()).onClick((): void => {
            const book = this.detail();
            if (book !== undefined) this.openReading(book, chapter, 'title');
          });
        if (chapter.readable()) {
          this.button('阅读', this.readingId(this.view.detailKey, chapter.index, chapter.chapterId, 'action'), (): void => {
            const book = this.detail();
            if (book !== undefined) this.openReading(book, chapter, 'action');
          });
        }
        if (chapter.navigable && this.detail()?.book.sourceId !== 'local') {
          this.button('操作', 'reader-download:chapter-menu:' + this.chapterKey(this.view.detailKey, chapter.index), (): void => {
            const book = this.detail();
            if (book !== undefined) this.chapterAction(book, chapter);
          });
        }
      }.padding({ left: 12, right: 12 }).width('100%').border({ width: { bottom: 1 }, color: readerAppColor('TOK_ROW_DIVIDER', this.scheme) });
    }
  }

  @Builder
  listItems() {
    if (this.view.detailKey.length === 0) {
      ListItem() {
        Column({ space: 8 }) {
          TextInput({ text: this.view.query, placeholder: '搜索下载书籍' })
            .backgroundColor(readerAppColor('TOK_SURFACE_FIELD', this.scheme))
            .fontColor(readerAppColor('app.text.heading', this.scheme))
            .onChange((query: string): void => {
              this.view.query = query; this.reloadRows(); this.presentation.updateView(this.identity, this.view);
            });
          Row({ space: 8 }) {
            this.button('筛选', 'reader-download:filter', (): void => { this.sheet = 'filter'; });
            this.button(this.sortTitle ? '按书名' : '最近阅读', 'reader-download:sort', (): void => {
              this.sortTitle = !this.sortTitle; this.reloadRows();
            });
            this.button('存储管理', 'reader-download:storage', (): void => {
              this.sheet = 'storage'; void this.presentation.refreshStorage(this.identity);
            });
          }.width('100%');
        }.padding({ bottom: 8 });
      }
      if (this.paint.loading && this.paint.rows.length === 0) {
        ListItem() { ReaderPageState({ variant: 'inline', loading: true, title: '正在读取下载' }); }
      } else if (this.books.totalCount() === 0) {
        ListItem() {
          ReaderPageState({ variant: 'inline', title: this.paint.error || '暂无符合条件的书籍',
            actionLabel: '刷新', actionFocusId: 'reader-download:refresh',
            onAction: (_generation: number): void => { if (this.current()) void this.presentation.reload(this.identity); },
          });
        }
      }
      LazyForEach(this.books, (book: DownloadBookView) => { this.bookRow(book); },
        (book: DownloadBookView): string => JSON.stringify([book.key, book.ready, book.saved(), book.total(),
          this.job(book)?.revision, this.selecting, this.selectedBooks.includes(book.key)]));
    } else {
      ListItem() {
        Row({ space: 8 }) {
          Text(this.detail()?.book.title ?? '').layoutWeight(1).fontSize(18)
            .fontColor(readerAppColor('app.text.heading', this.scheme));
          if (this.detail()?.book.sourceId !== 'local') {
            this.button('选择区间', 'reader-download:range', (): void => {
              this.targetBook = this.view.detailKey; this.rangeFirst = '1';
              this.rangeLast = String(this.detail()?.chapters.length ?? 0); this.sheet = 'range';
            });
          }
        }.padding({ top: 4, bottom: 10 });
      }
      if (this.chapters.totalCount() === 0) {
        ListItem() {
          ReaderPageState({ variant: 'inline', title: this.detail()?.error || '暂无可显示的章节',
            actionLabel: '刷新', actionFocusId: 'reader-download:chapter-refresh',
            onAction: (_generation: number): void => {
              const book = this.detail();
              if (book !== undefined && this.current()) void this.presentation.refreshBook(this.identity, book.book);
            },
          });
        }
      }
      LazyForEach(this.chapters, (chapter: DownloadChapter) => { this.chapterRow(chapter); },
        (chapter: DownloadChapter): string => JSON.stringify([this.view.detailKey, chapter.index, chapter.chapterId,
          chapter.title, chapter.state, chapter.saved, chapter.readable()]));
    }
  }

  @Builder
  sheetBody() {
    Column({ space: 12 }) {
      if (this.sheet === 'filter') {
        Text('筛选').fontSize(20).fontColor(readerAppColor('app.text.heading', this.scheme));
        Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(8) } }) {
          this.button('全部状态', 'reader-download:filter-all', (): void => { this.view.state = 'all'; this.reloadRows(); });
          this.button('下载中', 'reader-download:filter-active', (): void => { this.view.state = 'active'; this.reloadRows(); });
          this.button('已下载', 'reader-download:filter-saved', (): void => { this.view.state = 'saved'; this.reloadRows(); });
          this.button('未下载', 'reader-download:filter-missing', (): void => { this.view.state = 'missing'; this.reloadRows(); });
          this.button('全部类型', 'reader-download:type-all', (): void => { this.view.type = 'all'; this.reloadRows(); });
          this.button('小说', 'reader-download:type-text', (): void => { this.view.type = 'text'; this.reloadRows(); });
          this.button('漫画', 'reader-download:type-manga', (): void => { this.view.type = 'manga'; this.reloadRows(); });
        }.width('100%');
        this.button('完成', 'reader-download:filter-done', (): void => { this.sheet = ''; this.saveView(); });
      } else if (this.sheet === 'storage') {
        Text('存储管理').fontSize(20).fontColor(readerAppColor('app.text.heading', this.scheme));
        this.line('已用', formatDownloadStorageBytes(this.paint.storage.totalBytes));
        this.line('保留下载', formatDownloadStorageBytes(this.paint.storage.retainedBytes));
        this.line('可清理缓存', formatDownloadStorageBytes(this.paint.storage.cleanableBytes));
        this.line('可用空间', formatDownloadStorageBytes(this.paint.storage.availableBytes));
        if (this.paint.policy !== undefined) {
          this.line('缓存上限', formatDownloadStorageBytes(this.paint.policy?.capacityBytes));
          Row({ space: 8 }) {
            ForEach([256, 512, 1024], (size: number): void => {
              this.button(size + ' MB', 'reader-download:limit:' + size, (): void => {
                const days = this.paint.policy?.expiryDays;
                if (days !== undefined) void this.presentation.storageAction(this.identity, { capacityBytes: size * MIB, expiryDays: days }, this.onFeedback);
              }, false, !this.paint.storageBusy);
            }, (size: number): string => size.toString());
          }
          this.line('自动清理', this.paint.policy?.expiryDays + ' 天');
          Row({ space: 8 }) {
            ForEach([7, 30, 90], (days: number): void => {
              this.button(days + ' 天', 'reader-download:expiry:' + days, (): void => {
                const bytes = this.paint.policy?.capacityBytes;
                if (bytes !== undefined) void this.presentation.storageAction(this.identity, { capacityBytes: bytes, expiryDays: days }, this.onFeedback);
              }, false, !this.paint.storageBusy);
            }, (days: number): string => days.toString());
          }
        }
        this.button('清理缓存', 'reader-download:storage-clean', (): void => { this.sheet = 'cleanup'; },
          true, !this.paint.storageBusy && (this.paint.storage.cleanableBytes ?? 0) > 0);
      } else if (this.sheet === 'actions') {
        Text(this.selected.length > 0 ? `章节操作 · 已选 ${this.selected.length}` :
          this.selecting ? `书籍操作 · 已选 ${this.selectedBooks.length}` : '书籍操作')
          .fontSize(20).fontColor(readerAppColor('app.text.heading', this.scheme));
        Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(8) } }) {
          this.button('下载', 'reader-download:sheet-action:download', (): void => this.perform('download'));
          this.button('暂停', 'reader-download:sheet-action:pause', (): void => this.perform('pause'));
          this.button('继续', 'reader-download:sheet-action:resume', (): void => this.perform('resume'));
          this.button('取消任务', 'reader-download:sheet-action:cancel', (): void => this.perform('cancel'));
          this.button('删除本地内容', 'reader-download:sheet-action:deleteLocal', (): void => { this.sheet = 'delete'; }, true);
        }.width('100%');
      } else if (this.sheet === 'range') {
        Text('下载区间').fontSize(20).fontColor(readerAppColor('app.text.heading', this.scheme));
        TextInput({ text: this.rangeFirst, placeholder: '起始章' }).type(InputType.Number).onChange((value: string): void => { this.rangeFirst = value; });
        TextInput({ text: this.rangeLast, placeholder: '结束章' }).type(InputType.Number).onChange((value: string): void => { this.rangeLast = value; });
        this.button('开始下载', 'reader-download:range-confirm', (): void => this.setRange());
      }
    }.alignItems(HorizontalAlign.Start).width('100%').padding(20);
  }

  private confirmationTitle(): string {
    if (this.sheet === 'cleanup') return '确认清理缓存';
    return this.selected.length > 0 ? `确认删除内容 · ${this.selected.length}章` : '确认删除内容';
  }

  private confirm(action: string): void {
    if (!this.current()) return;
    if (action !== 'confirm') { this.sheet = ''; return; }
    if (this.sheet === 'cleanup') {
      this.sheet = '';
      void this.presentation.storageAction(this.identity, undefined, this.onFeedback);
    } else this.perform('delete');
  }

  @Builder
  confirmation() {
    ReaderDialogHost({
      scheme: this.scheme, scrimRole: 'modal',
      overlayChromeToken: 'downloads:' + this.identity, overlayChromeOwner: 'downloads',
      overlayChromeMountId: this.identity, overlayChromeAccepts: (): boolean => this.current(),
      onDismiss: (): void => { if (this.current()) this.sheet = ''; },
      content: (width: number, _height: number): void => {
        ReaderDialogSurface({ specId: 'download-confirmation', containerWidthVp: width,
          title: this.confirmationTitle(), nativeId: 'reader-download:confirmation',
          actions: [
            new DialogActionView('cancel', '取消', 'default', true, true, 'reader-download:confirm-cancel'),
            new DialogActionView('confirm', '确认', 'danger', true, false, 'reader-download:confirm'),
          ],
          onAction: (action: string): void => this.confirm(action),
        });
      },
    }).onAppear((): void => publishReaderLayoutModal(this.dialogModalId, true, true, 0))
      .onDisAppear((): void => publishReaderLayoutModal(this.dialogModalId, false, false, 0));
  }

  build() {
    Stack() {
      ReaderStandardPage({
        variant: 'management', scrollOwner: 'native-list', scroller: this.scroll,
        floatingHeader: true, embeddedWide: this.embeddedWide, headerTopSafeInset: this.headerTopSafeInset,
        nativeListItems: (): void => { this.listItems(); },
        boundedOverlayVisible: this.recovery.visible,
        boundedOverlayContent: (): void => {
          ReaderRecoveryNotice({ view: this.recovery, actionLabel: '核对下载', focusIdPrefix: 'reader-download:recovery',
            onReconcile: (generation: number): void => {
              if (this.current()) void this.presentation.reconcile(this.identity, generation);
            },
          });
        },
        header: (): void => {
          PageBackBar({
            title: this.view.detailKey.length > 0 ? '章节下载' : '下载管理',
            backFocusId: 'reader-download:page-back', showBack: !this.embeddedWide || this.view.detailKey.length > 0,
            floating: true, centered: true, trailingWidthVp: 64,
            onBack: (): void => { if (this.current() && !this.consumeBack()) this.onBack(); },
            trailing: (): void => {
              if (this.view.detailKey.length === 0) {
                this.button(this.selecting ? '操作' : '管理', 'reader-download:manage', (): void => {
                  if (!this.selecting) this.selecting = true;
                  else if (this.selectedBooks.length > 0) {
                    this.targetBook = ''; this.selected = []; this.sheet = 'actions';
                  }
                });
              }
            },
          });
        },
      });
      ReaderBottomSheet({
        visible: this.sheet.length > 0 && this.sheet !== 'delete' && this.sheet !== 'cleanup' && this.active && !this.covered,
        specId: 'download-sheet', nativeId: 'reader-download:sheet', scheme: this.scheme, reduceMotion: this.reduceMotion,
        surfaceWidth: Math.min(460, readerWindowMetrics().windowRect.width || 390), drainPendingClose: true,
        hostTransientToast: true, content: (): void => { this.sheetBody(); },
        onRequestClose: (): void => { if (this.current()) { this.sheet = ''; this.saveView(); } },
      });
      if ((this.sheet === 'delete' || this.sheet === 'cleanup') && this.active && !this.covered) {
        this.confirmation();
      }
    }.width('100%').height('100%');
  }
}
