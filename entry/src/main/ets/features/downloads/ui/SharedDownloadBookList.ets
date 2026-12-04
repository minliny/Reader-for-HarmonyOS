import { LengthMetrics } from '@kit.ArkUI';
import { readerLayoutCarrierResponseRegion } from '../../../ui/layout/ReaderPageNativeAttributes';
import { readerSvgTint } from '../../../ui/foundation/ReaderSvgTint';
import { PageBackBar } from '../../../ui/chrome/PageBackBar';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { readerActionTouchRegion, readerUnionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { readerScaledControlHeight, readerScaledWidth } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { ReaderOptionGroup, type ReaderOptionChoice } from '../../../ui/controls/ReaderOptionGroup';
import { TOK_BORDER_W, TOK_CONTENT_MAX_W_TABLET } from '../../../ui/foundation/ReaderTokens';
import { DOWNLOAD_HEADER_ACTION_HEIGHT } from '../../../ui/foundation/ReaderHeaderMetrics';
import { READER_FONT_NOTO_SANS_SC_UI_MEDIUM } from '../../../ui/foundation/ReaderFontFamilies';
import { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import { ReaderEditingScrollBinding } from '../../../ui/layout/ReaderEditingScrollBinding';
import { ReaderPostLayoutFrame } from '../../../ui/layout/ReaderPostLayoutFrame';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import {
  ReaderScrollLayout, readerScrollEndOffset, readerScrollStartOffset,
} from '../../../ui/layout/ReaderScrollLayout';
import { ReaderSearchField } from '../../../ui/controls/ReaderSearchField';
import { DOWNLOAD_VISUAL, downloadVisualColor } from './SharedDownloadVisualSpec';
import {
  TYPE_DOWNLOAD_BODY, TYPE_SELECT_DEFAULT_VALUE, readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import { SharedDownloadBookCover } from './SharedDownloadBookCover';
import {
  TYPE_DOWNLOAD_CONTROL, TYPE_DOWNLOAD_META, TYPE_DOWNLOAD_TAG, TYPE_DOWNLOAD_BOOK_TITLE, TYPE_DOWNLOAD_META_LINE,
  TYPE_DOWNLOAD_STORAGE_META, TYPE_DOWNLOAD_LIST_TOOLS, TYPE_DOWNLOAD_SOURCE,
} from './DownloadTypography';
import { ReaderWindowMetricsSnapshot } from '../../../ui/foundation/ReaderWindowMetrics';
import {
  type DownloadBookView, type DownloadChapterView, type DownloadReadingTarget, type SharedDownloadFilters,
  currentDownloadReadingChapterIndex, describeDownloadReadingTarget, filterDownloadBooks, downloadChapterBookTitle,
  downloadsProvenEmpty, formatDownloadStorageBytes,
} from '../presentation/SharedDownloadProjection';
import { ReaderInlineSelect } from '../../../ui/controls/ReaderInlineSelect';
import {
  readerSurfaceElevation, readerFrostedSurfaceElevation, readerFrostedBarMaterial, readerFrostedPanelMaterial,
  resolveSheetSpec,
} from '../../../ui/surfaces/ReaderSurfaceSpecs';
import type { ReaderCustomSurfacePaint, ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import { readerCustomSurfacePaint } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import type {
  SharedDownloadReadingControl, SharedDownloadReadingFocus, SharedDownloadUiBookTarget, SharedDownloadUiIntent,
  SharedDownloadUiAction,
} from '../presentation/SharedDownloadUiContract';
import type { SharedDownloadExpectedChapter } from '../application/SharedDownloadCoordinator';
import { diffKeyedList } from '../../../ui/foundation/ReaderKeyedListDiff';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';

export interface DownloadBookListRowEntry {
  readonly key: string;
  readonly renderKey: string;
  readonly book: DownloadBookView;
  readonly signature: string;
}

/** Virtualized keyed DataSource for SharedDownloadBookList using batch onDatasetChange diffs. */
export class DownloadBookListDataSource extends ReaderArrayDataSource<DownloadBookListRowEntry> {
  private revisions: Map<string, number> = new Map<string, number>();

  sync(
    books: readonly DownloadBookView[],
    managing: boolean,
    selectedKeys: ReadonlySet<string>,
    pausedChapters: ReadonlyMap<string, boolean>,
    ownerGeneration: number = 0,
  ): void {
    const prevByKey = new Map<string, DownloadBookListRowEntry>();
    const oldKeys: string[] = [];
    for (const row of this.rows) {
      prevByKey.set(row.key, row);
      oldKeys.push(row.key);
    }

    const next: DownloadBookListRowEntry[] = [];
    const nextKeys: string[] = [];
    const changedKeys = new Set<string>();
    const nextRevisions = new Map<string, number>();
    const renderKeys = new Map<string, string>();
    for (const book of books) {
      const selected = selectedKeys.has(book.key);
      const hasPaused = pausedChapters.get(book.key) === true;
      const signature = [
        book.key,
        book.title,
        book.author,
        book.sourceLabel,
        book.coverUrl ?? '',
        book.statusAction,
        book.stateLabel,
        book.downloadError ?? '',
        book.downloadedChapters ?? -1,
        book.totalChapters ?? -1,
        book.bytes ?? -1,
        book.progressPercent,
        managing ? 1 : 0,
        selected ? 1 : 0,
        hasPaused ? 1 : 0,
        ownerGeneration,
      ].join('\u0000');
      const prev = prevByKey.get(book.key);
      const changed = prev !== undefined && prev.signature !== signature;
      if (changed) {
        changedKeys.add(book.key);
      }
      const revision = prev === undefined ? 0 : (changed ? (this.revisions.get(book.key) ?? 0) + 1 : (this.revisions.get(book.key) ?? 0));
      nextRevisions.set(book.key, revision);
      const renderKey = `${book.key}#${revision}`;
      renderKeys.set(book.key, renderKey);
      next.push({ key: book.key, renderKey, book, signature });
      nextKeys.push(book.key);
    }

    const ops = diffKeyedList(oldKeys, nextKeys, changedKeys, renderKeys);
    if (ops.length === 0) return;
    this.revisions = nextRevisions;
    this.rows = next;
    this.notifyDiff(ops);
  }
}

export interface DownloadChoice { id: string; label: string; }
const DOWNLOAD_TYPE_CHOICES: ReaderOptionChoice[] = [
  { id: 'all', label: '全部' },
  { id: 'manga', label: '漫画' },
  { id: 'novel', label: '小说' },
];
interface SharedDownloadScrollAnchor {
  detailKey: string;
  offset: number;
  managing: boolean;
  identity: string;
  presentation: number;
  fonts: number;
  windowRevision: number;
  viewportWidth: number;
  viewportHeight: number;
}
interface SharedDownloadListRestore {
  epoch: number;
  offset: number;
  identity: string;
  presentation: number;
  fonts: number;
  windowRevision: number;
  viewportWidth: number;
  viewportHeight: number;
  fontScale: number;
  managing: boolean;
}
export class SharedDownloadIdleFrame extends ReaderPostLayoutFrame {}

/** Individual reads track the mounted ArkUI properties used by each native node. */
export interface SharedDownloadMountFacts {
  readonly mounted: () => boolean;
  readonly mountedIdentity: () => string;
  readonly presentationGeneration: () => number;
  readonly fontsReady: () => boolean;
  readonly fontPreparationGeneration: () => number;
  readonly detailKey: () => string;
  readonly managing: () => boolean;
  readonly pageWidth: () => number;
  readonly pageHeight: () => number;
  readonly pageOriginX: () => number;
  readonly pageOriginY: () => number;
  readonly readerWindowMetricsRevision: () => number;
}

export interface SharedDownloadViewport {
  readonly pageViewportWidth: () => number;
  readonly availableHeight: () => number;
  readonly leftInset: () => number;
  readonly rightInset: () => number;
  readonly contentLeftInset: () => number;
  readonly contentRightInset: () => number;
  readonly contentTop: () => number;
  readonly bottomInset: () => number;
  readonly scrollLayout: () => ReaderScrollLayout;
  readonly fixedSelectionDockVisible: () => boolean;
  readonly fixedFooterVisible: () => boolean;
  readonly dockMaterialRadius: (selection: boolean) => number;
  readonly raisedDockAreaChangeHandler: (selection: boolean) => (_old: Area, area: Area) => void;
}

export interface SharedDownloadChrome {
  readonly headerTop: () => number;
  readonly resolvedHeaderHeight: () => number;
  readonly dockLeftInset: () => number;
  readonly dockRightInset: () => number;
  readonly canEnterManaging: () => boolean;
  readonly nativeChrome: () => boolean;
  readonly setHeaderScrolled: (scrolled: boolean) => void;
  readonly back: () => void;
  readonly selectionLabel: () => string;
  readonly allSelected: () => boolean;
  readonly manageSelectAllAction: (generation: number) => (() => void);
  readonly managementGeneration: () => number;
  readonly renderManageAction: () => void;
}

export type SharedDownloadFilterField = 'query' | 'type' | 'state' | 'sourceId' | 'sort' | 'direction';

export interface SharedDownloadFrameView {
  readonly mount: SharedDownloadMountFacts;
  readonly layout: SharedDownloadViewport;
  readonly scheme: () => string;
  readonly systemScheme: () => string;
  readonly appearancePreferences: () => ReaderNavigationPreferences;
  readonly getUIContext: () => UIContext;
  readonly metrics: () => ReaderWindowMetricsSnapshot;
  readonly fontScale: () => number;
  readonly presentationIsCurrent: (generation?: number) => boolean;
  readonly uiInputIsCurrent: (generation?: number) => boolean;
  readonly syncOverlayFocus: (preferred?: string, managing?: boolean, readingReturn?: SharedDownloadReadingFocus) => void;
}

export interface SharedDownloadBookFacts {
  readonly books: () => DownloadBookView[];
  readonly embeddedWide: () => boolean;
  readonly loading: () => boolean;
  readonly error: () => string;
}

export interface SharedDownloadBookChapterNavigation {
  readonly cancelChapterScrollRestore: () => void;
  readonly captureChapterOffset: () => number | undefined;
  readonly restoreManagementPosition: (offset: number) => void;
  readonly retireReadingReturnFocus: () => void;
  readonly currentChapter: () => DownloadChapterView | undefined;
  readonly locateCurrent: () => void;
  readonly selectedChapterActionAvailable: (action: SharedDownloadUiAction) => boolean;
  readonly selectedCount: () => number;
}

export interface SharedDownloadBookActions {
  readonly modalBlocking: () => boolean;
  readonly openTool: (kind: 'filter' | 'sort' | 'settings', trigger: string) => void;
  readonly openBookActions: (bookKey: string) => void;
  readonly activateBookStatus: (book: DownloadBookView) => void;
  readonly canRemoveBooks: (books: DownloadBookView[]) => boolean;
  readonly runSelectedChapters: (action: 'download' | 'pause') => void;
  readonly openSelectionActions: (chapters: boolean) => void;
}

export interface SharedDownloadBookListView {
  readonly frame: SharedDownloadFrameView;
  readonly input: SharedDownloadBookFacts;
  readonly chrome: SharedDownloadChrome;
  readonly chapters: SharedDownloadBookChapterNavigation;
  readonly actions: SharedDownloadBookActions;
  readonly filters: () => SharedDownloadFilters;
  readonly setFilter: (field: SharedDownloadFilterField, value: string) => void;
  readonly focusGeneration: () => number;
  readonly advanceFocusGeneration: () => number;
  readonly setManaging: (managing: boolean, trigger?: string) => void;
  readonly openBook: (book: DownloadBookView, generation?: number) => void;
  readonly publishViewState: () => void;
  readonly onRefresh: () => void;
  readonly onRefreshStorage: () => void;
  readonly onIntent: (intent: SharedDownloadUiIntent) => void;
  readonly onReadTarget: (target: DownloadReadingTarget, current: () => boolean, control: SharedDownloadReadingControl) => void;
}

export function sharedDownloadSelectWidth(frame: SharedDownloadFrameView, value: string, maximum: number, rowLabel: string,
  quick: boolean = false): number {
  const context = frame.getUIContext();
  const measure = context.getMeasureUtils();
  // ReaderInlineSelect uses ReaderSelect's default trigger, including its
  // 12fp face and 20vp padding + 8vp gap + 12vp chevron + 2vp border.
  const style = TYPE_SELECT_DEFAULT_VALUE;
  const measured = measure.measureText({ textContent: value, fontSize: style.fontSizeFp,
    fontFamily: style.fontFamily, fontWeight: style.fontWeight });
  const valuePx = Number.isFinite(measured) && measured > 0 ? measured : 0;
  const labelStyle = quick ? TYPE_DOWNLOAD_BOOK_TITLE : TYPE_DOWNLOAD_BODY;
  const labelPx = measure.measureText({ textContent: rowLabel, fontSize: labelStyle.fontSizeFp,
    fontFamily: labelStyle.fontFamily, fontWeight: labelStyle.fontWeight });
  const metrics = frame.metrics();
  const side = quick ? frame.layout.contentLeftInset() + frame.layout.contentRightInset() : resolveSheetSpec('download-sheet').horizontalInset * 2;
  const gap = quick ? DOWNLOAD_VISUAL.chapterToolbarGap : DOWNLOAD_VISUAL.settingsGap;
  const paneWidth = Math.min(TOK_CONTENT_MAX_W_TABLET, frame.layout.pageViewportWidth() > 0 ? frame.layout.pageViewportWidth() : metrics.windowRect.width);
  const available = Math.max(0, paneWidth - side - gap - Math.max(0, context.px2vp(labelPx)));
  const desired = Math.ceil(context.px2vp(valuePx)) + 42;
  return Math.min(maximum, available, desired);
}

export function sharedDownloadPrimaryInk(scheme: string): string { return downloadVisualColor('green', scheme); }

export function sharedDownloadControlHeight(scale: number, minimum: number, lineHeight: number, paddingY: number): number {
  return Math.max(minimum, lineHeight * scale + paddingY);
}

export function sharedDownloadFontScale(metrics: ReaderWindowMetricsSnapshot): number {
  const scale = metrics.systemFontScale;
  return Number.isFinite(scale) && scale > 0 ? scale : 1;
}

export function sharedDownloadChapterProof(chapter: DownloadChapterView): SharedDownloadExpectedChapter {
    return { chapterIndex: chapter.index, chapterId: chapter.chapterId };
  }

export function sharedDownloadChapterIsRunning(chapter: DownloadChapterView): boolean {
    return !chapter.localComplete && (chapter.queueState === 'inProgress' || chapter.queueState === 'queued');
  }

export function sharedDownloadCurrentChapter(book: DownloadBookView): DownloadChapterView | undefined {
    const index = currentDownloadReadingChapterIndex(book);
    return index === undefined ? undefined : book.chapters.find((chapter: DownloadChapterView): boolean => chapter.navigable && chapter.index === index);
  }

export function sharedDownloadFocusKey(target: string): string { return target.length > 0 ? 'reader-download:' + target : ''; }

export function sharedDownloadChapterUnit(book: DownloadBookView | undefined): string {
    return book?.contentKind === 'novel' ? '章' : book?.contentKind === 'manga' ? '个条目' : '';
  }

export function sharedDownloadVisualIcon(name: string, scheme: string): Resource {
    if (name === 'filter') return scheme === 'night' ? $r('app.media.download_visual_filter_theme_night') : $r('app.media.download_visual_filter');
    if (name === 'storage') return scheme === 'night' ? $r('app.media.download_visual_storage_theme_night') : $r('app.media.download_visual_storage');
    if (name === 'trash') return scheme === 'night' ? $r('app.media.download_visual_trash_theme_night') : $r('app.media.download_visual_trash');
    if (name === 'trash_disabled') return scheme === 'night' ? $r('app.media.download_visual_trash_disabled_theme_night') : $r('app.media.download_visual_trash_disabled');
    if (name === 'more') return scheme === 'night' ? $r('app.media.download_visual_more_theme_night') : $r('app.media.download_visual_more');
    if (name === 'close') return scheme === 'night' ? $r('app.media.download_visual_close_theme_night') : $r('app.media.download_visual_close');
    if (name === 'download') return scheme === 'night' ? $r('app.media.download_visual_download_theme_night') : $r('app.media.download_visual_download');
    if (name === 'pause') return scheme === 'night' ? $r('app.media.download_visual_pause_theme_night') : $r('app.media.download_visual_pause');
    if (name === 'play') return scheme === 'night' ? $r('app.media.download_visual_play_theme_night') : $r('app.media.download_visual_play');
    if (name === 'retry') return scheme === 'night' ? $r('app.media.download_visual_retry_theme_night') : $r('app.media.download_visual_retry');
    if (name === 'check') return scheme === 'night' ? $r('app.media.download_visual_check_theme_night') : $r('app.media.download_visual_check');
    if (name === 'chevron') return scheme === 'night' ? $r('app.media.download_visual_chevron_theme_night') : $r('app.media.download_visual_chevron');
    if (name === 'empty') return scheme === 'night' ? $r('app.media.download_visual_empty_theme_night') : $r('app.media.download_visual_empty');
    if (name === 'sort_asc') return scheme === 'night' ? $r('app.media.download_visual_sort_asc_theme_night') : $r('app.media.download_visual_sort_asc');
    if (name === 'sort_desc') return scheme === 'night' ? $r('app.media.download_visual_sort_desc_theme_night') : $r('app.media.download_visual_sort_desc');
    return scheme === 'night' ? $r('app.media.download_visual_more_theme_night') : $r('app.media.download_visual_more');
  }

@Observed
export class SharedDownloadBookListPaint {
  @Track searchInputRevision: number = 0;
  @Track selectedBookKeys: string[] = [];
}

/** Owns the book-list native scroll leases, visible selection and retained card paint. */
export class SharedDownloadBookListOwner {
  readonly view: SharedDownloadBookListView;
  readonly paint: () => SharedDownloadBookListPaint;

  constructor(view: SharedDownloadBookListView, paint: () => SharedDownloadBookListPaint) {
    this.view = view;
    this.paint = paint;
  }

  readonly editingHost: ReaderEditingVisibility = new ReaderEditingVisibility();

  readonly editingScroll: ReaderEditingScrollBinding = new ReaderEditingScrollBinding();

  private closeSelectionAfterRemoval: boolean = false;

  listScroller: Scroller = new Scroller();

  listOffset: number = 0;
  private listScrollRestoreEpoch: number = 0;
  private listScrollRestorePending: SharedDownloadListRestore | undefined;

  private managingScrollRestore: SharedDownloadScrollAnchor | undefined;

  private managingScrollAnchor: SharedDownloadScrollAnchor | undefined;

  private browseScrollBeforeManaging: SharedDownloadScrollAnchor | undefined;

  private managingDockMeasured: boolean = false;

  manageHeaderActionWidth(): number {
    return Math.max(44, Math.ceil(2 * 13 * this.view.frame.fontScale() + 16));
  }

  listToolsAvailableWidth(): number {
    return Math.max(0, this.view.frame.layout.pageViewportWidth() - this.view.frame.layout.contentLeftInset() - this.view.frame.layout.contentRightInset());
  }

  listToolControlHeight(): number {
    return readerScaledControlHeight(34, TYPE_DOWNLOAD_LIST_TOOLS.lineHeightFp as number, this.view.frame.fontScale());
  }

  private measureToolLabelVp(text: string, fontSizeFp: number, fontFamily: string, fontWeight: FontWeight | number): number {
    try {
      const context = this.view.frame.getUIContext();
      const measured = context.getMeasureUtils().measureText({
        textContent: text, fontSize: fontSizeFp, fontFamily, fontWeight,
      });
      if (Number.isFinite(measured) && measured > 0) return Math.ceil(context.px2vp(measured));
    } catch (_unbound) { /* Measure utils unavailable before attach; fall back to the estimate below. */ }
    return Math.ceil(text.length * fontSizeFp * this.view.frame.fontScale());
  }

  listFilterWidth(): number {
    const avail = this.listToolsAvailableWidth();
    const labelWidth = this.measureToolLabelVp(this.filterLabel(), TYPE_DOWNLOAD_LIST_TOOLS.fontSizeFp,
      TYPE_DOWNLOAD_LIST_TOOLS.fontFamily, TYPE_DOWNLOAD_LIST_TOOLS.fontWeight);
    return Math.min(Math.max(0, avail - 8), Math.max(56, labelWidth + 14 + 5 + 22));
  }

  listSortLabelWidth(): number {
    const avail = this.listToolsAvailableWidth();
    const labelWidth = this.measureToolLabelVp(this.sortLabel(), TYPE_DOWNLOAD_LIST_TOOLS.fontSizeFp,
      TYPE_DOWNLOAD_LIST_TOOLS.fontFamily, TYPE_DOWNLOAD_LIST_TOOLS.fontWeight);
    return Math.min(Math.max(0, avail - 8 - 24 - 4 - 20), Math.max(36, labelWidth + 4));
  }

  listSortWidth(): number { return 24 + 4 + this.listSortLabelWidth() + 20; }

  listToolCountLabel(): string {
    if (this.view.input.loading() && this.view.input.books().length === 0) return '';
    return `${this.visibleBooks().length} / ${this.view.input.books().length} 本书`;
  }

  listToolCountWidth(): number {
    const countLabel = this.listToolCountLabel();
    if (countLabel.length === 0) return 0;
    const labelWidth = this.measureToolLabelVp(countLabel, TYPE_DOWNLOAD_META.fontSizeFp,
      TYPE_DOWNLOAD_META.fontFamily, TYPE_DOWNLOAD_META.fontWeight);
    return Math.min(this.listToolsAvailableWidth(), labelWidth + 2);
  }

  listToolsInline(): boolean {
    return this.listFilterWidth() + this.listSortWidth() + this.listToolCountWidth() + 16 <=
      this.listToolsAvailableWidth();
  }

  searchInputIdentity(): string {
    return JSON.stringify([this.view.frame.mount.mountedIdentity(), this.view.frame.mount.presentationGeneration(), this.paint().searchInputRevision]);
  }

  private ownsSearchInput(identity: string): boolean {
    return this.view.frame.presentationIsCurrent() && this.view.frame.mount.detailKey().length === 0 && identity === this.searchInputIdentity();
  }

  searchInputIsCurrent(identity: string): boolean {
    return this.ownsSearchInput(identity) && this.view.frame.uiInputIsCurrent() && !this.view.actions.modalBlocking();
  }

  changeSearchInput(value: string, identity: string): void {
    if (!this.ownsSearchInput(identity)) return;
    if (!this.searchInputIsCurrent(identity)) {
      // A native edit may have painted before its callback lost input rights.
      // Replace only this current field; an old opening cannot rebuild its successor.
      if (value !== this.view.filters().query) this.paint().searchInputRevision += 1;
      return;
    }
    this.cancelManagingScroll();
    this.view.setFilter('query', value); this.listScroller.scrollTo({ xOffset: 0, yOffset: 0 });
  }

  clearSearchInput(identity: string): void {
    if (!this.searchInputIsCurrent(identity) || this.view.filters().query.length === 0) return;
    this.view.setFilter('query', '');
  }

  statusInk(book: DownloadBookView): string {
    const scheme = this.view.frame.scheme();
    if (book.stateLabel === '下载失败') return downloadVisualColor('danger', scheme);
    if (book.statusAction === 'pause') return downloadVisualColor('greenInk', scheme);
    if (book.statusAction === 'local' || book.stateLabel === '未下载') return downloadVisualColor('muted', scheme);
    return downloadVisualColor('green', scheme);
  }

  statusSurface(book: DownloadBookView): string {
    const scheme = this.view.frame.scheme();
    if (book.stateLabel === '下载失败') return readerAppColor('app.action.destructiveSoft', scheme);
    if (book.statusAction === 'pause') return downloadVisualColor('green', scheme);
    if (book.statusAction === 'local') return readerAppColor('TOK_PAPER', scheme);
    if (book.statusAction === 'completed' || book.statusAction === 'resume' ||
      book.stateLabel === '已暂停') {
      return downloadVisualColor('softGreen', scheme);
    }
    return readerAppColor('TOK_PAPER', scheme);
  }

  statusBorder(book: DownloadBookView): string {
    const scheme = this.view.frame.scheme();
    if (book.stateLabel === '下载失败') return downloadVisualColor('danger', scheme);
    if (book.statusAction === 'pause') return downloadVisualColor('green', scheme);
    if (book.statusAction === 'local') return readerAppColor('app.border.control', scheme);
    if (book.statusAction === 'completed' || book.statusAction === 'resume' ||
      book.stateLabel === '已暂停') {
      return readerAppColor('TOK_PRIMARY_BORDER', scheme);
    }
    return readerAppColor('app.border.control', scheme);
  }

  private cachedBooksSource?: DownloadBookView[];
  private cachedBookByKey: Map<string, DownloadBookView> = new Map<string, DownloadBookView>();
  private cachedPausedChaptersByKey: Map<string, boolean> = new Map<string, boolean>();
  private cachedSelectedKeysSource?: string[];
  private cachedSelectedKeySet: Set<string> = new Set<string>();
  private readonly bookDataSource: DownloadBookListDataSource = new DownloadBookListDataSource();

  private ensureBookIndexes(): void {
    const books = this.view.input.books();
    if (this.cachedBooksSource !== books) {
      this.cachedBooksSource = books;
      const byKey = new Map<string, DownloadBookView>();
      const paused = new Map<string, boolean>();
      for (const item of books) {
        byKey.set(item.key, item);
        paused.set(item.key, item.chapters.some((chapter: DownloadChapterView): boolean =>
          chapter.queueState === 'paused' && !chapter.localComplete));
      }
      this.cachedBookByKey = byKey;
      this.cachedPausedChaptersByKey = paused;
    }
  }

  private selectedBookKeySet(): Set<string> {
    const keys = this.paint().selectedBookKeys;
    if (this.cachedSelectedKeysSource !== keys) {
      this.cachedSelectedKeysSource = keys;
      this.cachedSelectedKeySet = new Set<string>(keys);
    }
    return this.cachedSelectedKeySet;
  }

  isBookSelected(key: string): boolean {
    return this.selectedBookKeySet().has(key);
  }

  syncedBookDataSource(): DownloadBookListDataSource {
    this.ensureBookIndexes();
    this.bookDataSource.sync(this.visibleBooks(), this.view.frame.mount.managing(), this.selectedBookKeySet(),
      this.cachedPausedChaptersByKey, this.view.frame.mount.presentationGeneration());
    return this.bookDataSource;
  }

  bookGetter(snapshot: DownloadBookView): () => DownloadBookView {
    return (): DownloadBookView => this.currentBook(snapshot);
  }

  private currentBook(snapshot: DownloadBookView): DownloadBookView {
    return this.findCurrentBook(snapshot) ?? snapshot;
  }

  findCurrentBook(snapshot: DownloadBookView): DownloadBookView | undefined {
    this.ensureBookIndexes();
    const current = this.cachedBookByKey.get(snapshot.key);
    return current !== undefined && current.sourceId === snapshot.sourceId &&
      current.bookId === snapshot.bookId ? current : undefined;
  }

  eventBook(book: () => DownloadBookView, generation: number = this.view.frame.mount.presentationGeneration()): DownloadBookView | undefined {
    return this.view.frame.uiInputIsCurrent(generation) && !this.view.actions.modalBlocking() ? this.findCurrentBook(book()) : undefined;
  }

  readCompletedBook(snapshot: DownloadBookView, generation: number = this.view.frame.mount.presentationGeneration()): void {
    const book = this.eventBook(this.bookGetter(snapshot), generation);
    if (book === undefined || book.statusAction !== 'completed' || this.view.frame.mount.managing()) return;
    const target = describeDownloadReadingTarget(book);
    this.view.onReadTarget(target, (): boolean => {
      const current = this.findCurrentBook(book);
      return this.view.frame.presentationIsCurrent(generation) && current !== undefined &&
        current.statusAction === 'completed' && !this.view.frame.mount.managing() && !this.view.actions.modalBlocking();
    }, 'action');
  }

  clearFilters(ownerGeneration: number = this.view.frame.mount.presentationGeneration()): void {
    if (!this.view.frame.uiInputIsCurrent(ownerGeneration) || this.view.actions.modalBlocking()) return;
    this.cancelListScrollRestore();
    this.view.chapters.cancelChapterScrollRestore();
    this.cancelManagingScroll();
    this.view.setFilter('query', ''); this.view.setFilter('type', 'all'); this.view.setFilter('state', 'all'); this.view.setFilter('sourceId', 'all');
    this.listScroller.scrollTo({ xOffset: 0, yOffset: 0 });
    this.view.publishViewState();
  }

  private cachedVisibleBooksSource?: DownloadBookView[];
  private cachedVisibleFiltersKey: string = '';
  private cachedVisibleBooksResult: DownloadBookView[] = [];

  visibleBooks(): DownloadBookView[] {
    const books = this.view.input.books();
    const filters = this.view.filters();
    const key = `${filters.query}\0${filters.type}\0${filters.state}\0${filters.sourceId}\0${filters.sort}\0${filters.direction}`;
    if (this.cachedVisibleBooksSource !== books || this.cachedVisibleFiltersKey !== key) {
      this.cachedVisibleBooksSource = books;
      this.cachedVisibleFiltersKey = key;
      this.cachedVisibleBooksResult = filterDownloadBooks(books, filters);
    }
    return this.cachedVisibleBooksResult;
  }

  detail(): DownloadBookView | undefined { return this.view.input.books().find((book: DownloadBookView): boolean => book.key === this.view.frame.mount.detailKey()); }

  visibleSelectedBooks(): DownloadBookView[] {
    const selected = new Set<string>(this.paint().selectedBookKeys);
    return this.visibleBooks().filter((book: DownloadBookView): boolean => selected.has(book.key));
  }

  downloadTasksEmpty(): boolean {
    return !this.view.input.loading() && this.view.input.error().length === 0 &&
      this.view.input.books().some((book: DownloadBookView): boolean =>
        book.sourceId !== 'local' && book.contentKind !== undefined) &&
      downloadsProvenEmpty(this.view.input.books());
  }

  retireEmptyBookSelection(): void {
    if (!this.closeSelectionAfterRemoval || !this.view.frame.mount.managing() || this.view.frame.mount.detailKey().length > 0 ||
      !this.downloadTasksEmpty() || this.view.actions.modalBlocking()) return;
    this.view.setManaging(false);
    if (!this.view.frame.mount.managing()) this.closeSelectionAfterRemoval = false;
  }

  authorSource(book: DownloadBookView): string {
    return [book.author, book.sourceLabel].filter((value: string): boolean => value.trim().length > 0).join(' · ');
  }

  downloadCount(book: DownloadBookView, secondary: boolean): string {
    if (book.sourceId === 'local') {
      return book.totalChapters === undefined ? '本地导入' :
        `共 ${book.totalChapters} ${sharedDownloadChapterUnit(book)}`;
    }
    if (book.downloadedChapters === undefined) return '';
    if (secondary || book.totalChapters === undefined) return `已下载 ${book.downloadedChapters}${sharedDownloadChapterUnit(book)}`;
    return `已下载 ${book.downloadedChapters} / ${book.totalChapters} ${sharedDownloadChapterUnit(book)}`;
  }

  hasUnknownDownloadableBytes(): boolean {
    return this.view.input.books().some((book: DownloadBookView): boolean =>
      book.sourceId !== 'local' && book.contentKind !== undefined && book.bytes === undefined);
  }

  totalBytesLabel(): string {
    if (this.view.input.loading() && this.view.input.books().length === 0) return '正在统计已下载内容…';
    const downloadable = this.view.input.books().filter((book: DownloadBookView): boolean =>
      book.sourceId !== 'local' && book.contentKind !== undefined);
    const known = downloadable.filter((book: DownloadBookView): boolean => book.bytes !== undefined);
    if (known.length !== downloadable.length) return '已下载内容';
    const bytes = known.reduce((sum: number, book: DownloadBookView): number => sum + (book.bytes ?? 0), 0);
    return `已下载 ${formatDownloadStorageBytes(bytes)}`;
  }

  sortLabel(): string { return this.sortChoices().find((choice: DownloadChoice): boolean => choice.id === this.view.filters().sort)?.label ?? '最近阅读'; }

  filterLabel(): string {
    const count = Number(this.view.filters().state !== 'all') + Number(this.view.filters().sourceId !== 'all'); return count > 0 ? `筛选 · ${count}` : '筛选';
  }

  stateChoices(): DownloadChoice[] {
    return [{ id: 'all', label: '全部状态' }, { id: 'downloading', label: '下载中' }, { id: 'downloaded', label: '已下载' }, { id: 'none', label: '未下载' }];
  }

  sortChoices(): DownloadChoice[] {
    return [{ id: 'recent', label: '最近阅读' }, { id: 'title', label: '书名' }, { id: 'progress', label: '下载比例' }, { id: 'size', label: '下载大小' }];
  }

  sourceChoices(): DownloadChoice[] {
    const names = new Map<string, string>();
    for (const book of this.view.input.books()) {
      if (book.sourceId !== 'all' && !names.has(book.sourceId)) names.set(book.sourceId, book.sourceLabel || book.sourceId);
    }
    // ReaderInlineSelect reports the displayed value. Keep it unique for
    // this opening even when sources have identical user-facing names.
    const choices: DownloadChoice[] = [{ id: 'all', label: '全部书源' }];
    const assigned = new Set<string>(['全部书源']);
    const reserved = new Set<string>(names.values());
    names.forEach((name: string, id: string): void => {
      let label = name;
      let ordinal = 2;
      if (assigned.has(label)) {
        do {
          label = `${name} (${ordinal})`;
          ordinal += 1;
        } while (assigned.has(label) || reserved.has(label));
      }
      assigned.add(label);
      choices.push({ id, label });
    });
    return choices;
  }

  statusActionLabel(book: DownloadBookView): string {
    const action = book.statusAction;
    if (action === 'pause') return '暂停';
    if (action === 'retry') return '重试';
    if (action === 'resume') return '继续';
    if (action === 'local') return '本地导入';
    if (action === 'range' && book.stateLabel === '部分已下') return '继续下载';
    return book.stateLabel;
  }

  statusActionAccessibility(book: DownloadBookView): string {
    const actionLabel = this.statusActionLabel(book);
    const status = book.stateLabel === actionLabel ? actionLabel : `${book.stateLabel}，${actionLabel}`;
    return `${book.title}，${status}`;
  }

  statusIcon(book: DownloadBookView): Resource {
    const action = book.statusAction;
    if (action === 'completed') return sharedDownloadVisualIcon('check', this.view.frame.scheme());
    if (action === 'pause' || action === 'retry') return sharedDownloadVisualIcon(action, this.view.frame.scheme());
    this.ensureBookIndexes();
    if (action === 'resume' || this.cachedPausedChaptersByKey.get(book.key) === true) {
      return sharedDownloadVisualIcon('play', this.view.frame.scheme());
    }
    return sharedDownloadVisualIcon('download', this.view.frame.scheme());
  }

  toggleBook(key: string, selected: boolean): void {
    this.ensureBookIndexes();
    const book = this.cachedBookByKey.get(key);
    if (book === undefined || book.sourceId === 'local') return;
    this.paint().selectedBookKeys = selected ? this.paint().selectedBookKeys.concat([key]).filter((value: string, index: number, all: string[]): boolean => all.indexOf(value) === index)
      : this.paint().selectedBookKeys.filter((value: string): boolean => value !== key);
  }

  beginOpening(offset: number): void {
    this.listOffset = offset;
    this.closeSelectionAfterRemoval = false;
  }

  resetRemovalClosure(): void { this.closeSelectionAfterRemoval = false; }

  deferSelectionCloseAfterRemoval(): void { this.closeSelectionAfterRemoval = true; }

  retireSearchInput(): void { this.paint().searchInputRevision += 1; }

  retainCurrentBookSelection(): void {
    const keys = new Set<string>(this.view.input.books()
      .filter((book: DownloadBookView): boolean => book.sourceId !== 'local')
      .map((book: DownloadBookView): string => book.key));
    const old = this.paint().selectedBookKeys;
    const retained = old.filter((key: string): boolean => keys.has(key));
    if (retained.length !== old.length) this.paint().selectedBookKeys = retained;
  }

  resetSelection(): void { this.paint().selectedBookKeys = []; }

  toggleBookSelection(key: string): void { this.toggleBook(key, !this.paint().selectedBookKeys.includes(key)); }

  toggleVisibleSelection(allSelected: boolean): void {
    const visible = this.visibleBooks()
      .filter((item: DownloadBookView): boolean => item.sourceId !== 'local')
      .map((item: DownloadBookView): string => item.key);
    const matching = new Set<string>(visible);
    const hidden = this.paint().selectedBookKeys.filter((key: string): boolean => !matching.has(key));
    this.paint().selectedBookKeys = allSelected ? hidden : hidden.concat(visible);
  }

  captureManagingOffset(): number | undefined {
    const retained = this.managingScrollAnchor ?? this.browseScrollBeforeManaging;
    if (retained !== undefined && this.managingScrollIsCurrent(retained)) return retained.offset;
    return this.view.frame.mount.detailKey().length > 0 ? this.view.chapters.captureChapterOffset() : this.captureListOffset();
  }

  restoreManagementPosition(offset: number | undefined, managing: boolean): void {
    // A detached controller supplies no proven position for a future List.
    if (offset === undefined) return;
    const mount = this.view.frame.mount;
    const anchor: SharedDownloadScrollAnchor = {
      detailKey: mount.detailKey(), offset, managing, identity: mount.mountedIdentity(),
      presentation: mount.presentationGeneration(), fonts: mount.fontPreparationGeneration(),
      windowRevision: mount.readerWindowMetricsRevision(),
      viewportWidth: this.view.frame.layout.pageViewportWidth(), viewportHeight: this.view.frame.layout.availableHeight(),
    };
    // A shorter management List can clamp this offset. Retain the browsing
    // position until direct scrolling or a different view invalidates it.
    if (managing) this.browseScrollBeforeManaging = anchor;
    this.managingScrollAnchor = anchor;
    this.managingScrollRestore = anchor;
    this.managingDockMeasured = false;
    this.restoreManagingScroll();
  }

  onManagementDockMeasured(): void {
    const anchor = this.managingScrollAnchor;
    if (anchor === undefined) return;
    if (!this.managingScrollIsCurrent(anchor)) { this.cancelManagingScroll(); return; }
    if (!this.view.frame.layout.fixedSelectionDockVisible()) return;
    // The dock can finish measuring after the first restored frame.
    this.managingDockMeasured = true;
    if (this.managingScrollRestore === undefined) {
      this.managingScrollRestore = anchor;
      this.restoreManagingScroll();
    }
  }

  private managingScrollIsCurrent(anchor: SharedDownloadScrollAnchor): boolean {
    return this.view.frame.presentationIsCurrent(anchor.presentation) && this.view.frame.mount.fontsReady() &&
      this.view.frame.mount.mountedIdentity() === anchor.identity && this.view.frame.mount.fontPreparationGeneration() === anchor.fonts &&
      this.view.frame.mount.readerWindowMetricsRevision() === anchor.windowRevision && this.view.frame.layout.pageViewportWidth() === anchor.viewportWidth &&
      this.view.frame.layout.availableHeight() === anchor.viewportHeight && this.view.frame.mount.managing() === anchor.managing &&
      this.view.frame.mount.detailKey() === anchor.detailKey && (anchor.detailKey.length === 0 || this.detail() !== undefined);
  }

  private restoreManagingScroll(): void {
    const pending = this.managingScrollRestore;
    if (pending === undefined) return;
    if (!this.managingScrollIsCurrent(pending)) { this.cancelManagingScroll(); return; }
    this.view.frame.getUIContext().postFrameCallback(new SharedDownloadIdleFrame(this.view.frame.getUIContext(), (): void => {
      if (this.managingScrollRestore !== pending) return;
      if (!this.managingScrollIsCurrent(pending)) { this.cancelManagingScroll(); return; }
      try {
        if (pending.detailKey.length > 0) this.view.chapters.restoreManagementPosition(pending.offset);
        else this.listScroller.scrollTo({ xOffset: 0, yOffset: pending.offset });
      } catch (_error) {
        this.cancelManagingScroll();
        return;
      }
      this.managingScrollRestore = undefined;
      if (this.managingDockMeasured || !this.view.frame.layout.fixedSelectionDockVisible()) this.managingScrollAnchor = undefined;
    }));
  }

  cancelManagingScroll(retireBrowseAnchor: boolean = true): void {
    this.managingScrollRestore = undefined;
    this.managingScrollAnchor = undefined;
    if (retireBrowseAnchor) this.browseScrollBeforeManaging = undefined;
  }

  onListWillScroll(offset: number, source: ScrollSource, presentation: number, detailKey: string): void {
    if (!Number.isFinite(offset) || offset === 0 || !this.view.frame.presentationIsCurrent(presentation) ||
      this.view.frame.mount.detailKey() !== detailKey) return;
    if (source === ScrollSource.DRAG || source === ScrollSource.FLING || source === ScrollSource.OTHER_USER_INPUT ||
      source === ScrollSource.SCROLL_BAR || source === ScrollSource.SCROLL_BAR_FLING) this.cancelManagingScroll();
  }

  onListTouch(event: TouchEvent): void {
    if (event.type === TouchType.Down) {
      this.cancelListScrollRestore();
      this.cancelManagingScroll(false);
      this.view.chapters.cancelChapterScrollRestore();
      this.view.chapters.retireReadingReturnFocus();
    }
  }

  onListFilterChanged(): void {
    // Keyboard edits and overlay selections do not necessarily touch the
    // List. Their new content owns the viewport just like a direct gesture.
    this.cancelListScrollRestore();
    this.view.chapters.cancelChapterScrollRestore();
    this.cancelManagingScroll();
    this.view.publishViewState();
  }

  selectedQueueTargets(resume: boolean): SharedDownloadUiBookTarget[] {
    const targets: SharedDownloadUiBookTarget[] = [];
    for (const book of this.visibleSelectedBooks()) {
      if (book.projectionStatus !== 'ready') continue;
      const chapters = book.chapters.filter((chapter: DownloadChapterView): boolean =>
        chapter.navigable && chapter.chapterId.length > 0 && !chapter.localComplete &&
        (resume ? chapter.queueState === 'paused' || chapter.queueState === 'failed' : sharedDownloadChapterIsRunning(chapter)));
      if (chapters.length === 0) continue;
      targets.push({ sourceId: book.sourceId, bookId: book.bookId,
        chapterIndices: chapters.map((chapter: DownloadChapterView): number => chapter.index),
        expectedChapters: chapters.map((chapter: DownloadChapterView): SharedDownloadExpectedChapter => sharedDownloadChapterProof(chapter)) });
    }
    return targets;
  }

  selectedDownloadableTargets(): SharedDownloadUiBookTarget[] {
    const targets: SharedDownloadUiBookTarget[] = [];
    for (const book of this.visibleSelectedBooks()) {
      if (book.sourceId === 'local' || book.projectionStatus !== 'ready') continue;
      const chapters = book.chapters.filter((chapter: DownloadChapterView): boolean =>
        chapter.navigable && chapter.chapterId.length > 0 && !chapter.localComplete &&
        chapter.queueState !== 'unknown' && !sharedDownloadChapterIsRunning(chapter));
      if (chapters.length === 0) continue;
      targets.push({ sourceId: book.sourceId, bookId: book.bookId,
        chapterIndices: chapters.map((chapter: DownloadChapterView): number => chapter.index),
        expectedChapters: chapters.map((chapter: DownloadChapterView): SharedDownloadExpectedChapter => sharedDownloadChapterProof(chapter)) });
    }
    return targets;
  }

  selectedBatchDownloadTargets(): SharedDownloadUiBookTarget[] {
    return this.selectedDownloadableTargets();
  }

  selectedBatchDownloadLabel(): string {
    const resumeTargets = this.selectedQueueTargets(true);
    if (resumeTargets.length === 0) return '下载所选';
    const allTargets = this.selectedBatchDownloadTargets();
    const resumeCount = resumeTargets.reduce((sum: number, target: SharedDownloadUiBookTarget): number => sum + (target.chapterIndices?.length ?? 0), 0);
    const totalCount = allTargets.reduce((sum: number, target: SharedDownloadUiBookTarget): number => sum + (target.chapterIndices?.length ?? 0), 0);
    return totalCount > resumeCount ? '继续下载' : '继续所选';
  }

  selectedBooksCanBeRemoved(): boolean {
    const books = this.visibleSelectedBooks();
    return this.view.actions.canRemoveBooks(books);
  }

  sendSelectedQueueAction(resume: boolean): void {
    if (!this.view.frame.uiInputIsCurrent() || !this.view.frame.mount.managing() || this.view.frame.mount.detailKey().length > 0 || this.view.actions.modalBlocking()) return;
    const books = this.selectedQueueTargets(resume);
    if (books.length > 0) this.view.onIntent({ action: resume ? 'download' : 'pause', scope: 'books', books });
  }

  sendSelectedBatchDownloadAction(): void {
    if (!this.view.frame.uiInputIsCurrent() || !this.view.frame.mount.managing() || this.view.frame.mount.detailKey().length > 0 || this.view.actions.modalBlocking()) return;
    const books = this.selectedBatchDownloadTargets();
    if (books.length > 0) this.view.onIntent({ action: 'download', scope: 'books', books });
  }

  captureListOffset(): number | undefined {
    // @Watch runs synchronously before the main List is reattached when
    // returning from chapters. The platform may have no current offset then;
    // retain the last proven position instead of dereferencing an empty result.
    try {
      const offset = this.listScroller.currentOffset();
      if (offset !== undefined && Number.isFinite(offset.yOffset)) {
        this.listOffset = offset.yOffset;
        return offset.yOffset;
      }
    } catch (_error) {
      // A retired/unbound native controller cannot replace a saved position.
    }
    return undefined;
  }

  restoreListOffset(offset: number = this.listOffset, focusTarget: string = ''): void {
    if (!this.view.frame.presentationIsCurrent() || !this.view.frame.mount.fontsReady() || this.view.frame.mount.detailKey().length > 0) return;
    this.cancelListScrollRestore();
    const focusGeneration = focusTarget.length > 0 ? this.view.advanceFocusGeneration() : this.view.focusGeneration();
    const pending: SharedDownloadListRestore = { epoch: this.listScrollRestoreEpoch, offset,
      identity: this.view.frame.mount.mountedIdentity(), presentation: this.view.frame.mount.presentationGeneration(), fonts: this.view.frame.mount.fontPreparationGeneration(),
      windowRevision: this.view.frame.mount.readerWindowMetricsRevision(), viewportWidth: this.view.frame.layout.pageViewportWidth(),
      viewportHeight: this.view.frame.layout.availableHeight(), fontScale: this.view.frame.fontScale(), managing: this.view.frame.mount.managing() };
    this.listScrollRestorePending = pending;
    try {
      this.view.frame.getUIContext().postFrameCallback(new SharedDownloadIdleFrame(this.view.frame.getUIContext(), (): void => {
        if (this.listScrollRestorePending !== pending || this.listScrollRestoreEpoch !== pending.epoch) return;
        if (!this.view.frame.presentationIsCurrent(pending.presentation) || !this.view.frame.mount.fontsReady() || this.view.frame.mount.mountedIdentity() !== pending.identity ||
          this.view.frame.mount.fontPreparationGeneration() !== pending.fonts || this.view.frame.mount.detailKey().length > 0 || this.view.frame.mount.managing() !== pending.managing ||
          this.view.frame.mount.readerWindowMetricsRevision() !== pending.windowRevision || this.view.frame.layout.pageViewportWidth() !== pending.viewportWidth ||
          this.view.frame.layout.availableHeight() !== pending.viewportHeight || this.view.frame.fontScale() !== pending.fontScale ||
          (focusTarget.length > 0 && focusGeneration !== this.view.focusGeneration())) {
          this.cancelListScrollRestore(); return;
        }
        this.listScrollRestorePending = undefined;
        try { this.listScroller.scrollTo({ xOffset: 0, yOffset: pending.offset }); } catch (_unboundList) { return; }
        if (focusTarget.length > 0 && !this.view.actions.modalBlocking() && !this.view.frame.mount.managing()) this.view.frame.syncOverlayFocus(focusTarget);
      }));
    } catch (_unmounted) { this.cancelListScrollRestore(); }
  }

  cancelListScrollRestore(): void {
    this.listScrollRestoreEpoch += 1;
    this.listScrollRestorePending = undefined;
  }

  onListGeometryChanged(): void {
    const pending = this.listScrollRestorePending;
    if (pending !== undefined && (this.view.frame.mount.readerWindowMetricsRevision() !== pending.windowRevision ||
      this.view.frame.layout.pageViewportWidth() !== pending.viewportWidth || this.view.frame.layout.availableHeight() !== pending.viewportHeight ||
      this.view.frame.fontScale() !== pending.fontScale)) this.cancelListScrollRestore();
  }
}

interface SharedDownloadBookListOwnerSlot {
  readonly owner: SharedDownloadBookListOwner;
}

interface SharedDownloadBookListInput {
  readonly ownerGeneration: number;
}

@Builder
export function SharedDownloadBookList(owner: SharedDownloadBookListOwner, input: SharedDownloadBookListInput) {
  List({ scroller: owner.listScroller }) {
    ListItem() { Column() { DownloadListControls({ owner }); }.width('100%').padding({ left: owner.view.frame.layout.contentLeftInset(), right: owner.view.frame.layout.contentRightInset() }); }
    if (owner.view.input.loading() && owner.view.input.books().length === 0) {
      ListItem() { Column() { ReaderPageState({ title: '正在读取书架…', loading: true }); }.width('100%').padding({ left: owner.view.frame.layout.contentLeftInset(), right: owner.view.frame.layout.contentRightInset() }); }
    } else if (owner.view.input.error().length > 0 && owner.view.input.books().length === 0) {
      ListItem() { Column() { ReaderPageState({ title: '下载信息读取失败', message: owner.view.input.error(), actionLabel: '重试', onAction: (): void => { if (owner.view.frame.uiInputIsCurrent()) owner.view.onRefresh(); } }); }.width('100%').padding({ left: owner.view.frame.layout.contentLeftInset(), right: owner.view.frame.layout.contentRightInset() }); }
    }
    if (owner.visibleBooks().length === 0 && !owner.view.input.loading() && !(owner.view.input.error().length > 0 && owner.view.input.books().length === 0)) {
      ListItem() {
        Column() {
          ReaderPageState({ title: owner.view.input.books().length === 0 ? '书架为空' : '没有匹配的书籍',
            message: owner.view.input.books().length === 0 ? '加入书架后，可在这里管理下载' : '调整搜索关键词或筛选条件',
            actionLabel: owner.view.input.books().length === 0 ? '' : '清除筛选',
            onAction: (): void => owner.clearFilters(input.ownerGeneration) });
        }.width('100%').padding({ left: owner.view.frame.layout.contentLeftInset(), right: owner.view.frame.layout.contentRightInset() });
      }
    }
    if (!owner.view.frame.mount.managing() && owner.visibleBooks().length > 0 && owner.downloadTasksEmpty()) {
      ListItem() {
        Column() {
          ReaderPageState({ title: '暂无下载任务', message: '打开书籍，选择要下载的章节。' });
        }.width('100%').padding({ left: owner.view.frame.layout.contentLeftInset(), right: owner.view.frame.layout.contentRightInset() });
      }
    }
    LazyForEach(owner.syncedBookDataSource(), (entry: DownloadBookListRowEntry) => {
      ListItem() { Column() { SharedDownloadBookRow(owner, { book: owner.bookGetter(entry.book), secondary: false, ownerGeneration: owner.view.frame.mount.presentationGeneration() }); }.width('100%').padding({ left: owner.view.frame.layout.contentLeftInset(), right: owner.view.frame.layout.contentRightInset() }).margin({ bottom: 10 }); }
    }, (entry: DownloadBookListRowEntry): string => entry.renderKey);
    if (!owner.view.frame.layout.fixedFooterVisible()) { ListItem() { SharedDownloadCompactDock({ owner: owner }); } }
  }.width('100%').height('100%').scrollBar(BarState.Auto).onScrollStop((): void => owner.view.publishViewState())
    .onDidScroll((): void => {
      try {
        const offset = owner.listScroller.currentOffset()?.yOffset;
        owner.view.chrome.setHeaderScrolled(typeof offset === 'number' && Number.isFinite(offset) && offset > 4);
      } catch (_detached) { /* List scroller may be detached mid-scroll; header state is cosmetic. */ }
    })
    .id(owner.editingScroll.id)
    .onAppear((): void => owner.editingScroll.mount(owner.view.frame.getUIContext(), owner.editingHost, owner.listScroller,
      (): number => readerScrollStartOffset(owner.view.frame.layout.scrollLayout())))
    .onDisAppear((): void => owner.editingScroll.unmount())
    .onAreaChange((): void => owner.editingHost.refresh())
    .onTouch((event: TouchEvent): void => owner.onListTouch(event))
    .onWillScroll((offset: number, _state: ScrollState, source: ScrollSource): void =>
      owner.onListWillScroll(offset, source, input.ownerGeneration, ''))
    .contentStartOffset(readerScrollStartOffset(owner.view.frame.layout.scrollLayout()))
    .contentEndOffset(readerScrollEndOffset(owner.view.frame.layout.scrollLayout()));
}

@Builder
function DownloadListControls($$: SharedDownloadBookListOwnerSlot) {
  Column({ space: 0 }) {
    ForEach([$$.owner.searchInputIdentity()], (identity: string): void => {
      DownloadSearchField($$.owner, { identity: identity });
    }, (identity: string): string => identity);
    Column() {
      ReaderOptionGroup({
        variant: 'groove',
        radiusKind: 'rect',
        surfaceContext: 'paper',
        choices: DOWNLOAD_TYPE_CHOICES,
        selectedId: $$.owner.view.filters().type,
        controlWidth: $$.owner.listToolsAvailableWidth(),
        availableWidth: $$.owner.listToolsAvailableWidth(),
        idPrefix: 'reader-download:type',
        groupAccessibilityLabel: '内容类型筛选',
        onSelect: (id: string): void => {
          if (!$$.owner.view.frame.uiInputIsCurrent() || $$.owner.view.actions.modalBlocking()) return;
          $$.owner.view.setFilter('type', id);
        },
      });
    }.width('100%').margin({ top: 10, bottom: 10 });
    DownloadListTools($$.owner, { identity: $$.owner.searchInputIdentity() });
  }.width('100%');
}

interface DownloadListToolsInput {
  readonly identity: string;
}

@Builder
function DownloadListTools(owner: SharedDownloadBookListOwner, input: DownloadListToolsInput) {
  if (owner.listToolsInline()) {
    Row({ space: 8 }) {
      DownloadListFilterControl(owner, { identity: input.identity });
      DownloadListSortControls(owner, { identity: input.identity });
      Blank().layoutWeight(1);
      DownloadListToolCount({ owner });
    }.width('100%').constraintSize({ minHeight: owner.listToolControlHeight() }).alignItems(VerticalAlign.Center)
      .margin({ bottom: 12 });
  } else {
    Column({ space: 8 }) {
      Flex({ wrap: FlexWrap.Wrap }) {
        Column() { DownloadListFilterControl(owner, { identity: input.identity }); }.width(owner.listFilterWidth())
          .margin({ right: 8, bottom: 8 });
        Column() { DownloadListSortControls(owner, { identity: input.identity }); }.width(owner.listSortWidth())
          .margin({ right: 8, bottom: 8 });
      }.width('100%').constraintSize({ minHeight: owner.listToolControlHeight() });
      Row() { Blank().layoutWeight(1); DownloadListToolCount({ owner }); }.width('100%');
    }.width('100%').margin({ bottom: 12 });
  }
}

interface DownloadListFilterControlInput {
  readonly identity: string;
}

@Builder
function DownloadListFilterControl(owner: SharedDownloadBookListOwner, input: DownloadListFilterControlInput) {
  Button({ type: ButtonType.Normal }) {
    Row({ space: DOWNLOAD_VISUAL.listToolIconGap }) {
      Image(sharedDownloadVisualIcon('filter', owner.view.frame.scheme())).width(DOWNLOAD_VISUAL.listToolIconSize).height(DOWNLOAD_VISUAL.listToolIconSize);
      Text(owner.filterLabel()).fontFamily(TYPE_DOWNLOAD_LIST_TOOLS.fontFamily).fontWeight(TYPE_DOWNLOAD_LIST_TOOLS.fontWeight)
        .fontSize(TYPE_DOWNLOAD_LIST_TOOLS.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_LIST_TOOLS.lineHeightFp, TYPE_DOWNLOAD_LIST_TOOLS.fontSizeFp)).halfLeading(true)
        .minFontScale(1).maxFontScale(owner.view.frame.fontScale()).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        .fontColor(downloadVisualColor('ink', owner.view.frame.scheme())).layoutWeight(1);
    }.width('100%').alignItems(VerticalAlign.Center);
  }.width(owner.listFilterWidth())
    .padding({ left: 10, right: 10, top: DOWNLOAD_VISUAL.toolPaddingY, bottom: DOWNLOAD_VISUAL.toolPaddingY })
    .constraintSize({ minHeight: owner.listToolControlHeight() }).borderRadius(10)
    .responseRegion(readerUnionTouchRegion('100%', owner.listToolControlHeight()))
    .backgroundColor(readerAppColor('TOK_CARD_BG', owner.view.frame.scheme()))
    .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', owner.view.frame.scheme()) })
    .accessibilityText('筛选书籍').id(sharedDownloadFocusKey('filter')).onClick((): void => {
      if (owner.searchInputIsCurrent(input.identity)) owner.view.actions.openTool('filter', 'filter');
    });
}

interface DownloadListSortControlsInput {
  readonly identity: string;
}

@Builder
function DownloadListSortControls(owner: SharedDownloadBookListOwner, input: DownloadListSortControlsInput) {
  Row({ space: 4 }) {
    Button({ type: ButtonType.Normal }) {
      Stack({ alignContent: Alignment.Center }) { DownloadSortBars({ owner }); }.width(20).height(20);
    }.width(24).constraintSize({ minHeight: owner.listToolControlHeight() }).padding(0)
      .borderRadius(0).backgroundColor(Color.Transparent)
      .responseRegion(readerActionTouchRegion(24, owner.listToolControlHeight()))
      .accessibilityText(owner.view.filters().direction === 'asc' ? '当前正序，切换为倒序' : '当前倒序，切换为正序')
      .onClick((): void => {
        if (owner.searchInputIsCurrent(input.identity)) owner.view.setFilter('direction', owner.view.filters().direction === 'asc' ? 'desc' : 'asc');
      });
    Button({ type: ButtonType.Normal }) {
      Text(owner.sortLabel()).fontFamily(TYPE_DOWNLOAD_LIST_TOOLS.fontFamily).fontWeight(TYPE_DOWNLOAD_LIST_TOOLS.fontWeight)
        .fontSize(TYPE_DOWNLOAD_LIST_TOOLS.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_LIST_TOOLS.lineHeightFp, TYPE_DOWNLOAD_LIST_TOOLS.fontSizeFp)).halfLeading(true)
        .minFontScale(1).maxFontScale(owner.view.frame.fontScale()).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        .fontColor(downloadVisualColor('ink', owner.view.frame.scheme()));
    }.width(owner.listSortLabelWidth()).padding({ top: DOWNLOAD_VISUAL.toolPaddingY, bottom: DOWNLOAD_VISUAL.toolPaddingY })
      .constraintSize({ minHeight: owner.listToolControlHeight() }).borderRadius(0).backgroundColor(Color.Transparent)
      .responseRegion(readerUnionTouchRegion('100%', owner.listToolControlHeight()))
      .accessibilityText('选择排序字段').id(sharedDownloadFocusKey('sort')).onClick((): void => {
        if (owner.searchInputIsCurrent(input.identity)) owner.view.actions.openTool('sort', 'sort');
      });
  }.width(owner.listSortWidth()).constraintSize({ minHeight: owner.listToolControlHeight() }).alignItems(VerticalAlign.Center)
    .padding({ left: 8, right: 10 }).borderRadius(10)
    .backgroundColor(readerAppColor('TOK_CARD_BG', owner.view.frame.scheme()))
    .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', owner.view.frame.scheme()) });
}

@Builder
function DownloadListToolCount($$: SharedDownloadBookListOwnerSlot) {
  Text($$.owner.listToolCountLabel())
    .fontFamily(TYPE_DOWNLOAD_META.fontFamily).fontWeight(TYPE_DOWNLOAD_META.fontWeight)
    .fontSize(TYPE_DOWNLOAD_META.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_META.lineHeightFp, TYPE_DOWNLOAD_META.fontSizeFp)).halfLeading(true)
    .minFontScale(1).maxFontScale($$.owner.view.frame.fontScale()).width($$.owner.listToolCountWidth()).textAlign(TextAlign.End)
    .fontColor(downloadVisualColor('muted', $$.owner.view.frame.scheme()));
}

interface DownloadSearchFieldInput {
  readonly identity: string;
}

@Builder
function DownloadSearchField(owner: SharedDownloadBookListOwner, input: DownloadSearchFieldInput) {
  ReaderSearchField({ editingHost: owner.editingHost, variant: 'pageForm', mode: 'live', text: owner.view.filters().query,
    editingCurrent: (): boolean => owner.searchInputIsCurrent(input.identity),
    placeholder: '筛选下载书籍', accessibilityLabel: '按书名、作者或书源筛选下载书籍', clearAccessibilityLabel: '清除搜索',
    onTextChange: (value: string): void => owner.changeSearchInput(value, input.identity),
    onClear: (): void => owner.clearSearchInput(input.identity) });
}

@Builder
function DownloadSortBars($$: SharedDownloadBookListOwnerSlot) {
  Image(sharedDownloadVisualIcon($$.owner.view.filters().direction === 'asc' ? 'sort_asc' : 'sort_desc', $$.owner.view.frame.scheme()))
    .width(16).height(16);
}

interface SharedDownloadBookRowInput {
  readonly book: () => DownloadBookView;
  readonly secondary: boolean;
  readonly ownerGeneration: number;
}

@Builder
export function SharedDownloadBookRow(owner: SharedDownloadBookListOwner, input: SharedDownloadBookRowInput) {
  SharedDownloadBookRowResolved(owner, input, input.book());
}

@Builder
function SharedDownloadBookRowResolved(owner: SharedDownloadBookListOwner, input: SharedDownloadBookRowInput, book: DownloadBookView) {
  Row({ space: 12 }) {
    if (!input.secondary && owner.view.frame.mount.managing()) {
      if (book.sourceId !== 'local') {
        Stack({ alignContent: Alignment.Center }) {
          Checkbox().select(owner.isBookSelected(book.key)).width(18).height(18)
            .accessibilityText(`选择书籍：${book.title}，${owner.authorSource(book)}`)
            .responseRegion(readerActionTouchRegion(18, 18))
            .selectedColor(downloadVisualColor('green', owner.view.frame.scheme()))
            .unselectedColor(downloadVisualColor('muted', owner.view.frame.scheme()))
            .mark({ strokeColor: downloadVisualColor('greenInk', owner.view.frame.scheme()) })
            .onChange((selected: boolean): void => {
              const current = owner.eventBook(input.book, input.ownerGeneration);
              if (current !== undefined) owner.toggleBook(current.key, selected);
            });
        }.width(22).height(22);
      } else {
        Blank().width(22).height(22);
      }
    }
    Stack() {
      SharedDownloadBookCover({ bookKey: book.key, coverUrl: book.coverUrl ?? '',
        presentationGeneration: input.ownerGeneration, coverWidth: DOWNLOAD_VISUAL.coverWidth,
        coverHeight: DOWNLOAD_VISUAL.coverHeight, cornerRadius: DOWNLOAD_VISUAL.coverRadius,
        bookTitle: book.title,
        kindLabel: book.contentKind === undefined ? '' : book.contentKind === 'manga' ? '漫画' : '小说' });
    }.width(DOWNLOAD_VISUAL.coverWidth).height(DOWNLOAD_VISUAL.coverHeight).borderRadius(DOWNLOAD_VISUAL.coverRadius).clip(true)
      .border({ width: DOWNLOAD_VISUAL.borderWidth, color: readerAppColor('app.cover.border', owner.view.frame.scheme()) })
      .backgroundColor(downloadVisualColor(book.contentKind === 'manga' ? 'softGreen' : 'soft', owner.view.frame.scheme()));
    Column({ space: 0 }) {
      Row({ space: DOWNLOAD_VISUAL.bookTopGap }) {
        Text(input.secondary ? downloadChapterBookTitle(book) : book.title)
          .fontFamily(TYPE_DOWNLOAD_BOOK_TITLE.fontFamily).fontWeight(TYPE_DOWNLOAD_BOOK_TITLE.fontWeight)
          .fontSize(TYPE_DOWNLOAD_BOOK_TITLE.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_BOOK_TITLE.lineHeightFp, TYPE_DOWNLOAD_BOOK_TITLE.fontSizeFp)).halfLeading(true)
          .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor(downloadVisualColor('ink', owner.view.frame.scheme())).layoutWeight(1).textAlign(TextAlign.Start).wordBreak(WordBreak.BREAK_WORD);
        if (!input.secondary && book.contentKind !== undefined) {
          Text(book.contentKind === 'manga' ? '漫画' : '小说')
            .fontFamily(TYPE_DOWNLOAD_TAG.fontFamily).fontWeight(TYPE_DOWNLOAD_TAG.fontWeight)
            .fontSize(TYPE_DOWNLOAD_TAG.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_TAG.lineHeightFp, TYPE_DOWNLOAD_TAG.fontSizeFp)).halfLeading(true)
            .fontColor(book.contentKind === 'manga' ?
              readerAppColor('app.status.warning', owner.view.frame.scheme()) :
              downloadVisualColor('green', owner.view.frame.scheme()))
            .padding({ left: 6, right: 6, top: 2, bottom: 2 })
            .backgroundColor(book.contentKind === 'manga' ?
              readerAppColor('app.status.warningSoft', owner.view.frame.scheme()) :
              downloadVisualColor('softGreen', owner.view.frame.scheme()))
            .borderRadius(6).flexShrink(0);
        }
        if (!input.secondary && !owner.view.frame.mount.managing() && book.sourceId !== 'local') {
          Stack({ alignContent: Alignment.Center }) {
            SharedDownloadMoreButton(owner.view.frame, { label: (): string => `${book.title}的书籍操作`, action: (): void => {
              const current = owner.eventBook(input.book, input.ownerGeneration);
              if (current === undefined) return;
              owner.view.actions.openBookActions(current.key);
            }, chapter: false, focusTarget: (): string => 'book-menu:' + book.key });
          }.width(DOWNLOAD_VISUAL.moreWidth).constraintSize({ minHeight: 22 });
        }
      }.constraintSize({ minHeight: Math.max(22, Math.ceil(20 * owner.view.frame.fontScale())) }).width('100%').alignItems(VerticalAlign.Center);
      Text(owner.authorSource(book)).fontFamily(TYPE_DOWNLOAD_SOURCE.fontFamily).fontWeight(TYPE_DOWNLOAD_SOURCE.fontWeight)
        .fontSize(TYPE_DOWNLOAD_SOURCE.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_SOURCE.lineHeightFp, TYPE_DOWNLOAD_SOURCE.fontSizeFp)).halfLeading(true)
        .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        .fontColor(downloadVisualColor('muted', owner.view.frame.scheme())).width('100%')
        .constraintSize({ minHeight: Math.ceil(16 * owner.view.frame.fontScale()) }).margin({ top: 3 });
      Row({ space: 8 }) {
        Text(owner.downloadCount(book, input.secondary)).fontFamily(TYPE_DOWNLOAD_META.fontFamily).fontWeight(TYPE_DOWNLOAD_META.fontWeight)
          .fontSize(TYPE_DOWNLOAD_META.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_META.lineHeightFp, TYPE_DOWNLOAD_META.fontSizeFp)).halfLeading(true)
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor(downloadVisualColor('muted', owner.view.frame.scheme())).layoutWeight(1)
          .constraintSize({ minHeight: Math.ceil(15 * owner.view.frame.fontScale()) });
        if (input.secondary) {
          Text(book.stateLabel === '下载失败' ? '下载失败' : book.totalChapters === undefined ? '' : `目录 ${book.totalChapters}${sharedDownloadChapterUnit(book)}`)
            .fontFamily(TYPE_DOWNLOAD_META.fontFamily).fontWeight(TYPE_DOWNLOAD_META.fontWeight)
            .fontSize(TYPE_DOWNLOAD_META.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_META.lineHeightFp, TYPE_DOWNLOAD_META.fontSizeFp)).halfLeading(true)
            .fontColor(downloadVisualColor(book.stateLabel === '下载失败' ? 'danger' : 'green', owner.view.frame.scheme()));
        } else if (book.stateLabel.length > 0) {
          DownloadStatusButton(owner, { book: input.book, ownerGeneration: input.ownerGeneration }, book);
        }
      }.width('100%').alignItems(VerticalAlign.Center)
        .constraintSize({ minHeight: input.secondary ? Math.ceil(16 * owner.view.frame.fontScale()) : readerScaledControlHeight(26, 15, owner.view.frame.fontScale()) })
        .margin({ top: 6 });
      if (book.stateLabel === '下载失败' && (book.downloadError?.trim().length ?? 0) > 0) {
        Text(book.downloadError ?? '').fontFamily(TYPE_DOWNLOAD_META_LINE.fontFamily).fontWeight(TYPE_DOWNLOAD_META_LINE.fontWeight)
          .fontSize(TYPE_DOWNLOAD_META_LINE.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_META_LINE.lineHeightFp, TYPE_DOWNLOAD_META_LINE.fontSizeFp)).halfLeading(true)
          .fontColor(downloadVisualColor('danger', owner.view.frame.scheme())).width('100%').wordBreak(WordBreak.BREAK_WORD)
          .margin({ top: 6 });
      }
      if (book.progressPercent !== undefined) {
        Progress({ value: book.progressPercent ?? 0, total: 100, type: ProgressType.Linear })
          .width('100%').height(3.5).borderRadius(2).margin({ top: 8 })
          .color(downloadVisualColor('green', owner.view.frame.scheme()))
          .backgroundColor(readerAppColor('app.segment.surface', owner.view.frame.scheme()))
          .style({ strokeWidth: 3.5, enableSmoothEffect: false });
      }
    }.layoutWeight(1).constraintSize({ minHeight: DOWNLOAD_VISUAL.bookMinHeight }).alignItems(HorizontalAlign.Start)
      .justifyContent(FlexAlign.Center);
  }.width('100%').alignItems(VerticalAlign.Center)
    .padding({ left: 12, right: 12, top: DOWNLOAD_VISUAL.bookPaddingY, bottom: DOWNLOAD_VISUAL.bookPaddingY })
    .id(input.secondary ? '' : sharedDownloadFocusKey('book-title:' + book.key))
    .accessibilityRole(AccessibilityRoleType.BUTTON)
    .accessibilityText(input.secondary ? '' : (owner.view.frame.mount.managing() && book.sourceId === 'local'
      ? `${book.title}，本地导入，无需下载管理`
      : `${book.title}，${owner.authorSource(book)}，${owner.downloadCount(book, false)}` +
        (owner.view.frame.mount.managing() ? `，${owner.isBookSelected(book.key) ? '取消选择' : '选择'}` : '，打开书籍')))
    .accessibilitySelected(!input.secondary && owner.view.frame.mount.managing() && book.sourceId !== 'local' && owner.isBookSelected(book.key))
    .accessibilityLevel(input.secondary || (owner.view.frame.mount.managing() && book.sourceId === 'local') ? 'no' : 'yes')
    .focusable(!input.secondary && !(owner.view.frame.mount.managing() && book.sourceId === 'local') && owner.view.frame.uiInputIsCurrent(input.ownerGeneration) && !owner.view.actions.modalBlocking())
    .enabled(input.secondary || !(owner.view.frame.mount.managing() && book.sourceId === 'local'))
    .opacity(!input.secondary && owner.view.frame.mount.managing() && book.sourceId === 'local' ? DOWNLOAD_VISUAL.disabledOpacity : 1)
    .onClick((): void => { if (!input.secondary && !(owner.view.frame.mount.managing() && book.sourceId === 'local')) owner.view.openBook(input.book(), input.ownerGeneration); })
    .backgroundColor(readerAppColor('TOK_CARD_BG', owner.view.frame.scheme()))
    .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', owner.view.frame.scheme()) })
    .borderRadius(14);
}

interface DownloadStatusButtonInput {
  readonly book: () => DownloadBookView;
  readonly ownerGeneration: number;
}

@Builder
function DownloadStatusButton(owner: SharedDownloadBookListOwner, input: DownloadStatusButtonInput, book: DownloadBookView) {
  if (book.statusAction === 'completed') {
    Button({ type: ButtonType.Normal }) {
      Row({ space: 4 }) {
        Image(owner.statusIcon(book)).width(13).height(13)
        .attributeModifier(readerSvgTint(owner.statusInk(book)));
        Text('阅读').fontFamily(TYPE_DOWNLOAD_META.fontFamily).fontWeight(500)
          .fontSize(TYPE_DOWNLOAD_META.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_META.lineHeightFp, TYPE_DOWNLOAD_META.fontSizeFp)).halfLeading(true)
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor(owner.statusInk(book)).textAlign(TextAlign.Center);
      }.justifyContent(FlexAlign.Center);
    }.id(sharedDownloadFocusKey('book-status:' + book.key))
      .flexShrink(0).constraintSize({ minWidth: readerScaledWidth(56, owner.view.frame.fontScale(), 112), minHeight: readerScaledControlHeight(26, 15, owner.view.frame.fontScale()) })
      .responseRegion(readerUnionTouchRegion('100%', readerScaledControlHeight(26, 15, owner.view.frame.fontScale())))
      .padding({ left: 10, right: 10 }).borderRadius(999).backgroundColor(owner.statusSurface(book))
      .border({ width: TOK_BORDER_W, color: owner.statusBorder(book) })
      .enabled(!owner.view.frame.mount.managing()).opacity(owner.view.frame.mount.managing() ? DOWNLOAD_VISUAL.disabledOpacity : 1)
      .accessibilityText(`${book.title}，阅读`).onClick((): void => {
        const current = owner.eventBook(input.book, input.ownerGeneration);
        if (current !== undefined) owner.readCompletedBook(current, input.ownerGeneration);
      });
  } else if (book.statusAction === 'local') {
    Row({ space: 4 }) {
      Text(book.stateLabel).fontFamily(TYPE_DOWNLOAD_META.fontFamily).fontWeight(500)
        .fontSize(TYPE_DOWNLOAD_META.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_META.lineHeightFp, TYPE_DOWNLOAD_META.fontSizeFp)).halfLeading(true)
        .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        .fontColor(owner.statusInk(book)).textAlign(TextAlign.Center);
    }.justifyContent(FlexAlign.Center).flexShrink(0).constraintSize({
      minWidth: readerScaledWidth(56, owner.view.frame.fontScale(), 112), minHeight: readerScaledControlHeight(26, 15, owner.view.frame.fontScale()),
    }).padding({ left: 10, right: 10 }).borderRadius(999).backgroundColor(owner.statusSurface(book))
      .border({ width: TOK_BORDER_W, color: owner.statusBorder(book) });
  } else {
  Button({ type: ButtonType.Normal }) {
    Row({ space: 4 }) {
      Image(owner.statusIcon(book)).width(13).height(13)
        .attributeModifier(readerSvgTint(owner.statusInk(book)));
      Text(owner.statusActionLabel(book)).fontFamily(TYPE_DOWNLOAD_META.fontFamily).fontWeight(500)
        .fontSize(TYPE_DOWNLOAD_META.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_META.lineHeightFp, TYPE_DOWNLOAD_META.fontSizeFp)).halfLeading(true)
        .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        .fontColor(owner.statusInk(book))
        .textAlign(TextAlign.Center);
    }.justifyContent(FlexAlign.Center);
  }.id(sharedDownloadFocusKey('book-status:' + book.key))
    .flexShrink(0)
    .constraintSize({
      minWidth: readerScaledWidth(56, owner.view.frame.fontScale(), 112),
      minHeight: readerScaledControlHeight(26, 15, owner.view.frame.fontScale()),
    })
    .responseRegion(readerUnionTouchRegion(
      '100%',
      readerScaledControlHeight(26, 15, owner.view.frame.fontScale()),
    ))
    .padding({ left: 10, right: 10 }).borderRadius(999)
    .backgroundColor(owner.statusSurface(book))
    .border({ width: TOK_BORDER_W, color: owner.statusBorder(book) })
    .enabled(!owner.view.frame.mount.managing()).opacity(owner.view.frame.mount.managing() ? DOWNLOAD_VISUAL.disabledOpacity : 1)
    .accessibilityText(owner.statusActionAccessibility(book))
    .onClick((): void => {
      const current = owner.eventBook(input.book, input.ownerGeneration);
      if (owner.view.frame.mount.managing() || current === undefined ||
        current.statusAction === 'completed' || current.statusAction === 'local') return;
      owner.view.actions.activateBookStatus(current);
    });
  }
}

interface SharedDownloadMoreButtonInput {
  readonly label: () => string;
  readonly action: () => void;
  readonly chapter: boolean;
  readonly focusTarget: () => string;
}

@Builder
export function SharedDownloadMoreButton(frame: SharedDownloadFrameView, input: SharedDownloadMoreButtonInput) {
  Button({ type: ButtonType.Normal }) {
    Image(sharedDownloadVisualIcon('more', frame.scheme()))
      .width(DOWNLOAD_VISUAL.moreIconSize).height(DOWNLOAD_VISUAL.moreIconSize);
  }.id(sharedDownloadFocusKey(input.focusTarget())).width(DOWNLOAD_VISUAL.moreWidth)
    .height(input.chapter ? 32 : DOWNLOAD_VISUAL.moreHeight)
    .responseRegion(readerActionTouchRegion(DOWNLOAD_VISUAL.moreWidth, input.chapter ? 32 : DOWNLOAD_VISUAL.moreHeight))
    .padding(0).borderRadius(0).backgroundColor(Color.Transparent)
    .accessibilityText(input.label()).onClick((): void => input.action());
}

@Builder
export function SharedDownloadStorageDock($$: SharedDownloadBookListOwnerSlot) {
  Stack({ alignContent: Alignment.TopStart }) {
  Row({ space: DOWNLOAD_VISUAL.dockGap }) {
    Column({ space: 2 }) {
      Text($$.owner.totalBytesLabel()).fontFamily(TYPE_DOWNLOAD_STORAGE_META.fontFamily).fontWeight(TYPE_DOWNLOAD_STORAGE_META.fontWeight)
        .fontSize(TYPE_DOWNLOAD_STORAGE_META.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_STORAGE_META.lineHeightFp, TYPE_DOWNLOAD_STORAGE_META.fontSizeFp)).halfLeading(true)
        .fontColor(downloadVisualColor('ink', $$.owner.view.frame.scheme())).width('100%')
        .constraintSize({ minHeight: (TYPE_DOWNLOAD_STORAGE_META.lineHeightFp as number) * $$.owner.view.frame.fontScale() });
      if ($$.owner.hasUnknownDownloadableBytes()) {
        Text('容量暂未统计完整')
          .fontFamily(TYPE_DOWNLOAD_META.fontFamily).fontWeight(TYPE_DOWNLOAD_META.fontWeight)
          .fontSize(TYPE_DOWNLOAD_META.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_META.lineHeightFp, TYPE_DOWNLOAD_META.fontSizeFp)).halfLeading(true)
          .fontColor(downloadVisualColor('muted', $$.owner.view.frame.scheme())).width('100%');
      }
    }.layoutWeight(1).constraintSize({ minWidth: 0 }).alignItems(HorizontalAlign.Start);
    Button({ type: ButtonType.Normal }) {
      Image(sharedDownloadVisualIcon('storage', $$.owner.view.frame.scheme()))
        .width(DOWNLOAD_VISUAL.moreIconSize).height(DOWNLOAD_VISUAL.moreIconSize);
    }.width(36).height(36).padding(0).borderRadius(0).backgroundColor(Color.Transparent)
      .responseRegion(readerActionTouchRegion(36, 36))
      .id(sharedDownloadFocusKey('storage')).accessibilityText('存储管理')
      .onClick((): void => {
        if (!$$.owner.view.frame.uiInputIsCurrent() || $$.owner.view.actions.modalBlocking()) return;
        $$.owner.view.actions.openTool('settings', 'storage');
        $$.owner.view.onRefreshStorage();
      });
  }.width('100%').constraintSize({ minHeight: 52 }).padding({ left: 14, right: 10, top: 8, bottom: 8 })
    .alignItems(VerticalAlign.Center)
    .backgroundColor(sharedDownloadDockMaterial($$.owner.view.frame).frosted ?
      Color.Transparent : readerAppColor('app.surface.dock', $$.owner.view.frame.scheme()))
    .backgroundEffect(sharedDownloadDockMaterial($$.owner.view.frame).frosted ?
      readerFrostedBarMaterial($$.owner.view.frame.scheme()) : undefined)
    .border({ width: DOWNLOAD_VISUAL.borderWidth, color: readerAppColor('app.navigation.floatingBorder', $$.owner.view.frame.scheme()) })
    .borderRadius($$.owner.view.frame.layout.dockMaterialRadius(false)).clip(true)
    .onAreaChange($$.owner.view.frame.layout.raisedDockAreaChangeHandler(false));
  }.width('100%').borderRadius($$.owner.view.frame.layout.dockMaterialRadius(false))
    .shadow(sharedDownloadDockMaterial($$.owner.view.frame).frosted ?
      readerFrostedSurfaceElevation('raised', $$.owner.view.frame.scheme()) :
      readerSurfaceElevation('raised', $$.owner.view.frame.scheme()))
    .clip(false);
}

function sharedDownloadDockMaterial(frame: SharedDownloadFrameView): ReaderCustomSurfacePaint {
  return readerCustomSurfacePaint('floatingDock', frame.appearancePreferences());
}

interface SharedDownloadActionButtonInput {
  readonly modalBlocking: () => boolean;
  readonly label: () => string;
  readonly primary: boolean;
  readonly danger?: boolean;
  readonly enabled: () => boolean;
  readonly action: () => void;
  readonly focusTarget: string;
  readonly inSheet: boolean;
  readonly ownerGeneration: number;
}

@Builder
export function SharedDownloadActionButton(frame: SharedDownloadFrameView, input: SharedDownloadActionButtonInput) {
  ReaderButton({ scheme: frame.scheme(), variant: input.primary ? 'primary' : input.danger === true ? 'danger' : 'tonal',
    visualSize: input.inSheet ? 'large' : 'medium', label: input.label(), focusId: sharedDownloadFocusKey(input.focusTarget),
    layout: 'equal', actionEnabled: input.enabled(), onAction: (): void => {
      if (frame.uiInputIsCurrent(input.ownerGeneration) && (input.inSheet || !input.modalBlocking()) && input.enabled()) input.action();
    } });
}

@Builder
export function SharedDownloadHeader($$: SharedDownloadBookListOwnerSlot) {
  if ($$.owner.view.frame.mount.managing()) {
    PageBackBar({
      variant: 'standard',
      floating: true,
      layoutExpectedTopGapVp: $$.owner.view.chrome.nativeChrome() ? 0 : $$.owner.view.chrome.headerTop(),
      centered: true,
      balancedCenteredSlots: true,
      paneOriginX: $$.owner.view.input.embeddedWide() ? $$.owner.view.frame.mount.pageOriginX() : -1,
      paneWidthVp: $$.owner.view.input.embeddedWide() ? $$.owner.view.frame.layout.pageViewportWidth() : -1,
      elevation: $$.owner.view.chrome.nativeChrome() ? 'fixed' : 'floating',
      trailingWidthVp: 84,
      showBack: false,
      title: $$.owner.view.chrome.selectionLabel(),
      leadingActionLabel: '取消',
      onLeadingAction: (): void => $$.owner.view.chrome.back(),
      onHeightChange: (): void => {},
      trailing: (): void => { $$.owner.view.chrome.renderManageAction(); },
    });
  } else {
    PageBackBar({
      variant: 'standard',
      floating: true,
      layoutExpectedTopGapVp: $$.owner.view.chrome.nativeChrome() ? 0 : $$.owner.view.chrome.headerTop(),
      centered: true,
      balancedCenteredSlots: true,
      paneOriginX: $$.owner.view.input.embeddedWide() ? $$.owner.view.frame.mount.pageOriginX() : -1,
      paneWidthVp: $$.owner.view.input.embeddedWide() ? $$.owner.view.frame.layout.pageViewportWidth() : -1,
      elevation: $$.owner.view.chrome.nativeChrome() ? 'fixed' : 'floating',
      trailingWidthVp: $$.owner.manageHeaderActionWidth(),
      showBack: !$$.owner.view.input.embeddedWide() || $$.owner.view.frame.mount.detailKey().length > 0,
      title: $$.owner.view.frame.mount.detailKey().length === 0 ? '下载管理' : '章节下载',
      backFocusId: sharedDownloadFocusKey('page-back'),
      backLabel: $$.owner.view.frame.mount.detailKey().length > 0 ? '返回书籍列表' : '返回',
      onBack: (): void => $$.owner.view.chrome.back(), onHeightChange: (): void => {},
      trailing: (): void => { $$.owner.view.chrome.renderManageAction(); },
    });
  }
}

@Builder
export function SharedDownloadManageHeaderAction($$: SharedDownloadBookListOwnerSlot) {
  if ($$.owner.view.frame.mount.managing()) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Text($$.owner.view.chrome.allSelected() ? '取消全选' : '全选')
        .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM).fontSize(13)
        .lineHeight('18fp').halfLeading(true).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        .minFontScale(0.85).maxFontScale(1.4).textAlign(TextAlign.Center)
        .fontColor(sharedDownloadPrimaryInk($$.owner.view.frame.scheme()))
        .accessibilityLevel('no');
    }.id(sharedDownloadFocusKey('select-all'))
      .constraintSize({ minWidth: 44, minHeight: 44 }).padding({ left: 6, right: 6 })
      .backgroundColor(Color.Transparent)
      .enabled($$.owner.detail() !== undefined || $$.owner.visibleBooks().length > 0)
      .opacity($$.owner.detail() !== undefined || $$.owner.visibleBooks().length > 0 ? 1 : DOWNLOAD_VISUAL.disabledOpacity)
      .accessibilityText($$.owner.view.chrome.allSelected() ? '取消全选' : '全选')
      .onClick($$.owner.view.chrome.manageSelectAllAction($$.owner.view.chrome.managementGeneration()));
  } else if ($$.owner.detail()?.sourceId !== 'local') {
    Button({ type: ButtonType.Normal }) {
      Text('管理').fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM)
        .fontWeight(500).fontSize(13)
        .lineHeight('18fp').halfLeading(true).fontColor(sharedDownloadPrimaryInk($$.owner.view.frame.scheme()))
        .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
    }.id(sharedDownloadFocusKey('manage')).width($$.owner.manageHeaderActionWidth())
      .constraintSize({ minHeight: DOWNLOAD_HEADER_ACTION_HEIGHT }).padding(0).borderRadius(0).backgroundColor(Color.Transparent)
      .responseRegion(readerActionTouchRegion($$.owner.manageHeaderActionWidth(), DOWNLOAD_HEADER_ACTION_HEIGHT))
      .enabled($$.owner.view.chrome.canEnterManaging())
      .opacity($$.owner.view.chrome.canEnterManaging() ? 1 : DOWNLOAD_VISUAL.disabledOpacity).onClick((): void => {
        if ($$.owner.view.frame.uiInputIsCurrent()) $$.owner.view.setManaging(true);
      });
  }
}

@Builder
export function SharedDownloadCompactDock($$: SharedDownloadBookListOwnerSlot) {
  Column() {
    if ($$.owner.view.frame.mount.managing() || $$.owner.detail() !== undefined) { SharedDownloadSelectionDock($$); }
    else { SharedDownloadStorageDock({ owner: $$.owner }); }
  }.width('100%').padding({ left: $$.owner.view.chrome.dockLeftInset(), right: $$.owner.view.chrome.dockRightInset(),
    top: 6, bottom: $$.owner.view.frame.layout.bottomInset() });
}

@Builder
export function SharedDownloadSelectionDock($$: SharedDownloadBookListOwnerSlot) {
  Stack({ alignContent: Alignment.TopStart }) {
  Column({ space: 10 }) {
    if (!$$.owner.view.frame.mount.managing()) {
      Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center,
        space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(6) } }) {
        Text($$.owner.view.chrome.selectionLabel()).fontFamily(TYPE_DOWNLOAD_CONTROL.fontFamily).fontWeight(TYPE_DOWNLOAD_CONTROL.fontWeight)
          .fontSize(TYPE_DOWNLOAD_CONTROL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_CONTROL.lineHeightFp, TYPE_DOWNLOAD_CONTROL.fontSizeFp)).halfLeading(true)
          .fontColor(downloadVisualColor('ink', $$.owner.view.frame.scheme())).flexGrow(1).flexShrink(0)
          .constraintSize({ maxWidth: '100%' });
      }.width('100%');
    }
    Row({ space: DOWNLOAD_VISUAL.actionGap }) {
      if ($$.owner.detail() !== undefined && !$$.owner.view.frame.mount.managing()) {
        if ($$.owner.detail()?.sourceId !== 'local') {
          ForEach([$$.owner.view.frame.mount.detailKey()], (bookKey: string): void => {
            SharedDownloadActionButton($$.owner.view.frame, { modalBlocking: $$.owner.view.actions.modalBlocking, label: (): string => '选择章节', primary: true, enabled: (): boolean => $$.owner.view.frame.mount.detailKey() === bookKey && $$.owner.view.chrome.canEnterManaging() && !$$.owner.view.frame.mount.managing(), action: (): void => $$.owner.view.setManaging(true, 'select-chapters:' + bookKey), focusTarget: 'select-chapters:' + bookKey, inSheet: false, ownerGeneration: $$.owner.view.frame.mount.presentationGeneration() });
          }, (bookKey: string): string => bookKey);
        }
        SharedDownloadActionButton($$.owner.view.frame, { modalBlocking: $$.owner.view.actions.modalBlocking, label: (): string => '定位当前', primary: false, enabled: (): boolean => $$.owner.view.chapters.currentChapter() !== undefined, action: (): void => $$.owner.view.chapters.locateCurrent(), focusTarget: '', inSheet: false, ownerGeneration: $$.owner.view.frame.mount.presentationGeneration() });
      } else if ($$.owner.detail() !== undefined) {
        SharedDownloadActionButton($$.owner.view.frame, { modalBlocking: $$.owner.view.actions.modalBlocking, label: (): string => '下载所选', primary: true, enabled: (): boolean => $$.owner.view.chapters.selectedChapterActionAvailable('download'), action: (): void => {
          $$.owner.view.actions.runSelectedChapters('download');
        }, focusTarget: '', inSheet: false, ownerGeneration: $$.owner.view.frame.mount.presentationGeneration() });
        SharedDownloadActionButton($$.owner.view.frame, { modalBlocking: $$.owner.view.actions.modalBlocking, label: (): string => '暂停所选', primary: false, enabled: (): boolean => $$.owner.view.chapters.selectedChapterActionAvailable('pause'), action: (): void => {
          $$.owner.view.actions.runSelectedChapters('pause');
        }, focusTarget: '', inSheet: false, ownerGeneration: $$.owner.view.frame.mount.presentationGeneration() });
        SharedDownloadActionButton($$.owner.view.frame, { modalBlocking: $$.owner.view.actions.modalBlocking, label: (): string => '更多', primary: false, enabled: (): boolean => $$.owner.view.chapters.selectedCount() > 0, action: (): void => {
          $$.owner.view.actions.openSelectionActions(true);
        }, focusTarget: 'selection-more', inSheet: false, ownerGeneration: $$.owner.view.frame.mount.presentationGeneration() });
      } else {
        SharedDownloadActionButton($$.owner.view.frame, { modalBlocking: $$.owner.view.actions.modalBlocking, label: (): string => '暂停所选', primary: false, enabled: (): boolean => $$.owner.selectedQueueTargets(false).length > 0, action: (): void => $$.owner.sendSelectedQueueAction(false), focusTarget: '', inSheet: false, ownerGeneration: $$.owner.view.frame.mount.presentationGeneration() });
        SharedDownloadActionButton($$.owner.view.frame, { modalBlocking: $$.owner.view.actions.modalBlocking,
          label: (): string => $$.owner.selectedBatchDownloadLabel(),
          primary: true,
          enabled: (): boolean => $$.owner.selectedBatchDownloadTargets().length > 0,
          action: (): void => $$.owner.sendSelectedBatchDownloadAction(),
          focusTarget: '', inSheet: false, ownerGeneration: $$.owner.view.frame.mount.presentationGeneration() });
        SharedDownloadActionButton($$.owner.view.frame, { modalBlocking: $$.owner.view.actions.modalBlocking, label: (): string => '移除', primary: false, danger: true, enabled: (): boolean => $$.owner.selectedBooksCanBeRemoved(), action: (): void => {
          $$.owner.view.actions.openSelectionActions(false);
        }, focusTarget: 'selection-more', inSheet: false, ownerGeneration: $$.owner.view.frame.mount.presentationGeneration() });
      }
    }.width('100%');
  }.width('100%').padding(DOWNLOAD_VISUAL.selectionPadding)
    .backgroundColor(sharedDownloadDockMaterial($$.owner.view.frame).frosted ?
      Color.Transparent : readerAppColor('app.surface.dock', $$.owner.view.frame.scheme()))
    .backgroundEffect(sharedDownloadDockMaterial($$.owner.view.frame).frosted ?
      readerFrostedPanelMaterial($$.owner.view.frame.scheme()) : undefined)
    .border({ width: DOWNLOAD_VISUAL.borderWidth, color: readerAppColor('app.navigation.floatingBorder', $$.owner.view.frame.scheme()) })
    .borderRadius($$.owner.view.frame.layout.dockMaterialRadius(true)).clip(true)
    .hitTestBehavior(HitTestMode.Default)
    .onTouch((): void => {})
    .onAreaChange($$.owner.view.frame.layout.raisedDockAreaChangeHandler(true));
  }.width('100%').borderRadius($$.owner.view.frame.layout.dockMaterialRadius(true))
    .shadow(sharedDownloadDockMaterial($$.owner.view.frame).frosted ?
      readerFrostedSurfaceElevation('raised', $$.owner.view.frame.scheme()) :
      readerSurfaceElevation('raised', $$.owner.view.frame.scheme()))
    .clip(false).hitTestBehavior(HitTestMode.Default)
    .responseRegion(readerLayoutCarrierResponseRegion());
}
