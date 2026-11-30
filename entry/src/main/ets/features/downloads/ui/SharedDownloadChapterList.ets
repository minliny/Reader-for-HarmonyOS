import { LengthMetrics } from '@kit.ArkUI';
import { diffKeyedList } from '../../../ui/foundation/ReaderKeyedListDiff';
import { notifyKeyedListDiff } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { readerScrollEndOffset, readerScrollStartOffset } from '../../../ui/layout/ReaderScrollLayout';
import { readerActionTouchRegion, readerUnionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { readerScaledControlHeight } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { DOWNLOAD_VISUAL } from './SharedDownloadVisualSpec';
import { TYPE_SECTION_HEADING,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import { TYPE_DOWNLOAD_BOOK_TITLE, TYPE_DOWNLOAD_CHAPTER_TITLE, TYPE_DOWNLOAD_CONTROL, TYPE_DOWNLOAD_META, TYPE_DOWNLOAD_TAG } from './DownloadTypography';
import type { DownloadBookView, DownloadChapterView, DownloadReadingTarget } from '../presentation/SharedDownloadProjection';
import { describeDownloadReadingTarget, downloadChapterBookTitle, downloadChapterDetailLabel, formatDownloadStorageBytes } from '../presentation/SharedDownloadProjection';
import { ReaderInlineSelect } from '../../../ui/controls/ReaderInlineSelect';
import type { SharedDownloadReadingControl, SharedDownloadReadingFocus, SharedDownloadUiAction } from '../presentation/SharedDownloadUiContract';
import type { SharedDownloadExpectedChapter } from '../application/SharedDownloadCoordinator';
import { SharedDownloadCompactDock, SharedDownloadIdleFrame, SharedDownloadMoreButton, sharedDownloadChapterUnit, sharedDownloadFocusKey,
  sharedDownloadSelectWidth, sharedDownloadPrimaryInk, sharedDownloadCurrentChapter,
  sharedDownloadChapterProof, sharedDownloadChapterIsRunning, type SharedDownloadFrameView, type SharedDownloadBookListOwner } from './SharedDownloadBookList';

export interface SharedDownloadChapterFacts {
  readonly appForeground: () => boolean;
  readonly covered: () => boolean;
  readonly embeddedWide: () => boolean;
  readonly loading: () => boolean;
  readonly reduceMotion: () => boolean;
}

export interface SharedDownloadChapterBooks {
  readonly detail: () => DownloadBookView | undefined;
  readonly bookGetter: (book: DownloadBookView) => (() => DownloadBookView);
  readonly findCurrentBook: (book: DownloadBookView) => DownloadBookView | undefined;
  readonly eventBook: (book: () => DownloadBookView, generation?: number) => DownloadBookView | undefined;
  readonly cancelManagingScroll: () => void;
  readonly onListTouch: (event: TouchEvent) => void;
  readonly onListWillScroll: (offset: number, source: ScrollSource, generation: number, bookKey: string) => void;
}

export interface SharedDownloadChapterActions {
  readonly modalBlocking: () => boolean;
  readonly available: (action: SharedDownloadUiAction, books: DownloadBookView[], proofs: SharedDownloadExpectedChapter[]) => boolean;
  readonly runChapterAction: (bookKey: string, proof: SharedDownloadExpectedChapter, action: 'download' | 'pause') => void;
  readonly openChapterActions: (bookKey: string, proof: SharedDownloadExpectedChapter, trigger: string) => void;
}

export interface SharedDownloadChapterListView {
  readonly frame: SharedDownloadFrameView;
  readonly input: SharedDownloadChapterFacts;
  readonly books: SharedDownloadChapterBooks;
  readonly actions: SharedDownloadChapterActions;
  readonly onOpenBook: (book: DownloadBookView) => void;
  readonly onReadTarget: (target: DownloadReadingTarget, current: () => boolean, control: SharedDownloadReadingControl) => void;
  readonly publishViewState: () => void;
}

@Observed
export class SharedDownloadChapterListPaint {
  @Track selectedChapters: Map<number, string> = new Map<number, string>();
}

class DownloadChapterDataSource implements IDataSource {
  private rows: DownloadChapterView[] = [];
  private listeners: DataChangeListener[] = [];

  totalCount(): number { return this.rows.length; }

  getData(index: number): DownloadChapterView { return this.rows[index]; }

  registerDataChangeListener(listener: DataChangeListener): void {
    if (!this.listeners.includes(listener)) this.listeners.push(listener);
  }

  unregisterDataChangeListener(listener: DataChangeListener): void {
    this.listeners = this.listeners.filter((item: DataChangeListener): boolean => item !== listener);
  }

  private keyOf(chapter: DownloadChapterView): string {
    return JSON.stringify([chapter.key, chapter.chapterId]);
  }

  replace(next: DownloadChapterView[]): void {
    const previous = this.rows;
    if (previous === next) return;
    const oldKeys = previous.map((chapter: DownloadChapterView): string => this.keyOf(chapter));
    const prevByKey = new Map<string, DownloadChapterView>();
    for (const chapter of previous) prevByKey.set(this.keyOf(chapter), chapter);
    const nextKeys: string[] = [];
    const changedKeys = new Set<string>();
    for (const chapter of next) {
      const key = this.keyOf(chapter);
      nextKeys.push(key);
      const prev = prevByKey.get(key);
      if (prev !== undefined && prev !== chapter) changedKeys.add(key);
    }
    const ops = diffKeyedList(oldKeys, nextKeys, changedKeys);
    this.rows = next;
    notifyKeyedListDiff(this.listeners, ops);
  }
}

/** Owns the chapter scroller and exact chapter input, return focus and reading handoff proofs. */
export class SharedDownloadChapterListOwner {
  readonly view: SharedDownloadChapterListView;
  readonly paint: () => SharedDownloadChapterListPaint;

  constructor(view: SharedDownloadChapterListView, paint: () => SharedDownloadChapterListPaint) {
    this.view = view;
    this.paint = paint;
  }

  readonly chapterScroller: Scroller = new Scroller();
  readonly chapterDataSource: DownloadChapterDataSource = new DownloadChapterDataSource();

  syncChapterDataSource(chapters: DownloadChapterView[]): void {
    this.chapterDataSource.replace(chapters);
  }

  chapterOffset: number = 0;

  private chapterLayoutReady: boolean = false;
  private chapterScrollRestoreEpoch: number = 0;

  chapterScrollRestorePending: boolean = false;

  chapterScrollRestoreScheduled: boolean = false;
  private readingHandoffRevision: number = 0;

  private readingReturnFocus: SharedDownloadReadingFocus | undefined;
  private indexedChaptersRef: DownloadChapterView[] | undefined;
  private indexedChapterPos: Map<string, number> = new Map<string, number>();

  private chapterPosition(chapters: DownloadChapterView[], key: string): number {
    if (this.indexedChaptersRef !== chapters) {
      this.indexedChaptersRef = chapters;
      const next = new Map<string, number>();
      for (let i = 0; i < chapters.length; i += 1) next.set(chapters[i].key, i);
      this.indexedChapterPos = next;
    }
    return this.indexedChapterPos.get(key) ?? -1;
  }

  chapterGroupStart(book: DownloadBookView, chapter: DownloadChapterView): boolean {
    const pos = this.chapterPosition(book.chapters, chapter.key);
    return pos <= 0 || !book.chapters[pos - 1].navigable;
  }

  chapterGroupEnd(book: DownloadBookView, chapter: DownloadChapterView): boolean {
    const pos = this.chapterPosition(book.chapters, chapter.key);
    return pos < 0 || pos >= book.chapters.length - 1 || !book.chapters[pos + 1].navigable;
  }

  chapterButtonSurface(chapter: DownloadChapterView): string {
    const scheme = this.view.frame.scheme();
    if (chapter.queueState === 'failed' && !chapter.localComplete) {
      return readerAppColor('app.action.destructiveSoft', scheme);
    }
    if (sharedDownloadChapterIsRunning(chapter)) {
      return readerAppColor('TOK_PRIMARY_DARK', scheme);
    }
    return readerAppColor('TOK_PRIMARY_SOFT', scheme);
  }

  chapterButtonInk(chapter: DownloadChapterView): string {
    const scheme = this.view.frame.scheme();
    if (chapter.queueState === 'failed' && !chapter.localComplete) {
      return readerAppColor('TOK_DANGER', scheme);
    }
    if (sharedDownloadChapterIsRunning(chapter)) {
      return readerAppColor('TOK_ON_PRIMARY', scheme);
    }
    return sharedDownloadPrimaryInk(scheme);
  }

  private chapterTextAvailableWidth(): number {
    return Math.max(0, this.view.frame.layout.pageViewportWidth() - this.view.frame.layout.contentLeftInset() - this.view.frame.layout.contentRightInset() -
      24 - (this.view.frame.mount.managing() ? 24 + 8 : 0));
  }

  chapterTextMinimum(): number {
    return Math.min(this.chapterTextAvailableWidth(), 120 * this.view.frame.fontScale());
  }

  chapterRowWrap(): FlexWrap {
    const scale = this.view.frame.fontScale();
    const copyWidth = 120 * scale;
    if (this.view.frame.mount.managing()) {
      // The available width already excludes the checkbox and its gap.
      return this.chapterTextAvailableWidth() >= copyWidth ? FlexWrap.NoWrap : FlexWrap.Wrap;
    }
    // Every visible primary chapter action has two full-width glyphs.
    const primaryWidth = Math.max(48,
      Math.ceil(2 * TYPE_DOWNLOAD_META.fontSizeFp * scale) + 20);
    const actionsWidth = primaryWidth + 6 + DOWNLOAD_VISUAL.moreWidth;
    return this.chapterTextAvailableWidth() >= copyWidth + 8 + actionsWidth ?
      FlexWrap.NoWrap : FlexWrap.Wrap;
  }

  chapterMenuFocusKey(chapter: DownloadChapterView): string {
    return 'chapter-menu:' + JSON.stringify([chapter.key, chapter.chapterId]);
  }

  chapterReadingFocusKey(chapter: DownloadChapterView, control: SharedDownloadReadingControl): string {
    return 'chapter-reading:' + JSON.stringify([chapter.key, chapter.chapterId, control]);
  }

  chapterReadingFocusTarget(focus: SharedDownloadReadingFocus): string {
    const book = this.view.books.detail();
    const chapter = book?.key === focus.bookKey && book.projectionStatus === 'ready' ?
      book.chapters.find((row: DownloadChapterView): boolean =>
        row.navigable && row.key === focus.chapterKey && row.chapterId === focus.chapterId) : undefined;
    return chapter !== undefined && (focus.control === 'title' || chapter.localComplete) ?
      this.chapterReadingFocusKey(chapter, focus.control) : 'page-back';
  }

  chapterGetter(book: () => DownloadBookView, snapshot: DownloadChapterView): () => DownloadChapterView {
    return (): DownloadChapterView => this.currentChapterView(book(), snapshot);
  }

  currentChapterView(book: DownloadBookView, snapshot: DownloadChapterView): DownloadChapterView {
    return this.view.books.findCurrentBook(book)?.chapters.find((current: DownloadChapterView): boolean =>
      current.key === snapshot.key && current.chapterId === snapshot.chapterId) ?? snapshot;
  }

  eventChapter(book: () => DownloadBookView, chapter: () => DownloadChapterView,
    generation: number = this.view.frame.mount.presentationGeneration()): DownloadChapterView | undefined {
    const currentBook = this.view.books.eventBook(book, generation);
    if (currentBook === undefined || currentBook.key !== this.view.frame.mount.detailKey()) return undefined;
    const expected = chapter();
    return currentBook.chapters.find((current: DownloadChapterView): boolean =>
      current.key === expected.key && current.chapterId === expected.chapterId);
  }

  chapterButtonLabel(chapter: DownloadChapterView): string {
    if (chapter.localComplete) return '阅读';
    if (sharedDownloadChapterIsRunning(chapter)) return '暂停';
    if (chapter.queueState === 'failed') return '重试';
    if (chapter.queueState === 'paused') return '继续';
    return chapter.queueState === 'unknown' ? '' : '下载';
  }

  initializePosition(offset: number, pending: boolean = false): void {
    this.chapterOffset = offset;
    this.chapterLayoutReady = false;
    this.chapterScrollRestorePending = pending;
    this.chapterScrollRestoreScheduled = false;
  }

  discardMeasuredPosition(): void {
    this.chapterLayoutReady = false;
    this.chapterScrollRestorePending = false;
  }

  releaseOldFontFrame(): void { this.chapterScrollRestoreScheduled = false; }

  recordLayoutArea(area: Area): void {
    const height = readerPageAreaLength(area.height);
    this.chapterLayoutReady = Number.isFinite(height) && height > 0;
    if (this.chapterLayoutReady) this.restoreChapterOffset();
  }

  captureVisiblePosition(): void {
    if (this.chapterLayoutReady) this.captureChapterOffset();
  }

  resetSelection(): void { this.paint().selectedChapters = new Map<number, string>(); }

  retainSelection(book: DownloadBookView | undefined): void {
    if (book?.projectionStatus !== 'ready' || this.paint().selectedChapters.size === 0) return;
    const retained = new Map<number, string>();
    for (const chapter of book.chapters) {
      if (chapter.navigable && this.chapterSelected(chapter)) retained.set(chapter.index, chapter.chapterId);
    }
    if (retained.size !== this.paint().selectedChapters.size) this.paint().selectedChapters = retained;
  }

  selectedCount(): number { return this.paint().selectedChapters.size; }

  acceptReturnFocus(focus: SharedDownloadReadingFocus | undefined): void { this.readingReturnFocus = focus; }

  retireReadingReturnFocus(): void { this.readingReturnFocus = undefined; }

  restoreManagementPosition(offset: number): void {
    this.chapterScroller.scrollTo({ xOffset: 0, yOffset: offset });
  }

  consumeReturnFocus(focus: SharedDownloadReadingFocus): boolean {
    if (this.readingReturnFocus !== focus || !this.view.input.appForeground() || this.view.input.covered()) return false;
    this.readingReturnFocus = undefined;
    return true;
  }

  captureChapterOffset(): number | undefined {
    if (this.chapterScrollRestorePending) return undefined;
    try {
      const offset = this.chapterScroller.currentOffset();
      if (offset !== undefined && Number.isFinite(offset.yOffset)) {
        this.chapterOffset = offset.yOffset;
        return offset.yOffset;
      }
    } catch (_error) {
      // The controller can detach while this page changes its content branch.
    }
    return undefined;
  }

  chapterSelected(chapter: DownloadChapterView): boolean {
    return this.paint().selectedChapters.get(chapter.index) === chapter.chapterId;
  }

  toggleChapter(chapter: DownloadChapterView, selected: boolean): void {
    if (chapter.chapterId.length === 0 || this.chapterSelected(chapter) === selected) return;
    const next = new Map<number, string>(this.paint().selectedChapters);
    if (selected) next.set(chapter.index, chapter.chapterId);
    else next.delete(chapter.index);
    this.paint().selectedChapters = next;
  }

  selectChapters(chapters: DownloadChapterView[], keepExisting: boolean = false): void {
    const next = keepExisting ? new Map<number, string>(this.paint().selectedChapters) : new Map<number, string>();
    for (const chapter of chapters) {
      if (chapter.navigable && chapter.chapterId.length > 0) next.set(chapter.index, chapter.chapterId);
    }
    this.paint().selectedChapters = next;
  }

  groupChapters(book: DownloadBookView, group: DownloadChapterView): DownloadChapterView[] {
    const offset = book.chapters.findIndex((chapter: DownloadChapterView): boolean => chapter.key === group.key);
    const chapters: DownloadChapterView[] = [];
    for (let index = offset + 1; index < book.chapters.length; index += 1) {
      const chapter = book.chapters[index];
      if (!chapter.navigable && (chapter.level ?? 0) <= (group.level ?? 0)) break;
      if (chapter.navigable) chapters.push(chapter);
    }
    return chapters;
  }

  currentChapter(): DownloadChapterView | undefined {
    const book = this.view.books.detail(); if (book === undefined) return undefined;
    return sharedDownloadCurrentChapter(book);
  }

  locateCurrent(): void {
    const chapter = this.currentChapter(); const book = this.view.books.detail(); if (chapter === undefined || book === undefined) return;
    const index = book.chapters.findIndex((item: DownloadChapterView): boolean => item.key === chapter.key);
    if (index < 0) return;
    this.cancelChapterScrollRestore();
    this.view.books.cancelManagingScroll();
    this.chapterScroller.scrollToIndex(2 + index, !this.view.input.reduceMotion(), ScrollAlign.CENTER);
  }

  selectedChapterProofs(): SharedDownloadExpectedChapter[] {
    const proofs: SharedDownloadExpectedChapter[] = [];
    this.paint().selectedChapters.forEach((chapterId: string, chapterIndex: number): void => {
      proofs.push({ chapterIndex, chapterId });
    });
    return proofs;
  }

  selectedChapterActionAvailable(action: SharedDownloadUiAction): boolean {
    const book = this.view.books.detail();
    return book !== undefined && this.paint().selectedChapters.size > 0 &&
      this.view.actions.available(action, [book], this.selectedChapterProofs());
  }

  showReadTarget(snapshot: DownloadBookView, chapterSnapshot?: DownloadChapterView,
    generation: number = this.view.frame.mount.presentationGeneration(), control: SharedDownloadReadingControl = 'title'): void {
    const book = this.view.books.eventBook(this.view.books.bookGetter(snapshot), generation);
    if (book === undefined || this.view.frame.mount.detailKey() !== book.key || this.view.frame.mount.managing() || this.view.input.covered() || !this.view.input.appForeground()) return;
    const chapter = chapterSnapshot === undefined ? undefined : book.chapters.find((current: DownloadChapterView): boolean =>
      current.key === chapterSnapshot.key && current.chapterId === chapterSnapshot.chapterId);
    if (chapterSnapshot !== undefined && chapter === undefined) return;
    const target = describeDownloadReadingTarget(book, chapter);
    const revision = ++this.readingHandoffRevision;
    this.view.publishViewState();
    this.view.onReadTarget(target, (): boolean => this.view.frame.presentationIsCurrent(generation) &&
      revision === this.readingHandoffRevision && this.view.frame.mount.detailKey() === book.key &&
      !this.view.frame.mount.managing() && !this.view.actions.modalBlocking() && !this.view.input.covered() && this.view.input.appForeground() &&
      this.view.books.findCurrentBook(book)?.chapters.some((row: DownloadChapterView): boolean =>
        row.navigable && row.index === target.chapterIndex && row.chapterId === (target.chapterId ?? '')) === true, control);
  }

  invalidateReadingHandoff(): void {
    this.readingHandoffRevision += 1;
    this.readingReturnFocus = undefined;
  }

  quickSelectChapters(index: number): void {
    const book = this.view.books.detail(); if (book === undefined || index === 0) return;
    const current = this.currentChapter();
    if (index === 1) this.selectChapters(current === undefined ? [] : [current]);
    else if (index === 2) this.selectChapters(current === undefined ? [] : book.chapters
      .filter((chapter: DownloadChapterView): boolean => chapter.index >= current.index));
    else if (index === 3) this.selectChapters(book.chapters);
  }

  cancelChapterScrollRestore(): void {
    this.chapterScrollRestoreEpoch += 1;
    this.chapterScrollRestorePending = false;
    this.chapterScrollRestoreScheduled = false;
  }

  restoreChapterOffset(): void {
    if (!this.view.frame.mount.mounted() || !this.view.frame.mount.fontsReady() || !this.chapterScrollRestorePending || this.chapterScrollRestoreScheduled) return;
    if (this.view.books.detail()?.projectionStatus !== 'ready') {
      if (!this.view.input.loading() && this.readingReturnFocus !== undefined)
        this.view.frame.syncOverlayFocus('', false, this.readingReturnFocus);
      return;
    }
    if (!this.chapterLayoutReady) return;
    const identity = this.view.frame.mount.mountedIdentity();
    const generation = this.view.frame.mount.fontPreparationGeneration();
    const presentation = this.view.frame.mount.presentationGeneration();
    const detailKey = this.view.frame.mount.detailKey();
    const offset = this.chapterOffset;
    const epoch = this.chapterScrollRestoreEpoch;
    const windowRevision = this.view.frame.mount.readerWindowMetricsRevision();
    const viewportWidth = this.view.frame.layout.pageViewportWidth();
    const viewportHeight = this.view.frame.layout.availableHeight();
    const fontScale = this.view.frame.fontScale();
    const managing = this.view.frame.mount.managing();
    this.chapterScrollRestoreScheduled = true;
    this.view.frame.getUIContext().postFrameCallback(new SharedDownloadIdleFrame(this.view.frame.getUIContext(), (): void => {
      if (epoch !== this.chapterScrollRestoreEpoch || !this.view.frame.presentationIsCurrent(presentation) || this.view.frame.mount.mountedIdentity() !== identity ||
        generation !== this.view.frame.mount.fontPreparationGeneration()) return;
      this.chapterScrollRestoreScheduled = false;
      if (windowRevision !== this.view.frame.mount.readerWindowMetricsRevision() || viewportWidth !== this.view.frame.layout.pageViewportWidth() ||
        viewportHeight !== this.view.frame.layout.availableHeight() || fontScale !== this.view.frame.fontScale() || managing !== this.view.frame.mount.managing()) {
        this.cancelChapterScrollRestore(); return;
      }
      if (!this.view.frame.mount.fontsReady() || !this.chapterLayoutReady || !this.chapterScrollRestorePending ||
        this.view.frame.mount.detailKey() !== detailKey || this.view.books.detail()?.projectionStatus !== 'ready') return;
      try {
        this.chapterScroller.scrollTo({ xOffset: 0, yOffset: offset });
        this.chapterScrollRestorePending = false;
        if (this.readingReturnFocus !== undefined) this.view.frame.syncOverlayFocus('', false, this.readingReturnFocus);
      } catch (_) {
        // A not-yet-attached native List retains the pending position until
        // its next measured layout or book projection becomes available.
      }
    }));
  }
}

interface SharedDownloadChapterListOwnerSlot {
  readonly owner: SharedDownloadChapterListOwner;
}

interface DownloadChapterToolbarInput {
  readonly book: () => DownloadBookView;
  readonly ownerGeneration: number;
}

@Builder
function DownloadChapterToolbar(owner: SharedDownloadChapterListOwner, input: DownloadChapterToolbarInput) {
  Row({ space: DOWNLOAD_VISUAL.chapterToolbarGap }) {
    Text('章节内容').fontFamily(TYPE_SECTION_HEADING.fontFamily).fontWeight(TYPE_SECTION_HEADING.fontWeight)
      .fontSize(TYPE_SECTION_HEADING.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_SECTION_HEADING.lineHeightFp, TYPE_SECTION_HEADING.fontSizeFp)).halfLeading(true)
      .fontColor(readerAppColor('TOK_MUTED', owner.view.frame.scheme())).layoutWeight(1);
    if (owner.view.frame.mount.managing()) {
      ReaderInlineSelect({ reduceMotion: owner.view.input.reduceMotion(),
        value: '快速选择',
        options: ['快速选择', '当前章节', '从当前往后', '全部章节'],
        controlWidth: sharedDownloadSelectWidth(owner.view.frame, '快速选择',
          DOWNLOAD_VISUAL.chapterToolbarSelectMaxWidth, '章节内容', true),
        onSelect: (index: number, _value: string): void => {
          const current = owner.view.books.eventBook(input.book, input.ownerGeneration);
          if (current !== undefined && owner.view.frame.mount.detailKey() === current.key) owner.quickSelectChapters(index);
        },
      });
    } else {
      Text(input.book().totalChapters === undefined ? '' : `共 ${input.book().totalChapters}${sharedDownloadChapterUnit(input.book())}`)
        .fontFamily(TYPE_DOWNLOAD_META.fontFamily).fontWeight(TYPE_DOWNLOAD_META.fontWeight)
        .fontSize(TYPE_DOWNLOAD_META.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_META.lineHeightFp, TYPE_DOWNLOAD_META.fontSizeFp)).halfLeading(true)
        .fontColor(readerAppColor('TOK_MUTED', owner.view.frame.scheme()));
    }
  }.width('100%').alignItems(VerticalAlign.Center).padding({ top: 4, bottom: 8 });
}

function downloadChapterSummaryMeta(chromeOwner: SharedDownloadBookListOwner, book: DownloadBookView): string {
  const parts: string[] = [];
  const count = chromeOwner.downloadCount(book, false);
  if (count.length > 0) parts.push(count);
  if (book.sourceId !== 'local' && book.bytes !== undefined) parts.push(formatDownloadStorageBytes(book.bytes));
  if (book.stateLabel === '下载失败') parts.push('下载失败');
  return parts.join(' · ');
}

interface DownloadChapterSummaryCardInput {
  readonly book: () => DownloadBookView;
}

@Builder
function DownloadChapterSummaryCard(chromeOwner: SharedDownloadBookListOwner, input: DownloadChapterSummaryCardInput) {
  Row({ space: 10 }) {
    Column({ space: 2 }) {
      Text(downloadChapterBookTitle(input.book()))
        .fontFamily(TYPE_DOWNLOAD_BOOK_TITLE.fontFamily).fontWeight(TYPE_DOWNLOAD_BOOK_TITLE.fontWeight)
        .fontSize(TYPE_DOWNLOAD_BOOK_TITLE.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_BOOK_TITLE.lineHeightFp, TYPE_DOWNLOAD_BOOK_TITLE.fontSizeFp)).halfLeading(true)
        .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        .fontColor(readerAppColor('TOK_INK', chromeOwner.view.frame.scheme())).width('100%');
      if (downloadChapterSummaryMeta(chromeOwner, input.book()).length > 0) {
        Text(downloadChapterSummaryMeta(chromeOwner, input.book()))
          .fontFamily(TYPE_DOWNLOAD_META.fontFamily).fontWeight(TYPE_DOWNLOAD_META.fontWeight)
          .fontSize(TYPE_DOWNLOAD_META.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_META.lineHeightFp, TYPE_DOWNLOAD_META.fontSizeFp)).halfLeading(true)
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor(readerAppColor(input.book().stateLabel === '下载失败' ? 'TOK_DANGER' : 'TOK_MUTED', chromeOwner.view.frame.scheme()))
          .width('100%');
      }
    }.layoutWeight(1).alignItems(HorizontalAlign.Start);
    Button({ type: ButtonType.Capsule, stateEffect: true }) {
      Text('返回列表')
        .fontFamily(TYPE_DOWNLOAD_META.fontFamily).fontWeight(500)
        .fontSize(TYPE_DOWNLOAD_META.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_META.lineHeightFp, TYPE_DOWNLOAD_META.fontSizeFp)).halfLeading(true)
        .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        .fontColor(readerAppColor('TOK_PRIMARY_DARK', chromeOwner.view.frame.scheme()));
    }.flexShrink(0)
      .constraintSize({ minHeight: readerScaledControlHeight(30, 15, chromeOwner.view.frame.fontScale()) })
      .responseRegion(readerUnionTouchRegion('100%', readerScaledControlHeight(30, 15, chromeOwner.view.frame.fontScale())))
      .padding({ left: 12, right: 12 })
      .backgroundColor(readerAppColor('TOK_PRIMARY_SOFT', chromeOwner.view.frame.scheme()))
      .onClick((): void => chromeOwner.view.chrome.back());
  }.width('100%').alignItems(VerticalAlign.Center).padding(12)
    .backgroundColor(readerAppColor('TOK_CARD_BG', chromeOwner.view.frame.scheme()))
    .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', chromeOwner.view.frame.scheme()) })
    .borderRadius(14);
}

interface SharedDownloadChapterListInput {
  readonly chromeOwner: SharedDownloadBookListOwner;
  readonly book: () => DownloadBookView;
  readonly ownerGeneration: number;
}

@Builder
export function SharedDownloadChapterList(owner: SharedDownloadChapterListOwner, input: SharedDownloadChapterListInput) {
  List({ scroller: owner.chapterScroller }) {
    ListItem() { Column() { DownloadChapterSummaryCard(input.chromeOwner, { book: input.book }); }.width('100%').padding({ left: owner.view.frame.layout.contentLeftInset(), right: owner.view.frame.layout.contentRightInset() }).margin({ bottom: 10 }); }
    ListItem() { Column() { DownloadChapterToolbar(owner, { book: input.book, ownerGeneration: input.ownerGeneration }); }.width('100%').padding({ left: owner.view.frame.layout.contentLeftInset(), right: owner.view.frame.layout.contentRightInset() }); }
    if (input.book().projectionStatus === 'unloaded' && input.book().chapters.length === 0) {
      ListItem() { Column() { ReaderPageState({ title: '正在读取章节下载情况…', loading: true }); }.width('100%').padding({ left: owner.view.frame.layout.contentLeftInset(), right: owner.view.frame.layout.contentRightInset() }); }
    } else if (input.book().projectionStatus === 'unavailable' && input.book().chapters.length === 0) {
      ListItem() { Column() { ReaderPageState({ title: '章节下载情况暂不可用', message: input.book().projectionError ?? '', actionLabel: '重试',
        onAction: (): void => {
          const current = owner.view.books.eventBook(input.book, input.ownerGeneration);
          if (current !== undefined && current.key === owner.view.frame.mount.detailKey() &&
            current.projectionStatus === 'unavailable' && current.chapters.length === 0) owner.view.onOpenBook(current);
        } }); }.width('100%').padding({ left: owner.view.frame.layout.contentLeftInset(), right: owner.view.frame.layout.contentRightInset() }); }
    } else if (input.book().projectionStatus === 'ready' && (input.book().chapters.length === 0 || input.book().totalChapters === 0)) {
      ListItem() {
        Column() {
          ReaderPageState({ title: input.book().totalChapters === 0 ? '暂无可下载章节' : '暂无章节下载信息' });
        }.width('100%').padding({ left: owner.view.frame.layout.contentLeftInset(), right: owner.view.frame.layout.contentRightInset() });
      }
    }
    LazyForEach(owner.chapterDataSource, (chapter: DownloadChapterView) => {
      ListItem() {
        Column() {
          if (owner.currentChapterView(input.book(), chapter).navigable) { DownloadChapterRow(owner, { book: input.book, chapter: owner.chapterGetter(input.book, chapter), ownerGeneration: input.ownerGeneration }); }
          else { DownloadChapterGroup(owner, { book: input.book, chapter: owner.chapterGetter(input.book, chapter), ownerGeneration: input.ownerGeneration }); }
        }.width('100%').padding({ left: owner.view.frame.layout.contentLeftInset(), right: owner.view.frame.layout.contentRightInset() });
      }
    }, (chapter: DownloadChapterView): string => JSON.stringify([chapter.key, chapter.chapterId]));
    if (!owner.view.frame.layout.fixedFooterVisible() &&
      !(input.book().sourceId === 'local' && owner.currentChapter() === undefined)) {
      ListItem() { SharedDownloadCompactDock({ owner: input.chromeOwner }); }
    }
  }.width('100%').height('100%').scrollBar(BarState.Auto).cachedCount(6)
    .onScrollStop((): void => { owner.captureChapterOffset(); owner.view.publishViewState(); })
    .onDidScroll((): void => {
      try {
        const offset = owner.chapterScroller.currentOffset()?.yOffset;
        input.chromeOwner.view.chrome.setHeaderScrolled(typeof offset === 'number' && Number.isFinite(offset) && offset > 4);
      } catch (_detached) {}
    })
    .onTouch((event: TouchEvent): void => owner.view.books.onListTouch(event))
    .onWillScroll((offset: number, _state: ScrollState, source: ScrollSource): void =>
      owner.view.books.onListWillScroll(offset, source, input.ownerGeneration, input.book().key))
    .onKeyEvent((): void => owner.retireReadingReturnFocus())
    .onAreaChange((_old: Area, area: Area): void => owner.recordLayoutArea(area))
    .contentStartOffset(readerScrollStartOffset(owner.view.frame.layout.scrollLayout()))
    .contentEndOffset(readerScrollEndOffset(owner.view.frame.layout.scrollLayout()));
}

interface DownloadChapterGroupInput {
  readonly book: () => DownloadBookView;
  readonly chapter: () => DownloadChapterView;
  readonly ownerGeneration: number;
}

@Builder
function DownloadChapterGroup(owner: SharedDownloadChapterListOwner, input: DownloadChapterGroupInput) {
  Row() {
    Text(input.chapter().title).fontFamily(TYPE_DOWNLOAD_CONTROL.fontFamily).fontWeight(TYPE_DOWNLOAD_CONTROL.fontWeight)
      .fontSize(TYPE_DOWNLOAD_CONTROL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_CONTROL.lineHeightFp, TYPE_DOWNLOAD_CONTROL.fontSizeFp)).halfLeading(true)
      .fontColor(readerAppColor('TOK_INK', owner.view.frame.scheme())).layoutWeight(1);
    if (owner.view.frame.mount.managing()) {
      Button({ type: ButtonType.Normal }) {
        Text('选择本卷').fontFamily(TYPE_DOWNLOAD_CONTROL.fontFamily).fontWeight(TYPE_DOWNLOAD_CONTROL.fontWeight)
          .fontSize(TYPE_DOWNLOAD_CONTROL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_CONTROL.lineHeightFp, TYPE_DOWNLOAD_CONTROL.fontSizeFp)).halfLeading(true).fontColor(sharedDownloadPrimaryInk(owner.view.frame.scheme()));
      }.constraintSize({
        minHeight: readerScaledControlHeight(28, 16, owner.view.frame.fontScale()),
        minWidth: DOWNLOAD_VISUAL.touchTarget,
      }).padding({ left: DOWNLOAD_VISUAL.progressGap, right: 0,
        top: DOWNLOAD_VISUAL.textActionPaddingY, bottom: DOWNLOAD_VISUAL.textActionPaddingY })
        .responseRegion(readerUnionTouchRegion('100%', readerScaledControlHeight(28, 16, owner.view.frame.fontScale())))
        .backgroundColor(Color.Transparent).borderRadius(0)
        .onClick((): void => {
          const currentBook = owner.view.books.eventBook(input.book, input.ownerGeneration);
          const currentChapter = owner.eventChapter(input.book, input.chapter, input.ownerGeneration);
          if (currentBook !== undefined && currentChapter !== undefined)
            owner.selectChapters(owner.groupChapters(currentBook, currentChapter), true);
        });
    }
  }.width('100%').alignItems(VerticalAlign.Center).constraintSize({ minHeight: 34 }).padding({ left: 12, right: 12, top: 7, bottom: 7 })
    .margin({ top: 10, bottom: 6 })
    .backgroundColor(readerAppColor('TOK_SURFACE_FIELD', owner.view.frame.scheme()))
    .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', owner.view.frame.scheme()) })
    .borderRadius(10);
}

interface DownloadChapterRowInput {
  readonly book: () => DownloadBookView;
  readonly chapter: () => DownloadChapterView;
  readonly ownerGeneration: number;
}

@Builder
function DownloadChapterRow(owner: SharedDownloadChapterListOwner, input: DownloadChapterRowInput) {
  Flex({ wrap: owner.chapterRowWrap(), alignItems: ItemAlign.Center,
    space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(8) } }) {
    if (owner.view.frame.mount.managing()) {
      Stack({ alignContent: Alignment.Center }) {
      Checkbox().select(owner.chapterSelected(input.chapter())).width(18).height(18)
        .shape(CheckBoxShape.CIRCLE)
        .accessibilityText(`选择章节：${input.chapter().title}，${input.book().title}`)
        .responseRegion(readerActionTouchRegion(18, 18))
        .enabled(input.chapter().chapterId.length > 0)
        .selectedColor(readerAppColor('TOK_PRIMARY_DARK', owner.view.frame.scheme()))
        .unselectedColor(readerAppColor('TOK_MUTED', owner.view.frame.scheme()))
        .mark({ strokeColor: readerAppColor('TOK_ON_PRIMARY', owner.view.frame.scheme()) })
        .onChange((selected: boolean): void => {
          const current = owner.eventChapter(input.book, input.chapter, input.ownerGeneration);
          if (current !== undefined) owner.toggleChapter(current, selected);
        });
      }.width(24).height(24);
    }
    Column({ space: 0 }) {
      Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center,
        space: { main: LengthMetrics.vp(DOWNLOAD_VISUAL.statusGap), cross: LengthMetrics.vp(DOWNLOAD_VISUAL.statusGap) } }) {
        Text(input.chapter().title).fontFamily(TYPE_DOWNLOAD_CHAPTER_TITLE.fontFamily).fontWeight(TYPE_DOWNLOAD_CHAPTER_TITLE.fontWeight)
          .fontSize(TYPE_DOWNLOAD_CHAPTER_TITLE.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_CHAPTER_TITLE.lineHeightFp, TYPE_DOWNLOAD_CHAPTER_TITLE.fontSizeFp)).halfLeading(true)
          .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor(readerAppColor(!input.chapter().localComplete && input.chapter().queueState === 'inProgress' ? 'TOK_PRIMARY_DARK' : 'TOK_INK', owner.view.frame.scheme())).flexGrow(1).flexShrink(0).flexBasis(owner.chapterTextMinimum())
          .id(sharedDownloadFocusKey(owner.chapterReadingFocusKey(input.chapter(), 'title'))).focusable(!owner.view.frame.mount.managing())
          .accessibilityRole(AccessibilityRoleType.BUTTON)
          .accessibilityText(`打开章节：${input.chapter().title}，${input.book().title}`)
          .accessibilityLevel(owner.view.frame.mount.managing() ? 'no' : 'yes')
          .constraintSize({ minWidth: owner.chapterTextMinimum(), maxWidth: '100%' })
          .responseRegion(readerUnionTouchRegion('100%', readerScaledControlHeight(20, 20, owner.view.frame.fontScale())))
          .onClick((): void => { if (!owner.view.frame.mount.managing()) owner.showReadTarget(input.book(), input.chapter(), input.ownerGeneration); });
        if (sharedDownloadCurrentChapter(input.book())?.key === input.chapter().key) {
          Text('当前阅读').fontFamily(TYPE_DOWNLOAD_TAG.fontFamily).fontWeight(TYPE_DOWNLOAD_TAG.fontWeight)
            .fontSize(TYPE_DOWNLOAD_TAG.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_TAG.lineHeightFp, TYPE_DOWNLOAD_TAG.fontSizeFp)).halfLeading(true)
            .fontColor(readerAppColor('TOK_PRIMARY_DARK', owner.view.frame.scheme())).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).flexShrink(0)
            .padding({ left: 5, right: 5, top: 1, bottom: 1 })
            .backgroundColor(readerAppColor('TOK_PRIMARY_SOFT', owner.view.frame.scheme())).borderRadius(5);
        }
      }.width('100%');
      Text(downloadChapterDetailLabel(input.book().contentKind, input.chapter())).fontFamily(TYPE_DOWNLOAD_META.fontFamily).fontWeight(TYPE_DOWNLOAD_META.fontWeight)
        .fontSize(TYPE_DOWNLOAD_META.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_META.lineHeightFp, TYPE_DOWNLOAD_META.fontSizeFp)).halfLeading(true)
        .fontColor(readerAppColor('TOK_MUTED', owner.view.frame.scheme())).width('100%')
        .constraintSize({ minHeight: Math.ceil(15 * owner.view.frame.fontScale()) }).margin({ top: 2 });
    }.flexGrow(1).flexShrink(owner.view.frame.mount.managing() || owner.chapterRowWrap() === FlexWrap.NoWrap ? 1 : 0)
      .flexBasis(owner.chapterTextMinimum())
      .constraintSize({ minWidth: owner.chapterTextMinimum() }).alignItems(HorizontalAlign.Start);
    if (!owner.view.frame.mount.managing()) {
      Row({ space: 6 }) {
      Button({ type: ButtonType.Capsule, stateEffect: true }) {
        Text(input.book().sourceId === 'local' ? '阅读' : owner.chapterButtonLabel(input.chapter())).fontFamily(TYPE_DOWNLOAD_META.fontFamily).fontWeight(500)
          .fontSize(TYPE_DOWNLOAD_META.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_META.lineHeightFp, TYPE_DOWNLOAD_META.fontSizeFp)).halfLeading(true)
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor(owner.chapterButtonInk(input.chapter()));
      }.constraintSize({
        minHeight: readerScaledControlHeight(28, 15, owner.view.frame.fontScale()),
        minWidth: 48,
      }).responseRegion(readerUnionTouchRegion('100%', readerScaledControlHeight(28, 15, owner.view.frame.fontScale())))
        .id(input.chapter().localComplete || input.book().sourceId === 'local' ? sharedDownloadFocusKey(owner.chapterReadingFocusKey(input.chapter(), 'action')) : '')
        .backgroundColor(owner.chapterButtonSurface(input.chapter()))
        .padding({ left: 12, right: 12 })
        .enabled(input.book().sourceId === 'local' || input.chapter().queueState !== 'unknown' || input.chapter().localComplete)
        .onClick((): void => {
          const currentBook = owner.view.books.eventBook(input.book, input.ownerGeneration);
          const currentChapter = owner.eventChapter(input.book, input.chapter, input.ownerGeneration);
          if (currentBook === undefined || currentChapter === undefined) return;
          if (currentBook.sourceId === 'local' || currentChapter.localComplete) {
            owner.showReadTarget(currentBook, currentChapter, input.ownerGeneration, 'action');
          } else {
            owner.view.actions.runChapterAction(currentBook.key, sharedDownloadChapterProof(currentChapter),
              sharedDownloadChapterIsRunning(currentChapter) ? 'pause' : 'download');
          }
        });
      if (input.book().sourceId !== 'local') {
        SharedDownloadMoreButton(owner.view.frame, { label: (): string => `${input.chapter().title}的章节操作`, action: (): void => {
          const currentBook = owner.view.books.eventBook(input.book, input.ownerGeneration);
          const currentChapter = owner.eventChapter(input.book, input.chapter, input.ownerGeneration);
          if (currentBook === undefined || currentChapter === undefined) return;
          owner.view.actions.openChapterActions(currentBook.key, sharedDownloadChapterProof(currentChapter), owner.chapterMenuFocusKey(currentChapter));
        }, chapter: true, focusTarget: (): string => owner.chapterMenuFocusKey(input.chapter()) });
      }
      }.flexShrink(0).alignItems(VerticalAlign.Center);
    }
  }.width('100%').constraintSize({ minHeight: 52 })
    .padding({ left: 12, right: 12, top: 10, bottom: 10 })
    .backgroundColor(readerAppColor('TOK_CARD_BG', owner.view.frame.scheme()))
    .border({
      width: {
        left: TOK_BORDER_W,
        right: TOK_BORDER_W,
        top: owner.chapterGroupStart(input.book(), input.chapter()) ? TOK_BORDER_W : 0,
        bottom: TOK_BORDER_W,
      },
      color: {
        left: readerAppColor('TOK_LINE', owner.view.frame.scheme()),
        right: readerAppColor('TOK_LINE', owner.view.frame.scheme()),
        top: readerAppColor('TOK_LINE', owner.view.frame.scheme()),
        bottom: readerAppColor('TOK_LINE', owner.view.frame.scheme()),
      },
    })
    .borderRadius({
      topLeft: owner.chapterGroupStart(input.book(), input.chapter()) ? 14 : 0,
      topRight: owner.chapterGroupStart(input.book(), input.chapter()) ? 14 : 0,
      bottomLeft: owner.chapterGroupEnd(input.book(), input.chapter()) ? 14 : 0,
      bottomRight: owner.chapterGroupEnd(input.book(), input.chapter()) ? 14 : 0,
    });
}
