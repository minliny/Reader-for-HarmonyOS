import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { ReadingBookDetail } from '../../../common/reading/ReadingBookDetail';
import type { ReaderBookIdentity } from '../presentation/ReaderBookmarkProjection';
import { EMPTY_READING_DIRECTORY_RECOVERY, type ReadingDirectoryRecovery } from '../presentation/ReadingDirectoryRecovery';
import type { ReaderDirectoryOperations } from '../presentation/ReaderDirectoryOperations';
import {
  ReadingEntryPresentation,
  readerDirectoryActions,
  type ReaderDirectoryActions,
  type ReadingDirectoryNavigationPorts,
} from '../presentation/ReadingEntryPresentation';
import type { ReaderSecondaryChrome } from '../../../ui/chrome/ReaderSecondaryChrome';
import { ReaderDirectoryDestination } from './ReaderDirectoryDestination';

interface DetailDirectoryPaint {
  book: ReadingBookDetail;
  opening: number;
  chapterTitle: string;
  currentChapterIndex: number;
  currentChapterOffsetScalar: number;
  entries: LocalReadingTocEntry[];
  catalogMessage: string;
  catalogBusy: boolean;
  recovery: ReadingDirectoryRecovery;
  offlineBookOperationActive: boolean;
  bookmarkIdentity?: ReaderBookIdentity;
  mangaDownloadEnabled: boolean;
  headerTopSafeInset: number;
}

@Component
export struct DetailDirectoryScene {
  @Prop reduceMotion: boolean = false;
  @ObjectLink @Watch('schedulePaintCapture') reading: ReadingEntryPresentation;
  @Prop @Watch('schedulePaintCapture') interactive: boolean = true;
  @Prop @Watch('schedulePaintCapture') laneActive: boolean = true;
  @Prop @Watch('schedulePaintCapture') mangaDownloadEnabled: boolean = false;
  @Prop @Watch('schedulePaintCapture') headerTopSafeInset: number = -1;
  secondaryChrome: ReaderSecondaryChrome | undefined = undefined;
  operations: ReaderDirectoryOperations | undefined = undefined;
  navigation: ReadingDirectoryNavigationPorts | undefined = undefined;
  isActiveLane: (() => boolean) | undefined = undefined;
  isOpeningCurrent: (opening: number) => boolean = (): boolean => false;
  onRetryCatalog: () => void = (): void => {};
  onSwitchSource: () => void = (): void => {};
  onBack: () => void = (): void => {};
  onTemporaryBackBridge: (handler: (() => boolean) | undefined, identity: string, opening: number) => void = (): void => {};
  @State private paint: DetailDirectoryPaint | undefined = undefined;
  private mounted: boolean = false;
  private paintCaptureScheduled: boolean = false;
  private readonly directoryActions: ReaderDirectoryActions = readerDirectoryActions(() => this.reading,
    () => this.navigation, () => this.operations);

  aboutToAppear(): void {
    this.mounted = true;
    this.capturePaint();
    if (this.paint === undefined) this.schedulePaintCapture();
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.paintCaptureScheduled = false;
  }

  private openingCurrent(opening: number): boolean {
    return this.isActiveLane?.() !== false && this.isOpeningCurrent(opening);
  }

  private schedulePaintCapture(): void {
    if (!this.mounted || this.paintCaptureScheduled) return;
    this.paintCaptureScheduled = true;
    void Promise.resolve().then((): void => {
      if (!this.mounted) return;
      this.paintCaptureScheduled = false;
      this.capturePaint();
    });
  }

  private capturePaint(): void {
    const book = this.reading.book, opening = this.reading.detailDirectoryPresentationGeneration;
    // Capture once the current routing update has finished retiring its inputs.
    if (book === undefined || !this.interactive || !this.openingCurrent(opening)) return;
    this.paint = {
      book, opening, chapterTitle: this.reading.directoryChapterTitle,
      currentChapterIndex: book.contentKind === 'manga' ?
        book.mangaPosition?.chapterIndex ?? this.reading.directoryCurrentChapterIndex : this.reading.directoryCurrentChapterIndex,
      currentChapterOffsetScalar: book.contentKind === 'manga' ? 0 : this.reading.directoryCurrentChapterOffsetScalar,
      entries: this.reading.toc, catalogMessage: this.reading.loadingMessage, catalogBusy: this.reading.catalogBusy,
      recovery: this.operations?.recovery(this.reading.directoryOperation, this.reading.offlineOperation) ??
        EMPTY_READING_DIRECTORY_RECOVERY,
      offlineBookOperationActive: this.reading.offlineOperationActive, bookmarkIdentity: this.reading.bookmarkIdentity(),
      mangaDownloadEnabled: this.mangaDownloadEnabled, headerTopSafeInset: this.headerTopSafeInset,
    };
  }

  build() {
    if (this.paint !== undefined) {
      ReaderDirectoryDestination({ reduceMotion: this.reduceMotion,
        opening: this.paint.opening, secondaryChrome: this.secondaryChrome,
        headerTopSafeInset: this.paint.headerTopSafeInset,
        isOpeningCurrent: (opening: number): boolean => this.openingCurrent(opening),
        catalogContext: 'detail', contentKind: this.paint.book.contentKind === 'manga' ? 'manga' : 'text',
        sourceId: this.paint.book.sourceId, bookId: this.paint.book.bookId,
        bookKind: this.paint.book.kind ?? '', bookTitle: this.paint.book.title,
        chapterTitle: this.paint.chapterTitle, currentChapterIndex: this.paint.currentChapterIndex,
        currentChapterOffsetScalar: this.paint.currentChapterOffsetScalar,
        currentPageOrdinal: this.paint.book.mangaPosition?.pageOrdinal ?? -1,
        currentPageTotal: this.paint.book.mangaPosition?.totalPages ?? -1,
        entries: this.paint.entries, catalogMessage: this.paint.catalogMessage, catalogBusy: this.paint.catalogBusy,
        directoryRecovery: this.paint.recovery,
        interactive: this.interactive && this.laneActive,
        offlineBookOperationActive: this.paint.offlineBookOperationActive,
        onReconcileBookmarks: this.directoryActions.reconcileBookmarks,
        onContinueBookmarks: this.directoryActions.continueBookmarks,
        onReconcileOffline: this.directoryActions.reconcileOffline,
        onContinueOffline: this.directoryActions.continueOffline,
        mangaDownloadEnabled: this.paint.mangaDownloadEnabled,
        onLoadDownloadActions: this.directoryActions.loadMangaActions,
        onDownloadAction: this.directoryActions.performMangaAction,
        onSelectChapter: this.directoryActions.selectChapter,
        onSelectNavigationTarget: this.directoryActions.selectTarget,
        onSelectBookmark: this.directoryActions.selectBookmark,
        bookmarkIdentity: this.paint.bookmarkIdentity,
        onDownloadChapter: this.directoryActions.downloadChapter,
        onDownloadBook: this.directoryActions.downloadBook,
        onOpenCacheManagement: this.directoryActions.openCacheManagement,
        onClearBookOffline: this.directoryActions.clearBookOffline,
        onDeleteBookmarks: this.directoryActions.deleteBookmarks,
        chapterStartBookmarkCreationEnabled: true,
        onCreateChapterStartBookmark: this.directoryActions.createChapterStart,
        onRetryCatalog: (): void => this.onRetryCatalog(),
        onSwitchSource: (): void => this.onSwitchSource(),
        onTemporaryBackBridge: (handler: (() => boolean) | undefined, identity: string, opening: number): void =>
          this.onTemporaryBackBridge(handler, identity, opening),
        onBack: (): void => this.onBack(),
      }).width('100%').height('100%');
    }
  }
}
