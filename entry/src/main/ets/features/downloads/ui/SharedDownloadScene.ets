import { LengthMetrics } from '@kit.ArkUI';
import { PageBackBar } from '../../../ui/chrome/PageBackBar';
import { ReaderSecondaryActionGroup, type ReaderSecondaryAction, type ReaderSecondaryChrome }
  from '../../../ui/chrome/ReaderSecondaryChrome';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { readerMotionAnimateParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { readerInteractiveSafeBottom } from '../../../ui/foundation/ReaderWindowMetrics';
import { readerDynamicSurfaceWidth } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { ReaderStandardPage } from '../../../ui/layout/ReaderStandardPage';
import { readerLayoutCarrierResponseRegion } from '../../../ui/layout/ReaderPageNativeAttributes';
import { ReaderPostLayoutFrame } from '../../../ui/layout/ReaderPostLayoutFrame';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderRecoveryAction } from '../../../ui/feedback/ReaderRecoveryAction';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import { READER_FEEDBACK_ACTION_MS, ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import { ReaderDialogHost } from '../../../ui/surfaces/ReaderDialogHost';
import { DialogActionView, ReaderDialogSurface } from '../../../ui/surfaces/ReaderDialogSurface';
import { newReaderLayoutModalId, publishReaderLayoutModal } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import { ReaderBottomSheet } from '../../../ui/surfaces/ReaderBottomSheet';
import { resolveSheetSpec } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { readerBottomSheetViewport } from '../../../ui/layout/ReaderOverlayGeometry';
import { DownloadBookView, DownloadChapter } from '../application/DownloadCore';
import type { SharedDownloadAction, SharedDownloadJob } from '../application/SharedDownloadCoordinator';
import {
  canReleaseDownloadRetention, canSelectDownloadBook, downloadChapterRowKey, downloadJobForBook, filterDownloadBookViews,
  resolveDownloadBookRowTrailingAction, resolveDownloadChapterRow, resolveEligibleBookCapabilities,
  isSharedDownloadActionAllowed, pruneSelectedBookKeysByInstance, resolveSharedDownloadSelectionDockCapabilities, resolveSharedDownloadSelectionDockPrimaryActions,
  resolveVisibleSelectableBookKeys, resolveVisibleSelectedBookKeys, resolveVisibleSelectedDownloadBooks,
  sortDownloadBookViews, toggleVisibleSelectAllBookKeys,
  type SharedDownloadActionCapabilities, type SharedDownloadSelectionDockPrimaryAction,
} from '../presentation/SharedDownloadActionPolicy';
import {
  clearFrozenChapterMenu, confirmFrozenChapterDelete, confirmFrozenRetentionRelease, dispatchFrozenChapterAction,
  freezeDownloadRangeDialog, openFrozenBookMenu, openFrozenChapterMenu, recheckLiveDownloadDispatchTarget,
  recheckLiveRetentionReleaseTarget, reconcileFrozenChapterMenu, requestFrozenChapterDelete,
  requestFrozenRetentionRelease, resolveFrozenChapterCapabilities, resolveFrozenChapterRead, resolveFrozenDownloadRange,
  type DownloadChapterMenuState, type DownloadSheetKind, type FrozenDownloadBookSelection,
  type FrozenDownloadChapterSelection, type FrozenDownloadDispatchTarget,
} from '../presentation/SharedDownloadChapterSelection';
import {
  SharedDownloadPresentation, downloadInitialView, type DownloadDetailRecoveryView, type DownloadPaint,
  type DownloadPolicy, type DownloadReadingEntry,
} from '../presentation/SharedDownloadPresentation';
import { DownloadBookRowModel, DownloadChapterRowModel } from '../presentation/SharedDownloadRowModels';
import {
  captureDownloadScroll, downloadScrollLayoutKey, downloadScrollRestoreDelta, SHARED_DOWNLOAD_SCROLL_TOP,
  type SharedDownloadFilterState, type SharedDownloadFilterType,
  type SharedDownloadReadingControl, type SharedDownloadReadingFocus, type SharedDownloadScrollSnapshot,
  type SharedDownloadViewState,
} from '../presentation/SharedDownloadUiContract';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderOptionGroup, type ReaderOptionChoice } from '../../../ui/controls/ReaderOptionGroup';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { SharedDownloadBookRow } from './SharedDownloadBookRow';
import { SharedDownloadChapterRow } from './SharedDownloadChapterRow';
import { SharedDownloadSheetContent } from './SharedDownloadSheetContent';
import { ReaderSearchField } from '../../../ui/controls/ReaderSearchField';
import { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';

type Sheet = DownloadSheetKind;

const DOWNLOAD_TYPE_TABS: ReaderOptionChoice[] = [
  { id: 'all', label: '全部', controlId: 'reader-download:tab-all' },
  { id: 'text', label: '小说', controlId: 'reader-download:tab-text' },
  { id: 'manga', label: '漫画', controlId: 'reader-download:tab-manga' },
];

const EMPTY_RECOVERY_VIEW: ReaderRecoveryView = { message: '', visible: false, canRetry: false, generation: 0 };
const EMPTY_DETAIL_RECOVERY: DownloadDetailRecoveryView = { view: EMPTY_RECOVERY_VIEW, busy: false };

interface DownloadDialogSize {
  width: number;
}

@Component
export struct SharedDownloadScene {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @ObjectLink @Watch('capturePaint') presentation: SharedDownloadPresentation;
  @Prop @Watch('capturePaint') active: boolean = true;
  @Prop @Watch('onCoveredChanged') covered: boolean = false;
  @Prop embeddedWide: boolean = false;
  @Prop headerTopSafeInset: number = 0;
  @Prop reduceMotion: boolean = false;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;
  secondaryChrome: ReaderSecondaryChrome | undefined = undefined;
  isPaintCurrent: (() => boolean) | undefined = undefined;
  onBack: () => void = (): void => {};
  onTemporaryBackBridge: (handler: (() => boolean) | undefined, identity: string, blocksSettingsSwitch?: () => boolean) => void =
    (_handler, _identity, _blocks): void => {};
  onRead: (entry: DownloadReadingEntry) => void = (_entry): void => {};
  onFeedback: (message: string) => void = (_message): void => {};

  @State private view: SharedDownloadViewState = downloadInitialView();
  @State private paint: DownloadPaint = { rows: [], jobs: [], loading: false, error: '', storage: {}, storageBusy: false, hydratingKeys: [] };
  @State private recovery: ReaderRecoveryView = EMPTY_RECOVERY_VIEW;
  @State private refreshRecovery: ReaderRecoveryView = EMPTY_RECOVERY_VIEW;
  @State private refreshRecoveryBusy: boolean = false;
  @State private detailRecoveries: ReadonlyMap<string, DownloadDetailRecoveryView> = new Map();
  @State private sheet: Sheet = '';
  @State private selected: number[] = [];
  @State private targetBook: string = '';
  @State private rangeFirst: string = '';
  @State private rangeLast: string = '';
  @State private sortTitle: boolean = false;
  // Selection only updates the mounted row's Props. Reloading or re-keying it would cancel its release feedback.
  @State private selecting: boolean = false;
  @State private selectedBooks: string[] = [];
  @State private primaryActionBusy: boolean = false;
  @State private bookCount: number = 0;
  @State private chapterCount: number = 0;
  @State private scrollCancelSeq: number = 0;
  @State private viewportWidth: number = 0;
  @State private contentWidth: number = 0;
  @State private deleteBookCount: number = 0;
  private identity: string = '';
  private selectedBookAddedAt: Map<string, number> = new Map();
  private deleteIdentity: string = '';
  private frozenChapters: FrozenDownloadChapterSelection | undefined = undefined;
  private frozenBooks: FrozenDownloadBookSelection | undefined = undefined;
  private rangeFrozenBook: FrozenDownloadChapterSelection | undefined = undefined;
  private mounted: boolean = false;
  private publishedRefreshFeedbackKey: string = '';
  private readonly transientFeedback: ReaderTransientFeedback = new ReaderTransientFeedback();
  private readonly books: ReaderArrayDataSource<DownloadBookRowModel> = new ReaderArrayDataSource();
  private readonly chapters: ReaderArrayDataSource<DownloadChapterRowModel> = new ReaderArrayDataSource();
  private readonly bookModels: Map<string, DownloadBookRowModel> = new Map();
  private readonly chapterModels: Map<string, DownloadChapterRowModel> = new Map();
  private readonly dialogModalId: number = newReaderLayoutModalId();
  private readonly scroll: Scroller = new Scroller();
  private startInset: number = 0;
  private scrollRestoreRequest: number = 0;
  private focus?: SharedDownloadReadingFocus;

  aboutToAppear(): void {
    this.mounted = true;
    this.capturePaint();
  }

  aboutToDisappear(): void {
    if (this.current()) this.saveView();
    if (this.identity.length > 0) this.onTemporaryBackBridge(undefined, this.identity);
    this.transientFeedback.reset();
    this.publishedRefreshFeedbackKey = '';
    this.mounted = false;
    this.primaryActionBusy = false;
    this.contentWidth = 0;
    this.scrollRestoreRequest += 1;
  }

  private onCoveredChanged(): void {
    if (this.covered) {
      this.transientFeedback.reset();
      this.publishedRefreshFeedbackKey = '';
    } else {
      this.publishRefreshFeedback();
    }
  }

  private menuState(): DownloadChapterMenuState {
    return {
      sheet: this.sheet,
      targetBook: this.targetBook,
      selected: this.selected,
      frozenChapters: this.frozenChapters,
      frozenBooks: this.frozenBooks,
      rangeFrozenBook: this.rangeFrozenBook,
      deleteIdentity: this.deleteIdentity,
      deleteBookCount: this.deleteBookCount > 0 ? this.deleteBookCount : undefined,
    };
  }

  private applyMenuState(
    next: DownloadChapterMenuState,
    clearBookSelection: boolean = false,
    actedBookKeys?: ReadonlySet<string>,
    keepEditing: boolean = false,
  ): void {
    this.sheet = next.sheet;
    this.targetBook = next.targetBook;
    this.selected = next.selected.slice();
    this.frozenChapters = next.frozenChapters;
    this.frozenBooks = next.frozenBooks;
    this.rangeFrozenBook = next.rangeFrozenBook;
    this.deleteIdentity = next.deleteIdentity;
    this.deleteBookCount = next.deleteBookCount ?? 0;
    if (clearBookSelection) {
      const remaining = actedBookKeys === undefined
        ? []
        : this.selectedBooks.filter((key: string): boolean => !actedBookKeys.has(key));
      if (actedBookKeys !== undefined) {
        for (const key of actedBookKeys) this.selectedBookAddedAt.delete(key);
      }
      const staySelecting = keepEditing && remaining.length > 0 &&
        resolveVisibleSelectedBookKeys(this.paint.rows, this.paint.jobs, this.view, remaining).length > 0;
      this.selecting = staySelecting;
      this.selectedBooks = staySelecting ? remaining : [];
      if (!staySelecting) this.selectedBookAddedAt.clear();
    }
  }

  private resetSelectionState(): void {
    this.applyMenuState(clearFrozenChapterMenu(), true);
  }

  private closeSheet(saveView: boolean = false): void {
    this.applyMenuState(clearFrozenChapterMenu());
    if (saveView) this.saveView();
  }

  private capturePaint(): void {
    const identity = this.presentation.identity;
    if (!this.mounted || !this.active || this.isPaintCurrent?.() === false || !this.presentation.isCurrent(identity)) {
      if (!this.active || this.isPaintCurrent?.() === false) {
        this.transientFeedback.reset();
        this.publishedRefreshFeedbackKey = '';
      }
      return;
    }
    if (this.identity !== identity) {
      if (this.identity.length > 0) this.onTemporaryBackBridge(undefined, this.identity);
      this.transientFeedback.reset();
      this.publishedRefreshFeedbackKey = '';
      this.identity = identity;
      this.primaryActionBusy = false;
      this.view = this.presentation.initialView();
      this.sortTitle = this.view.sortTitle === true;
      this.resetSelectionState();
      this.focus = this.presentation.takeReadingFocus(identity);
      this.onTemporaryBackBridge((): boolean => this.consumeBack(), identity,
        (): boolean => this.sheet.length > 0 || this.selecting);
      this.restoreScroll(this.view.detailKey.length > 0 ? this.view.chapterScroll : this.view.listScroll);
    }
    this.paint = this.presentation.paint;
    this.pruneRebuiltSelections();
    this.recovery = this.presentation.recovery;
    this.refreshRecovery = this.presentation.refreshRecovery;
    this.refreshRecoveryBusy = this.presentation.refreshRecoveryBusy;
    this.detailRecoveries = this.presentation.detailRecoveries;
    const wasBookRelease = this.sheet === 'releaseRetention' && this.frozenChapters === undefined;
    const wasBookDelete = this.sheet === 'delete' && this.frozenChapters === undefined;
    const reconciled = reconcileFrozenChapterMenu(
      this.menuState(),
      this.identity,
      this.paint.rows,
      this.paint.jobs,
      this.activeMenuFilter(),
    );
    if (reconciled.stale) {
      this.applyMenuState(reconciled.state);
      this.onFeedback(this.staleMenuMessage(wasBookRelease, wasBookDelete));
    }
    this.reloadRows();
    this.publishRefreshFeedback();
  }

  private staleMenuMessage(wasBookRelease: boolean, wasBookDelete: boolean): string {
    if (wasBookRelease) return '书籍或章节已变化，请重新选择要解除保留的内容';
    return wasBookDelete ? '书籍或章节已变化，请重新选择要删除的内容' : '目录已更新，请重新选择';
  }

  private current(): boolean {
    return this.active && !this.covered && this.isPaintCurrent?.() !== false && this.presentation.isCurrent(this.identity);
  }

  private assignView(patch: Partial<SharedDownloadViewState>): SharedDownloadViewState {
    const next: SharedDownloadViewState = {
      query: patch.query ?? this.view.query,
      type: patch.type ?? this.view.type,
      state: patch.state ?? this.view.state,
      detailKey: patch.detailKey ?? this.view.detailKey,
      listScroll: patch.listScroll ?? this.view.listScroll,
      chapterScroll: patch.chapterScroll ?? this.view.chapterScroll,
      sortTitle: patch.sortTitle ?? this.view.sortTitle === true,
    };
    this.view = next;
    return next;
  }

  private reloadRows(): void {
    const jobs = new Map<string, SharedDownloadJob>();
    for (const job of this.paint.jobs) jobs.set(job.key, job);
    const matches = sortDownloadBookViews(filterDownloadBookViews(this.paint.rows, this.paint.jobs, this.view), this.sortTitle);
    const activeBookKeys = new Set<string>();
    const bookModels = matches.map((book: DownloadBookView): DownloadBookRowModel => {
      activeBookKeys.add(book.key);
      const job = jobs.get(book.key);
      const existing = this.bookModels.get(book.key);
      if (existing !== undefined) {
        existing.syncFrom(book, job);
        return existing;
      }
      const created = new DownloadBookRowModel(book, job);
      this.bookModels.set(book.key, created);
      return created;
    });
    for (const key of Array.from(this.bookModels.keys())) {
      if (!activeBookKeys.has(key)) this.bookModels.delete(key);
    }
    this.books.syncRows(bookModels, (row: DownloadBookRowModel): string => row.key, (): boolean => false);
    this.bookCount = matches.length;
    const chapters = this.detail()?.chapters ?? [];
    const activeChapterKeys = new Set<string>();
    const chapterModels = chapters.map((chapter: DownloadChapter): DownloadChapterRowModel => {
      const key = downloadChapterRowKey(this.identity, this.view.detailKey, chapter);
      activeChapterKeys.add(key);
      const existing = this.chapterModels.get(key);
      if (existing !== undefined) {
        existing.syncFrom(chapter);
        return existing;
      }
      const created = new DownloadChapterRowModel(key, chapter);
      this.chapterModels.set(key, created);
      return created;
    });
    for (const key of Array.from(this.chapterModels.keys())) {
      if (!activeChapterKeys.has(key)) this.chapterModels.delete(key);
    }
    this.chapters.syncRows(chapterModels, (row: DownloadChapterRowModel): string => row.key, (): boolean => false);
    this.chapterCount = chapters.length;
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
    const list = this.view.detailKey.length === 0;
    const snapshot = captureDownloadScroll(this.scroll.currentOffset()?.yOffset, this.startInset,
      this.scrollLayoutKey(), list ? this.bookCount : this.chapterCount);
    if (snapshot !== undefined) {
      if (list) this.assignView({ listScroll: snapshot, sortTitle: this.sortTitle });
      else this.assignView({ chapterScroll: snapshot, sortTitle: this.sortTitle });
    } else {
      this.assignView({ sortTitle: this.sortTitle });
    }
    this.presentation.updateView(this.identity, this.view);
  }

  private scrollLayoutKey(): string {
    return downloadScrollLayoutKey(this.contentWidth, readerWindowMetrics().systemFontScale, this.embeddedWide,
      this.view.detailKey.length === 0 && this.sortTitle);
  }

  private restoreScroll(snapshot: SharedDownloadScrollSnapshot): void {
    const request = ++this.scrollRestoreRequest;
    const identity = this.identity;
    const detailKey = this.view.detailKey;
    const ui = this.getUIContext();
    ui.postFrameCallback(new ReaderPostLayoutFrame(ui, (): void => {
      if (!this.mounted || !this.current() || this.scrollRestoreRequest !== request || this.identity !== identity ||
        this.view.detailKey !== detailKey) return;
      const delta = downloadScrollRestoreDelta(snapshot, this.scroll.currentOffset()?.yOffset, this.startInset,
        this.scrollLayoutKey(), detailKey.length === 0 ? this.bookCount : this.chapterCount);
      // ArkUI scrollTo clamps negative absolute targets. List scrollBy keeps the inset-adjusted origin.
      if (delta === undefined) this.scroll.scrollEdge(Edge.Top);
      else if (delta !== 0) this.scroll.scrollBy(0, delta);
    }));
  }

  private updateListFilter(patch: Partial<SharedDownloadViewState>): void {
    const next = this.assignView({
      query: patch.query, state: patch.state, type: patch.type, sortTitle: patch.sortTitle, listScroll: SHARED_DOWNLOAD_SCROLL_TOP,
    });
    const wasBookRelease = this.sheet === 'releaseRetention' && this.frozenChapters === undefined;
    const wasBookDelete = this.sheet === 'delete' && this.frozenChapters === undefined;
    const reconciled = reconcileFrozenChapterMenu(
      this.menuState(),
      this.identity,
      this.paint.rows,
      this.paint.jobs,
      next.detailKey.length === 0 ? next : undefined,
    );
    if (reconciled.stale) {
      this.applyMenuState(reconciled.state);
      this.onFeedback(this.staleMenuMessage(wasBookRelease, wasBookDelete));
    }
    this.reloadRows();
    this.presentation.updateView(this.identity, next);
    if (next.detailKey.length === 0) this.restoreScroll(SHARED_DOWNLOAD_SCROLL_TOP);
  }

  private showDetail(detailKey: string): void {
    this.saveView();
    if (this.sheet.length > 0 || this.frozenChapters !== undefined || this.frozenBooks !== undefined ||
      this.rangeFrozenBook !== undefined || this.selected.length > 0 || this.targetBook.length > 0) {
      this.applyMenuState(clearFrozenChapterMenu());
    }
    // Only branch replacement supplies an animation clock. The page, its input
    // surface and the Scroller stay mounted while ListItem transitions run.
    const change = (): void => {
      this.assignView({ detailKey, chapterScroll: SHARED_DOWNLOAD_SCROLL_TOP });
      this.reloadRows();
    };
    const motion = detailKey.length > 0 ? 'app.navigation.push' : 'app.navigation.pop';
    try {
      this.getUIContext().animateTo(readerMotionAnimateParam(motion, this.reduceMotion), change);
    } catch (_) {
      if (this.view.detailKey !== detailKey) change();
    }
    this.presentation.updateView(this.identity, this.view);
    this.restoreScroll(detailKey.length > 0 ? SHARED_DOWNLOAD_SCROLL_TOP : this.view.listScroll);
    this.publishRefreshFeedback();
  }

  private openBook(book: DownloadBookView): void {
    if (!this.current()) return;
    if (this.selecting) {
      if (!canSelectDownloadBook(book)) return;
      if (this.selectedBooks.includes(book.key)) {
        this.selectedBooks = this.selectedBooks.filter(key => key !== book.key);
        this.selectedBookAddedAt.delete(book.key);
      } else {
        this.selectedBookAddedAt.set(book.key, book.book.addedAt ?? 0);
        this.selectedBooks = this.selectedBooks.concat(book.key);
      }
      return;
    }
    this.showDetail(book.key);
    if (!book.ready || (book.book.sourceId !== 'local' && book.book.contentKind === undefined))
      void this.presentation.refreshBook(this.identity, book.book);
  }

  private consumeBack(): boolean {
    if (!this.current()) return false;
    if (this.sheet !== '') { this.closeSheet(); return true; }
    if (this.selecting) { this.resetSelectionState(); return true; }
    if (this.view.detailKey.length === 0) return false;
    this.showDetail('');
    return true;
  }

  private detail(): DownloadBookView | undefined { return this.paint.rows.find(book => book.key === this.view.detailKey); }
  private canManageChapters(): boolean {
    const book = this.detail();
    return book !== undefined && book.confirmed && canSelectDownloadBook(book);
  }

  private chosenBook(): DownloadBookView | undefined { return this.paint.rows.find(book => book.key === this.targetBook); }

  private activeMenuFilter(): SharedDownloadViewState | undefined {
    return this.view.detailKey.length === 0 ? this.view : undefined;
  }

  private visibleSelectedBooks(): DownloadBookView[] {
    return resolveVisibleSelectedDownloadBooks(
      this.paint.rows,
      this.paint.jobs,
      this.view,
      this.selectedBooks,
      this.sortTitle,
    );
  }

  private visibleSelectedBookCount(): number {
    return resolveVisibleSelectedBookKeys(
      this.paint.rows,
      this.paint.jobs,
      this.view,
      this.selectedBooks,
    ).length;
  }

  private targetBooks(): DownloadBookView[] {
    if (this.selecting && this.targetBook.length === 0) {
      return this.visibleSelectedBooks();
    }
    const book = this.chosenBook();
    if (book === undefined) return [];
    if (this.view.detailKey.length === 0) {
      return filterDownloadBookViews([book], this.paint.jobs, this.view);
    }
    return [book];
  }

  private actionCapabilities(): SharedDownloadActionCapabilities {
    return resolveFrozenChapterCapabilities(
      this.menuState(),
      this.identity,
      this.paint.rows,
      this.paint.jobs,
      this.targetBooks(),
      this.activeMenuFilter(),
    );
  }

  private chapterKey(book: string, chapter: number): string {
    const identity = this.paint.rows.find(row => row.key === book)?.book;
    return JSON.stringify([identity?.sourceId ?? '', identity?.bookId ?? '', chapter]);
  }

  private readingId(book: string, chapter: number, chapterId: string, control: SharedDownloadReadingControl): string {
    return 'reader-download:chapter-reading:' + JSON.stringify([this.chapterKey(book, chapter), chapterId, control]);
  }

  private openBookByKey(key: string): void {
    const book = this.paint.rows.find((row: DownloadBookView): boolean => row.key === key);
    if (book !== undefined) this.openBook(book);
  }

  private activateChapterByKey(index: number, key: string, control?: SharedDownloadReadingControl): void {
    const book = this.detail();
    if (!this.current() || book === undefined) return;
    if (control !== undefined && this.frozenChapters !== undefined) {
      const readResult = resolveFrozenChapterRead(this.menuState(), this.identity, this.paint.rows);
      if (readResult.stale) {
        this.applyMenuState(readResult.nextState);
        this.onFeedback('目录已更新，请重新选择');
        return;
      }
      if (readResult.accepted && readResult.book !== undefined && readResult.chapter !== undefined) {
        this.applyMenuState(readResult.nextState);
        this.saveView();
        void this.presentation.read(this.identity, readResult.book, readResult.chapter, control, this.onRead, this.onFeedback);
      }
      return;
    }
    const chapter = resolveDownloadChapterRow(this.identity, book, index, key);
    if (chapter === undefined) return;
    if (control !== undefined) {
      if (!book.confirmed || !chapter.readable()) return;
      this.saveView();
      void this.presentation.read(this.identity, book, chapter, control, this.onRead, this.onFeedback);
      return;
    }
    const opened = openFrozenChapterMenu(this.identity, book, chapter);
    if (opened !== undefined) {
      this.applyMenuState(opened);
    } else if (!book.confirmed) {
      this.onFeedback('目录仍在刷新确认，请稍后再试');
    }
  }

  private hasMangaSelection(): boolean {
    const selected = this.targetBooks();
    return selected.some((book: DownloadBookView): boolean => book.kind === 'manga');
  }

  private canReleaseRetentionForMenu(): boolean {
    const selected = this.targetBooks();
    const filter = this.activeMenuFilter();
    const frozenChapters = this.frozenChapters;
    if (frozenChapters !== undefined) {
      const book = this.paint.rows.find((row: DownloadBookView): boolean => row.key === frozenChapters.bookKey);
      if (book === undefined) return false;
      const chapters = book.chapters.filter((row: DownloadChapter): boolean =>
        frozenChapters.chapters.some((snap) => snap.index === row.index && snap.chapterId === row.chapterId));
      return canReleaseDownloadRetention([book], chapters);
    }
    const visible = filter === undefined ? selected : filterDownloadBookViews(selected, this.paint.jobs, filter);
    return canReleaseDownloadRetention(visible);
  }

  private performBookRowPrimaryAction(key: string): void {
    if (!this.current()) return;
    const book = this.paint.rows.find((row: DownloadBookView): boolean => row.key === key);
    if (book === undefined) return;
    const candidate = this.paint.jobs.find((item: SharedDownloadJob): boolean => item.key === book.key);
    const job = downloadJobForBook(book, candidate);
    const caps = resolveEligibleBookCapabilities(book, job);
    const rowAction = resolveDownloadBookRowTrailingAction({
      selectable: canSelectDownloadBook(book),
      manageable: canSelectDownloadBook(book) || caps.canCancel,
      jobStatus: job?.status,
      hasQueued: book.hasQueued(),
      hasInProgress: book.hasInProgress(),
      hasPaused: book.hasPaused(),
      hasFailed: book.hasFailed(),
      canPause: caps.canPause,
      canResume: caps.canResume,
      canDownload: caps.canDownload,
    });
    if (rowAction.kind === 'manage' || !rowAction.enabled) {
      this.openBookActions(book);
      return;
    }
    const targetAction: SharedDownloadAction = rowAction.kind === 'pause'
      ? 'pause'
      : rowAction.kind === 'resume'
        ? 'resume'
        : (caps.canResume ? 'resume' : 'download');
    const filter = this.activeMenuFilter();
    const visible = filter === undefined ? [book] : filterDownloadBookViews([book], this.paint.jobs, filter);
    if (visible.length === 0) return;
    const frozenMenu = openFrozenBookMenu(this.identity, visible, this.paint.jobs, filter, book.key);
    if (frozenMenu === undefined) return;
    const initiatedDetailKey = this.view.detailKey;
    const dispatched = dispatchFrozenChapterAction(
      frozenMenu, this.identity, this.paint.rows, this.paint.jobs, targetAction, visible, filter, false,
    );
    if (dispatched.stale) {
      this.onFeedback('目录已更新，请重新选择');
      return;
    }
    if (!dispatched.accepted) return;
    void this.presentation.operate(this.identity, targetAction, dispatched.books, dispatched.chapters, this.onFeedback, {
      targets: dispatched.targets,
      recheckBook: (target: FrozenDownloadDispatchTarget, currentAction: SharedDownloadAction): boolean =>
        this.isDispatchTargetStillLive(target, currentAction, initiatedDetailKey),
    });
  }

  private openBookActionsByKey(key: string): void {
    const book = this.paint.rows.find((row: DownloadBookView): boolean => row.key === key);
    if (book !== undefined) this.openBookActions(book);
  }

  private openBookActions(book: DownloadBookView): void {
    if (!this.current()) return;
    const filter = this.activeMenuFilter();
    const visible = filter === undefined ? [book] : filterDownloadBookViews([book], this.paint.jobs, filter);
    if (visible.length === 0) return;
    const opened = openFrozenBookMenu(this.identity, visible, this.paint.jobs, filter, book.key);
    if (opened !== undefined) {
      this.applyMenuState(opened);
    }
  }

  private visibleSelectableBookKeys(): string[] {
    return resolveVisibleSelectableBookKeys(this.paint.rows, this.paint.jobs, this.view, this.sortTitle);
  }

  private allVisibleSelected(): boolean {
    const keys = this.visibleSelectableBookKeys();
    return keys.length > 0 && keys.every(key => this.selectedBooks.includes(key));
  }

  private pruneRebuiltSelections(): void {
    if (this.selectedBooks.length === 0) return;
    const pruned = pruneSelectedBookKeysByInstance(this.paint.rows, this.selectedBooks, this.selectedBookAddedAt);
    if (pruned.length !== this.selectedBooks.length) {
      const kept = new Set<string>(pruned);
      for (const key of this.selectedBooks) {
        if (!kept.has(key)) this.selectedBookAddedAt.delete(key);
      }
      this.selectedBooks = pruned;
    }
  }

  private toggleSelectAllBooks(): void {
    if (!this.current()) return;
    const keys = this.visibleSelectableBookKeys();
    if (keys.length === 0) return;
    const next = toggleVisibleSelectAllBookKeys(keys, this.selectedBooks);
    const nextSet = new Set<string>(next);
    const rowByKey = new Map<string, DownloadBookView>(
      this.paint.rows.map((row: DownloadBookView): [string, DownloadBookView] => [row.key, row]),
    );
    for (const key of next) {
      if (!this.selectedBookAddedAt.has(key)) {
        const live = rowByKey.get(key);
        if (live !== undefined) this.selectedBookAddedAt.set(key, live.book.addedAt ?? 0);
      }
    }
    for (const key of this.selectedBooks) {
      if (!nextSet.has(key)) this.selectedBookAddedAt.delete(key);
    }
    this.selectedBooks = next;
  }

  private detailSavedSummary(book: DownloadBookView | undefined): string {
    if (book === undefined) return '';
    if (!book.ready) {
      if (this.paint.hydratingKeys.includes(book.key)) return '正在读取章节';
      return book.error.length > 0 ? book.error : '暂无可显示的章节';
    }
    if (book.book.sourceId === 'local') return `本地 ${book.total()} 章`;
    return `已下载 ${book.saved()} / ${book.total()} 章`;
  }

  private isDispatchTargetStillLive(
    target: FrozenDownloadDispatchTarget,
    action: SharedDownloadAction,
    initiatedDetailKey: string,
  ): boolean {
    if (!this.current()) return false;
    if (this.view.detailKey !== initiatedDetailKey) return false;
    const liveFilter = initiatedDetailKey.length === 0 ? this.view : undefined;
    return recheckLiveDownloadDispatchTarget(
      target,
      action,
      this.presentation.paint.rows,
      this.presentation.paint.jobs,
      liveFilter,
    ) !== undefined;
  }

  private perform(action: SharedDownloadAction): void {
    void this.dispatchAction(action);
  }

  private async dispatchAction(action: SharedDownloadAction, dockPrimary: boolean = false): Promise<void> {
    if (!this.current()) return;
    const initiatedDetailKey = this.view.detailKey;
    const selected = this.targetBooks();
    const result = dispatchFrozenChapterAction(this.menuState(), this.identity, this.paint.rows, this.paint.jobs,
      action, selected, this.activeMenuFilter(), dockPrimary);
    if (result.stale) {
      this.applyMenuState(result.nextState);
      this.onFeedback('目录已更新，请重新选择');
      return;
    }
    if (!result.accepted) return;
    const opposite = action === 'resume' ? 'download' : 'resume';
    const keepEditing = dockPrimary && isSharedDownloadActionAllowed(opposite,
      resolveSharedDownloadSelectionDockCapabilities(selected, this.paint.jobs));
    const actedBookKeys = new Set<string>();
    for (const book of result.books) {
      if (!keepEditing || !isSharedDownloadActionAllowed(opposite,
        resolveSharedDownloadSelectionDockCapabilities([book], this.paint.jobs))) actedBookKeys.add(book.key);
    }
    this.applyMenuState(result.nextState, true, actedBookKeys, keepEditing);
    await this.presentation.operate(this.identity, action, result.books, result.chapters, this.onFeedback, {
      targets: result.targets,
      recheckBook: (target: FrozenDownloadDispatchTarget, currentAction: SharedDownloadAction): boolean =>
        this.isDispatchTargetStillLive(target, currentAction, initiatedDetailKey),
    });
  }

  private setRange(): void {
    const result = resolveFrozenDownloadRange(
      this.identity,
      this.paint.rows,
      this.rangeFrozenBook,
      Number(this.rangeFirst),
      Number(this.rangeLast),
    );
    if (result.stale) {
      this.closeSheet();
      this.onFeedback('目录已更新，请重新选择');
      return;
    }
    if (result.invalidRange) {
      this.onFeedback('请输入有效的起始章和结束章');
      return;
    }
    if (result.empty || result.frozenChapters === undefined) {
      this.onFeedback('此范围没有可下载的章节');
      return;
    }
    this.frozenChapters = result.frozenChapters;
    this.rangeFrozenBook = undefined;
    this.selected = result.frozenChapters.chapters.map(row => row.index);
    this.perform('download');
  }

  private sheetWidth(): number {
    const width = this.viewportWidth > 0 ? this.viewportWidth :
      (this.metricsRevision >= 0 ? readerWindowMetrics().windowRect.width : 0);
    return readerDynamicSurfaceWidth(resolveSheetSpec('download-sheet').maxWidth, width > 0 ? width : 390);
  }

  private sheetContentWidth(): number {
    const spec = resolveSheetSpec('download-sheet');
    const viewportWidth = readerBottomSheetViewport(readerWindowMetrics()).viewport.width;
    const sheetWidth = this.sheetWidth();
    const resolvedWidth = viewportWidth > 0 ? Math.min(sheetWidth, viewportWidth) : sheetWidth;
    return Math.max(0, resolvedWidth - 2 * spec.horizontalInset);
  }

  private booksCurrent(): boolean { return this.current() && this.view.detailKey.length === 0; }
  private chaptersCurrent(): boolean { return this.current() && this.view.detailKey.length > 0; }

  @Builder
  private filterButtonIcon() {
    ReaderSymbolIcon({
      symbol: readerUiSymbol('filter'),
      iconSize: 14,
      iconColor: readerAppColor(this.view.state !== 'all' ? 'TOK_PRIMARY_DARK' : 'TOK_INK', this.scheme),
    });
  }

  @Builder
  private sortButtonIcon() {
    ReaderSymbolIcon({
      symbol: readerUiSymbol(this.sortTitle ? 'list' : 'clock'),
      iconSize: 14,
      iconColor: readerAppColor('TOK_INK', this.scheme),
    });
  }

  @Builder
  private storageButtonIcon() {
    ReaderSymbolIcon({
      symbol: readerUiSymbol('storage'),
      iconSize: 14,
      iconColor: readerAppColor('TOK_INK', this.scheme),
    });
  }

  @Builder
  listItems() {
    if (this.view.detailKey.length === 0) {
      ListItem() {
        Column({ space: 10 }) {
          ReaderSearchField({
            editingHost: this.editingHost,
            variant: 'pageForm',
            mode: 'live',
            text: this.view.query,
            colorScheme: this.scheme,
            editingCurrent: (): boolean => this.booksCurrent(),
            placeholder: '搜索下载书籍',
            accessibilityLabel: '按书名、作者或书源筛选下载书籍',
            clearAccessibilityLabel: '清除搜索',
            onTextChange: (query: string): void => { if (this.booksCurrent()) this.updateListFilter({ query }); },
            onClear: (): void => { if (this.booksCurrent()) this.updateListFilter({ query: '' }); },
          });
          ReaderOptionGroup({
            variant: 'groove',
            radiusKind: 'rect',
            choices: DOWNLOAD_TYPE_TABS,
            selectedId: this.view.type,
            availableWidth: this.contentWidth,
            groupAccessibilityLabel: '书籍类型',
            actionEnabled: true,
            onSelect: (type: string): void => {
              if (this.booksCurrent()) this.updateListFilter({ type: type as SharedDownloadFilterType });
            },
          });
          Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.SpaceBetween, alignItems: ItemAlign.Center,
            space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(6) } }) {
            Row({ space: 8 }) {
              ReaderButton({
                label: '筛选',
                focusId: 'reader-download:filter',
                variant: this.view.state !== 'all' ? 'tonal' : 'subtle',
                visualSize: 'small',
                scheme: this.scheme,
                actionEnabled: true,
                actionAccessibilityLabel: this.view.state !== 'all' ? '筛选，已启用状态过滤' : '筛选',
                leading: (): void => { this.filterButtonIcon(); },
                onAction: (): void => { if (this.booksCurrent()) this.sheet = 'filter'; },
              });
              ReaderButton({
                label: this.sortTitle ? '按书名' : '最近阅读',
                focusId: 'reader-download:sort',
                variant: 'subtle',
                visualSize: 'small',
                scheme: this.scheme,
                actionEnabled: true,
                actionAccessibilityLabel: this.sortTitle ? '当前按书名排序，点击切换为最近阅读' : '当前按最近阅读排序，点击切换为按书名',
                leading: (): void => { this.sortButtonIcon(); },
                onAction: (): void => {
                  if (!this.booksCurrent()) return;
                  this.sortTitle = !this.sortTitle;
                  this.updateListFilter({ sortTitle: this.sortTitle });
                },
              });
            }.alignItems(VerticalAlign.Center);

            Row({ space: 8 }) {
              Text(this.paint.loading && this.paint.rows.length === 0 ? '0 本' : `${this.bookCount} 本`)
                .fontSize(12)
                .lineHeight('16fp')
                .fontFeature('"tnum" 1')
                .fontColor(readerAppColor('TOK_MUTED', this.scheme))
                .opacity(this.paint.loading && this.paint.rows.length === 0 ? 0 : 1)
                .accessibilityLevel(this.paint.loading && this.paint.rows.length === 0 ? 'no' : 'auto');
              ReaderButton({
                label: '存储管理',
                focusId: 'reader-download:storage',
                variant: 'subtle',
                visualSize: 'small',
                scheme: this.scheme,
                actionEnabled: true,
                leading: (): void => { this.storageButtonIcon(); },
                onAction: (): void => {
                  if (!this.booksCurrent()) return;
                  this.sheet = 'storage';
                  void this.presentation.refreshStorage(this.identity);
                },
              });
            }.alignItems(VerticalAlign.Center);
          }.width('100%');
        }.width('100%');
      }.transition(TransitionEffect.OPACITY);
      if (this.paint.loading && this.paint.rows.length === 0) {
        ListItem() {
          ReaderPageState({ variant: 'inline', padded: false, loading: true, title: '正在读取下载' });
        }.transition(TransitionEffect.OPACITY);
      } else if (this.bookCount === 0) {
        ListItem() {
          ReaderPageState({ variant: 'inline', padded: false, title: this.paint.error || '暂无符合条件的书籍',
            actionLabel: '刷新', actionFocusId: 'reader-download:refresh',
            onAction: (_generation: number): void => { if (this.booksCurrent()) void this.presentation.reload(this.identity); },
          });
        }.transition(TransitionEffect.OPACITY);
      }
      LazyForEach(this.books, (row: DownloadBookRowModel) => {
        ListItem() {
          SharedDownloadBookRow({
            scrollCancelSeq: this.scrollCancelSeq, reduceMotion: this.reduceMotion,
            model: row,
            selecting: this.selecting,
            selected: this.selectedBooks.includes(row.key),
            isCurrent: (): boolean => this.booksCurrent(),
            onOpen: (): void => this.openBookByKey(row.key),
            onPrimaryAction: (): void => this.performBookRowPrimaryAction(row.key),
            onActions: (): void => this.openBookActionsByKey(row.key),
          });
        }.transition(TransitionEffect.OPACITY);
      }, (row: DownloadBookRowModel): string => this.books.renderKey(row));
    } else {
      ListItem() {
        Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center,
          space: { main: LengthMetrics.vp(12), cross: LengthMetrics.vp(8) } }) {
          Column({ space: 4 }) {
            Text(this.detail()?.book.title ?? '').fontSize(17).lineHeight('22fp').fontWeight(FontWeight.Medium)
              .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
              .fontColor(readerAppColor('app.text.heading', this.scheme));
            Text(this.detailSavedSummary(this.detail())).fontSize(12.5).lineHeight('17fp')
              .fontFeature('"tnum" 1')
              .fontColor(readerAppColor('app.text.secondary', this.scheme));
          }.width(this.systemFontScale >= 1.6 ? '100%' : undefined).flexGrow(1).alignItems(HorizontalAlign.Start);
          if (this.detail()?.book.sourceId !== 'local') {
            ReaderButton({
              label: '选择区间',
              focusId: 'reader-download:range',
              variant: 'tonal',
              visualSize: 'small',
              scheme: this.scheme,
              actionEnabled: this.canManageChapters() && this.detail()?.ready === true && (this.detail()?.chapters.length ?? 0) > 0,
              onAction: (): void => {
                const book = this.detail();
                if (!this.chaptersCurrent() || book === undefined) return;
                const frozenRange = freezeDownloadRangeDialog(this.identity, book);
                if (frozenRange === undefined) return;
                const cleared = clearFrozenChapterMenu(this.view.detailKey);
                this.applyMenuState({
                  sheet: 'range',
                  targetBook: cleared.targetBook,
                  selected: cleared.selected,
                  frozenChapters: cleared.frozenChapters,
                  rangeFrozenBook: frozenRange,
                  deleteIdentity: cleared.deleteIdentity,
                });
                this.rangeFirst = '1';
                this.rangeLast = String(frozenRange.chapters.length);
              },
            });
          }
        }.width('100%').padding(14).borderRadius(14)
          .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
          .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
          .margin({ top: 4, bottom: 10 });
      }.transition(TransitionEffect.OPACITY);
      if (this.chapterCount === 0) {
        ListItem() {
          if ((this.detail() === undefined && this.paint.loading) ||
            (this.detail() !== undefined && this.paint.hydratingKeys.includes(this.detail()!.key))) {
            ReaderPageState({ variant: 'inline', padded: false, loading: true, title: '正在读取章节' });
          } else {
            ReaderPageState({ variant: 'inline', padded: false,
              title: this.detail()?.error || this.paint.error || '暂无可显示的章节',
              actionLabel: '刷新', actionFocusId: 'reader-download:chapter-refresh',
              onAction: (_generation: number): void => {
                const book = this.detail();
                if (!this.chaptersCurrent()) return;
                if (this.paint.error.length > 0) void this.presentation.reload(this.identity);
                else if (book !== undefined) void this.presentation.refreshBook(this.identity, book.book);
              },
            });
          }
        }.transition(TransitionEffect.OPACITY);
      }
      LazyForEach(this.chapters, (row: DownloadChapterRowModel) => {
        ListItem() {
          SharedDownloadChapterRow({
            scrollCancelSeq: this.scrollCancelSeq, reduceMotion: this.reduceMotion,
            model: row,
            sourceId: this.detail()?.book.sourceId ?? '',
            titleControlId: this.readingId(this.view.detailKey, row.index, row.chapterId, 'title'),
            actionControlId: this.readingId(this.view.detailKey, row.index, row.chapterId, 'action'),
            menuControlId: 'reader-download:chapter-menu:' + this.chapterKey(this.view.detailKey, row.index),
            menuEnabled: this.canManageChapters(),
            isCurrent: (): boolean => this.chaptersCurrent(),
            onRead: (control: SharedDownloadReadingControl): void => this.activateChapterByKey(row.index, row.key, control),
            onActions: (): void => this.activateChapterByKey(row.index, row.key),
          });
        }.transition(TransitionEffect.OPACITY);
      }, (row: DownloadChapterRowModel): string => this.chapters.renderKey(row));
    }
  }

  @Builder
  sheetBody() {
    SharedDownloadSheetContent({
      sheet: this.sheet,
      availableWidth: this.sheetContentWidth(),
      filterState: this.view.state,
      filterType: this.view.type,
      storage: this.paint.storage,
      policy: this.paint.policy,
      storageBusy: this.paint.storageBusy,
      selectedCount: this.selected.length,
      selecting: this.selecting,
      selectedBookCount: this.visibleSelectedBookCount(),
      rangeFirst: this.rangeFirst,
      rangeLast: this.rangeLast,
      capabilities: this.actionCapabilities(),
      canReleaseRetention: this.canReleaseRetentionForMenu(),
      hasMangaSelection: this.hasMangaSelection(),
      isCurrent: (): boolean => this.current(),
      onClose: (): void => { if (this.current()) this.closeSheet(true); },
      onSelectState: (state: SharedDownloadFilterState): void => this.updateListFilter({ state }),
      onSelectType: (type: SharedDownloadFilterType): void => this.updateListFilter({ type }),
      onDoneFilter: (): void => { this.closeSheet(true); },
      onConfigurePolicy: (policy: DownloadPolicy): void => {
        void this.presentation.storageAction(this.identity, policy, this.onFeedback);
      },
      onRequestCleanup: (): void => { this.sheet = 'cleanup'; },
      onPerformAction: (action: SharedDownloadAction): void => this.perform(action),
      onRequestReleaseRetention: (): void => { this.requestSelectedBooksRetentionRelease(); },
      onRequestDelete: (): void => { this.requestSelectedBooksDelete(); },
      onChangeRangeFirst: (value: string): void => { this.rangeFirst = value; },
      onChangeRangeLast: (value: string): void => { this.rangeLast = value; },
      onConfirmRange: (): void => this.setRange(),
    });
  }

  private confirmationTitle(): string {
    if (this.sheet === 'cleanup') return '确认清理缓存';
    if (this.sheet === 'releaseRetention') {
      if (this.selected.length > 0) return `确认解除长期保留 · ${this.selected.length}章`;
      return this.deleteBookCount > 0 ? `确认解除长期保留 · ${this.deleteBookCount}本` : '确认解除长期保留';
    }
    if (this.selected.length > 0) return `确认删除内容 · ${this.selected.length}章`;
    return this.deleteBookCount > 0 ? `确认删除内容 · ${this.deleteBookCount}本` : '确认删除内容';
  }

  private confirmationMessage(): string {
    if (this.sheet === 'cleanup') {
      return '将清理可回收的普通阅读缓存；已长期保留的下载内容、书架、阅读进度与书签会保留。';
    }
    if (this.sheet === 'releaseRetention') {
      return '解除后，已下载的漫画内容将转为普通阅读缓存，仍可离线阅读，但会在空间不足或超过有效期时按普通缓存规则自动清理。不会删除当前文件、书架记录或阅读进度。';
    }
    return '将删除所选已下载内容（包括长期保留的下载），不会删除书架记录、阅读进度或书签。';
  }

  private confirmationLabel(): string {
    if (this.sheet === 'releaseRetention') return '解除保留';
    if (this.sheet === 'delete') return '删除';
    return '确认';
  }

  private confirm(action: string): void {
    if (!this.current()) return;
    if (action !== 'confirm') { this.closeSheet(); return; }
    if (this.sheet === 'cleanup') {
      this.closeSheet();
      void this.presentation.storageAction(this.identity, undefined, this.onFeedback);
    } else if (this.sheet === 'releaseRetention') {
      const wasChapterSelection = this.frozenChapters !== undefined;
      const initiatedDetailKey = this.view.detailKey;
      const result = confirmFrozenRetentionRelease(
        this.menuState(),
        this.identity,
        this.paint.rows,
        this.paint.jobs,
        this.targetBooks(),
        this.activeMenuFilter(),
      );
      if (result.stale) {
        this.applyMenuState(result.nextState);
        this.onFeedback(wasChapterSelection ? '目录已更新，请重新选择' : '书籍或章节已变化，请重新选择');
        return;
      }
      if (!result.accepted) {
        this.applyMenuState(result.nextState);
        return;
      }
      const actedBookKeys = new Set<string>(result.books.map((book: DownloadBookView): string => book.key));
      this.applyMenuState(result.nextState, true, actedBookKeys);
      if (result.books.length > 0) {
        void this.presentation.releaseRetention(this.identity, result.books, result.chapters, this.onFeedback, {
          targets: result.targets,
          recheckRetention: (target: FrozenDownloadDispatchTarget): boolean =>
            this.current() && this.view.detailKey === initiatedDetailKey &&
            recheckLiveRetentionReleaseTarget(target, this.presentation.paint.rows, this.presentation.paint.jobs,
              initiatedDetailKey.length === 0 ? this.view : undefined) !== undefined,
        });
      }
    } else if (this.sheet === 'delete') {
      const wasChapterSelection = this.frozenChapters !== undefined;
      const initiatedDetailKey = this.view.detailKey;
      const result = confirmFrozenChapterDelete(
        this.menuState(),
        this.identity,
        this.paint.rows,
        this.paint.jobs,
        this.targetBooks(),
        this.activeMenuFilter(),
      );
      if (result.stale) {
        this.applyMenuState(result.nextState);
        this.onFeedback(wasChapterSelection ? '目录已更新，请重新选择' : '书籍或章节已变化，请重新选择要删除的内容');
        return;
      }
      if (!result.accepted) {
        this.applyMenuState(result.nextState);
        return;
      }
      const actedBookKeys = new Set<string>(result.books.map((book: DownloadBookView): string => book.key));
      this.applyMenuState(result.nextState, true, actedBookKeys);
      if (result.books.length > 0) {
        void this.presentation.operate(this.identity, 'delete', result.books, result.chapters, this.onFeedback, {
          targets: result.targets,
          recheckBook: (target: FrozenDownloadDispatchTarget, currentAction: SharedDownloadAction): boolean =>
            this.isDispatchTargetStillLive(target, currentAction, initiatedDetailKey),
        });
      }
    }
  }

  @Builder
  private confirmationBody() {
    Text(this.confirmationMessage())
      .fontSize(13.5)
      .lineHeight('19fp')
      .fontColor(readerAppColor('app.text.secondary', this.scheme))
      .width('100%');
  }

  @Builder
  private confirmationCard($$: DownloadDialogSize) {
    ReaderDialogSurface({ specId: 'download-confirmation', containerWidthVp: $$.width,
      title: this.confirmationTitle(), nativeId: 'reader-download:confirmation',
      body: (): void => { this.confirmationBody(); },
      actions: [
        new DialogActionView('cancel', '取消', 'default', true, true, 'reader-download:confirm-cancel'),
        new DialogActionView('confirm', this.confirmationLabel(),
          this.sheet === 'releaseRetention' ? 'primary' : 'danger', true, false, 'reader-download:confirm'),
      ],
      onAction: (action: string): void => this.confirm(action),
    });
  }

  @Builder
  confirmation() {
    ReaderDialogHost({
      scheme: this.scheme, scrimRole: 'modal',
      overlayChromeToken: 'downloads:' + this.identity, overlayChromeOwner: 'downloads',
      overlayChromeMountId: this.identity, overlayChromeAccepts: (): boolean => this.current(),
      onDismiss: (): void => { if (this.current()) this.closeSheet(); },
      content: (width: number, _height: number): void => {
        this.confirmationCard({ width });
      },
    }).onAppear((): void => {
      let windowId: number | undefined = undefined;
      try { windowId = this.getUIContext().getWindowId(); } catch (_) { windowId = undefined; }
      publishReaderLayoutModal(this.dialogModalId, true, true, 0, windowId);
    })
      .onDisAppear((): void => publishReaderLayoutModal(this.dialogModalId, false, false, 0));
  }

  private manageActionEnabled(): boolean {
    return this.current();
  }

  private selectAllActionEnabled(): boolean {
    return this.current() && this.visibleSelectableBookKeys().length > 0;
  }

  private selectAllLabel(): string {
    return this.allVisibleSelected() ? '取消全选' : '全选';
  }

  private listSelecting(): boolean {
    return this.view.detailKey.length === 0 && this.selecting;
  }

  private pageTitle(): string {
    if (this.listSelecting()) return `已选择 ${this.visibleSelectedBookCount()} 项`;
    return this.view.detailKey.length > 0 ? '章节下载' : '下载管理';
  }

  @Builder
  private headerTrailing() {
    if (this.view.detailKey.length === 0) {
      ReaderSecondaryActionGroup({ actions: this.headerActions(), widthLimit: 44,
        nativeTitle: false, active: this.active && !this.covered && this.sheet.length === 0 });
    }
  }

  private startSelection(): void {
    if (!this.current() || this.view.detailKey.length > 0) return;
    this.applyMenuState(clearFrozenChapterMenu());
    this.selecting = true;
  }

  private headerActions(): ReaderSecondaryAction[] {
    if (this.view.detailKey.length > 0) return [];
    if (!this.selecting) {
      return [{ label: '管理', id: 'reader-download:manage', symbol: readerUiSymbol('edit'),
        enabled: this.manageActionEnabled(), onAction: (): void => this.startSelection() }];
    }
    return [{
      label: this.selectAllLabel(), id: 'reader-download:select-all',
      symbol: readerUiSymbol(this.allVisibleSelected() ? 'minus' : 'check'),
      enabled: this.selectAllActionEnabled(),
      onAction: (): void => { if (this.current() && this.selecting) this.toggleSelectAllBooks(); },
    }];
  }

  private dockPrimaryActions(): SharedDownloadSelectionDockPrimaryAction[] {
    return resolveSharedDownloadSelectionDockPrimaryActions(
      resolveSharedDownloadSelectionDockCapabilities(this.visibleSelectedBooks(), this.paint.jobs));
  }

  private dockPrimaryEnabled(action: 'download' | 'resume'): boolean {
    return !this.primaryActionBusy && this.dockPrimaryActions().some(row => row.action === action && row.enabled);
  }

  private dockPauseEnabled(): boolean {
    return !this.primaryActionBusy && this.actionCapabilities().canPause;
  }

  private dockDeleteEnabled(): boolean {
    return !this.primaryActionBusy && this.visibleSelectedBookCount() > 0 && this.actionCapabilities().canDelete;
  }

  private async performDockAction(action: 'download' | 'resume' | 'pause'): Promise<void> {
    if (!this.current() || !this.listSelecting()) return;
    const enabled = action === 'pause' ? this.dockPauseEnabled() : this.dockPrimaryEnabled(action);
    if (!enabled) return;
    const identity = this.identity;
    this.primaryActionBusy = true;
    try {
      await this.dispatchAction(action, action !== 'pause');
    } finally {
      if (this.mounted && this.identity === identity) this.primaryActionBusy = false;
    }
  }

  private requestSelectedBooksRetentionRelease(): void {
    if (!this.current()) return;
    const result = requestFrozenRetentionRelease(
      this.menuState(),
      this.identity,
      this.paint.rows,
      this.paint.jobs,
      this.targetBooks(),
      this.activeMenuFilter(),
    );
    if (result.stale) {
      this.applyMenuState(result.nextState);
      this.onFeedback('目录已更新，请重新选择');
      return;
    }
    if (result.accepted) this.applyMenuState(result.nextState);
  }

  private requestSelectedBooksDelete(): void {
    if (!this.current() || (this.listSelecting() && this.primaryActionBusy)) return;
    const result = requestFrozenChapterDelete(
      this.menuState(),
      this.identity,
      this.paint.rows,
      this.paint.jobs,
      this.targetBooks(),
      this.activeMenuFilter(),
    );
    if (result.stale) {
      this.applyMenuState(result.nextState);
      this.onFeedback('目录已更新，请重新选择');
      return;
    }
    if (result.accepted) this.applyMenuState(result.nextState);
  }

  @Builder
  private selectionDockContent() {
    Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center,
      space: { main: LengthMetrics.vp(10), cross: LengthMetrics.vp(14) } }) {
      Text(`已选 ${this.visibleSelectedBookCount()} 项`).fontSize(13.5).lineHeight('18fp').fontWeight(FontWeight.Medium)
        .fontFeature('"tnum" 1').fontColor(readerAppColor('app.text.heading', this.scheme)).flexGrow(1);
      ReaderButton({
        label: '暂停',
        focusId: 'reader-download:dock-pause',
        variant: 'tonal',
        visualSize: 'small',
        scheme: this.scheme,
        actionEnabled: this.dockPauseEnabled(),
        onAction: (): void => { void this.performDockAction('pause'); },
      });
      ForEach(this.dockPrimaryActions(), (row: SharedDownloadSelectionDockPrimaryAction): void => {
        ReaderButton({
          label: row.label,
          focusId: `reader-download:dock-${row.action}`,
          variant: row.action === 'download' ? 'primary' : 'tonal',
          visualSize: 'small',
          scheme: this.scheme,
          actionEnabled: this.dockPrimaryEnabled(row.action),
          onAction: (): void => { void this.performDockAction(row.action); },
        });
      }, (row: SharedDownloadSelectionDockPrimaryAction): string => row.action);
      ReaderButton({
        label: '删除',
        focusId: 'reader-download:dock-delete',
        variant: 'danger',
        visualSize: 'small',
        scheme: this.scheme,
        actionEnabled: this.dockDeleteEnabled(),
        onAction: (): void => { this.requestSelectedBooksDelete(); },
      });
    }
    .width('100%')
    .constraintSize({ maxWidth: 420 })
    .padding({ left: 16, right: 16 });
  }

  @Builder
  private pageFooter() {
    if (this.view.detailKey.length === 0 && this.selecting) {
      this.selectionDockContent();
    }
  }

  private hasVisibleListRefreshRecovery(): boolean {
    if (!this.refreshRecovery.visible) return false;
    return this.view.detailKey.length === 0 ? this.bookCount > 0 : this.chapterCount > 0;
  }

  private currentDetailRecovery(): DownloadDetailRecoveryView {
    if (this.view.detailKey.length === 0 || this.chapterCount === 0 || this.refreshRecovery.visible) {
      return EMPTY_DETAIL_RECOVERY;
    }
    return this.detailRecoveries.get(this.view.detailKey) ?? EMPTY_DETAIL_RECOVERY;
  }

  private hasAnyRefreshRecovery(): boolean {
    return this.hasVisibleListRefreshRecovery() || this.currentDetailRecovery().view.visible;
  }

  private hasBoundedRecovery(): boolean {
    return this.active && !this.covered && this.sheet.length === 0 && this.recovery.visible;
  }

  private showRefreshFeedback(
    dedupeKey: string,
    toastKey: string,
    view: ReaderRecoveryView,
    actionLabel: string,
    onAction: () => void,
    isStillValid: () => boolean,
  ): void {
    if (this.publishedRefreshFeedbackKey === dedupeKey) return;
    const shown = this.transientFeedback.show(
      (): Object => this.getUIContext(),
      {
        message: view.message,
        tone: 'error',
        key: toastKey,
        duration: READER_FEEDBACK_ACTION_MS,
        action: view.canRetry ? { label: actionLabel, onAction } : undefined,
      },
      isStillValid,
    );
    if (shown) this.publishedRefreshFeedbackKey = dedupeKey;
  }

  private publishRefreshFeedback(): void {
    if (!this.mounted || !this.current()) return;
    const identity = this.identity;
    if (this.hasVisibleListRefreshRecovery()) {
      const view = this.refreshRecovery;
      this.showRefreshFeedback(
        `list:${identity}:${view.generation}`,
        `downloads:refresh:${identity}:${view.generation}`,
        view,
        '刷新列表',
        (): void => {
          if (this.current() && this.identity === identity) {
            void this.presentation.retryRefresh(identity, view.generation);
          }
        },
        (): boolean => this.mounted && this.current() && this.identity === identity && this.hasVisibleListRefreshRecovery(),
      );
      return;
    }
    const detailKey = this.view.detailKey;
    const detail = this.currentDetailRecovery();
    if (detail.view.visible && detailKey.length > 0) {
      const view = detail.view;
      this.showRefreshFeedback(
        `detail:${identity}:${detailKey}:${view.generation}`,
        `downloads:detail-refresh:${identity}:${detailKey}:${view.generation}`,
        view,
        '刷新章节',
        (): void => {
          if (this.chaptersCurrent() && this.identity === identity && this.view.detailKey === detailKey) {
            void this.presentation.retryDetailRefresh(identity, detailKey, view.generation);
          }
        },
        (): boolean => this.mounted && this.chaptersCurrent() && this.identity === identity &&
          this.view.detailKey === detailKey && this.currentDetailRecovery().view.visible,
      );
      return;
    }
    this.publishedRefreshFeedbackKey = '';
  }

  private refreshRetryBottomInset(): number {
    const safeBottom = this.metricsRevision >= 0 ? readerInteractiveSafeBottom(readerWindowMetrics(), true) : 0;
    const dockReserve = this.view.detailKey.length === 0 && this.selecting ? 92 : 20;
    return dockReserve + safeBottom;
  }

  @Builder
  private coordinatorRecoveryNotice() {
    ReaderRecoveryNotice({
      grouped: false,
      view: this.recovery,
      actionLabel: '核对下载',
      focusIdPrefix: 'reader-download:recovery',
      onReconcile: (generation: number): void => {
        if (this.current()) void this.presentation.reconcile(this.identity, generation);
      },
    });
  }

  @Builder
  private refreshRetryOverlay() {
    if (this.active && !this.covered && this.sheet.length === 0 && this.hasAnyRefreshRecovery()) {
      Stack({ alignContent: Alignment.BottomEnd }) {
        Column() {
          ReaderRecoveryAction({
            variant: 'compact',
            label: this.hasVisibleListRefreshRecovery() ? '刷新列表' : '刷新章节',
            generation: this.hasVisibleListRefreshRecovery() ? this.refreshRecovery.generation : this.currentDetailRecovery().view.generation,
            actionEnabled: this.hasVisibleListRefreshRecovery() ? this.refreshRecovery.canRetry : this.currentDetailRecovery().view.canRetry,
            isBusy: this.hasVisibleListRefreshRecovery() ? this.refreshRecoveryBusy : this.currentDetailRecovery().busy,
            focusId: this.hasVisibleListRefreshRecovery() ? 'reader-download:refresh-retry' : 'reader-download:detail-refresh-retry',
            onReconcile: (generation: number): void => {
              if (this.hasVisibleListRefreshRecovery()) {
                if (this.current()) void this.presentation.retryRefresh(this.identity, generation);
              } else if (this.chaptersCurrent()) {
                void this.presentation.retryDetailRefresh(this.identity, this.view.detailKey, generation);
              }
            },
          });
        }
          .hitTestBehavior(HitTestMode.Default)
          .onTouch((event: TouchEvent): void => event.stopPropagation());
      }
        .width('100%')
        .height('100%')
        .padding({ right: 16, bottom: this.refreshRetryBottomInset() })
        .hitTestBehavior(HitTestMode.Transparent)
        .responseRegion(readerLayoutCarrierResponseRegion());
    }
  }

  @Builder
  private recoveryOverlay() {
    if (this.recovery.visible) {
      this.coordinatorRecoveryNotice();
    }
  }

  @Builder
  private pageHeader() {
    PageBackBar({
      title: this.pageTitle(),
      secondaryChrome: this.secondaryChrome, secondaryActions: this.headerActions(),
      secondaryHeaderCovered: this.covered || this.sheet.length > 0,
      backFocusId: this.listSelecting() ? 'reader-download:manage-cancel' : 'reader-download:page-back',
      showBack: this.listSelecting() || !this.embeddedWide || this.view.detailKey.length > 0,
      embeddedWide: this.embeddedWide,
      backSymbol: this.listSelecting() ? 'close' : 'back',
      backLabel: this.listSelecting() ? '关闭' : '返回',
      floating: true, centered: true, trailingWidthVp: 44,
      onBack: (): void => { if (this.current() && !this.consumeBack()) this.onBack(); },
      trailing: (): void => { this.headerTrailing(); },
    });
  }

  private readonly editingHost: ReaderEditingVisibility = new ReaderEditingVisibility();

  build() {
    Stack() {
      ReaderStandardPage({
        variant: 'management', scrollOwner: 'native-list', nativeListSpace: this.view.detailKey.length === 0 ? 10 : 0, scroller: this.scroll,
        secondaryChrome: this.secondaryChrome,
        scrollResetKey: this.view.detailKey,
        onContentStartInsetChange: (startInset: number, contentWidth: number): void => {
          this.startInset = startInset;
          this.contentWidth = contentWidth;
        },
        onViewportChange: (width: number, _height: number): void => {
          if (this.mounted && Number.isFinite(width) && width > 0 && Math.abs(width - this.viewportWidth) > 0.1) {
            this.viewportWidth = width;
          }
        },
        onNativeListScrollStart: (): void => { this.scrollCancelSeq += 1; },
        onNativeListUserScroll: (): void => { this.scrollRestoreRequest += 1; },
        editingHost: this.editingHost,
        floatingHeader: true, embeddedWide: this.embeddedWide, headerTopSafeInset: this.headerTopSafeInset,
        footerMode: this.view.detailKey.length === 0 && this.selecting ? 'floatingActionBar' : 'floating',
        nativeListItems: (): void => { this.listItems(); },
        overlayContent: (_startInset: number): void => { this.refreshRetryOverlay(); },
        boundedOverlayVisible: this.hasBoundedRecovery(),
        boundedOverlayContent: (): void => { this.recoveryOverlay(); },
        header: (): void => { this.pageHeader(); },
        footer: (): void => { this.pageFooter(); },
      });
      ReaderBottomSheet({
        visible: this.sheet.length > 0 && this.sheet !== 'delete' && this.sheet !== 'releaseRetention' &&
          this.sheet !== 'cleanup' && this.active && !this.covered,
        specId: 'download-sheet', nativeId: 'reader-download:sheet', scheme: this.scheme, reduceMotion: this.reduceMotion,
        surfaceWidth: this.sheetWidth(), drainPendingClose: true,
        hostTransientToast: true, content: (): void => { this.sheetBody(); },
        onRequestClose: (): void => { if (this.current()) this.closeSheet(true); },
      });
      if ((this.sheet === 'delete' || this.sheet === 'releaseRetention' || this.sheet === 'cleanup') && this.active && !this.covered) {
        this.confirmation();
      }
    }.width('100%').height('100%');
  }
}
