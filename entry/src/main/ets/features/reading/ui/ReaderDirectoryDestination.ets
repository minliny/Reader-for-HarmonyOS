import type { MangaDownloadAction, MangaDownloadActionId } from '../../../common/MangaDownloadContracts';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { ReaderBookIdentity } from '../presentation/ReaderBookmarkProjection';
import type { ReaderDirectoryChapterStartBookmarkRequest } from '../presentation/ReaderDirectoryMarkerState';
import type { ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import { EMPTY_READING_DIRECTORY_RECOVERY, type ReadingDirectoryRecovery } from '../presentation/ReadingDirectoryRecovery';
import { ReaderFullDirectory } from './ReaderFullDirectory';
import type { RemoteReadingPositionScope } from '../../../common/reading/RemoteReadingPositionMigration';

interface ReaderDirectoryBackBridge {
  readonly opening: number;
  readonly identity: string;
  readonly handler: () => boolean;
}

/** Directory reached from book detail or an already mounted reader. */
@Component
export struct ReaderDirectoryDestination {
  @Prop reduceMotion: boolean = false;
  @Prop headerTopSafeInset: number = -1;
  @Prop opening: number = 0;
  @Prop catalogContext: 'detail' | 'reader' = 'reader';
  @Prop contentKind: 'text' | 'manga' = 'text';
  @Prop sourceId: string = '';
  @Prop bookId: string = '';
  @Prop bookTitle: string = '';
  @Prop bookKind: string = '';
  @Prop chapterTitle: string = '';
  @Prop currentChapterIndex: number = -1;
  @Prop currentPageOrdinal: number = -1;
  @Prop currentPageTotal: number = -1;
  @Prop entries: LocalReadingTocEntry[] = [];
  @Prop catalogMessage: string = '';
  @Prop catalogBusy: boolean = false;
  @Prop directoryRecovery: ReadingDirectoryRecovery = EMPTY_READING_DIRECTORY_RECOVERY;
  @Prop @Watch('publishTemporaryBack') interactive: boolean = true;
  @Prop offlineBookOperationActive: boolean = false;
  @Prop mangaDownloadEnabled: boolean = false;
  @Prop chapterStartBookmarkCreationEnabled: boolean = false;
  bookmarkIdentity: ReaderBookIdentity | undefined = undefined;
  private mounted: boolean = false;
  private backBridge: ReaderDirectoryBackBridge | undefined = undefined;
  private backBridgeRevision: number = 0;
  isOpeningCurrent: (opening: number) => boolean = (_opening: number): boolean => true;

  onReconcileBookmarks: (generation: number, identity: string) => void = (): void => {};
  onContinueBookmarks: (generation: number, identity: string) => void = (): void => {};
  onReconcileOffline: (generation: number, identity: string) => void = (): void => {};
  onContinueOffline: (generation: number, identity: string) => void = (): void => {};
  onLoadDownloadActions: (chapterIndex?: number) => Promise<MangaDownloadAction[]> = async (): Promise<MangaDownloadAction[]> => [];
  onDownloadAction: (action: MangaDownloadActionId, chapterIndex?: number) => Promise<void> = async (): Promise<void> => {};
  onSelectChapter: (chapterIndex: number) => void = (): void => {};
  onSelectNavigationTarget: (chapterIndex: number, chapterOffsetScalar: number,
    positionScope?: RemoteReadingPositionScope, directoryTargetProof?: ReaderDirectoryTargetProof) => void = (): void => {};
  onSelectBookmark: ((bookmarkId: string, chapterIndex: number, chapterOffset: number,
    positionScope?: RemoteReadingPositionScope) => void) | undefined = undefined;
  onDownloadChapter: (chapterIndex: number) => void = (): void => {};
  onDownloadBook: () => void = (): void => {};
  onOpenCacheManagement: () => void = (): void => {};
  onClearBookOffline: () => void = (): void => {};
  onDeleteBookmarks: (times: number[]) => void = (): void => {};
  onCreateChapterStartBookmark: (request: ReaderDirectoryChapterStartBookmarkRequest) => void = (): void => {};
  onRetryCatalog: () => void = (): void => {};
  onSwitchSource: () => void = (): void => {};
  onBack: () => void = (): void => {};
  onTemporaryBackBridge: (handler: (() => boolean) | undefined, identity: string, opening: number) => void = (): void => {};

  aboutToAppear(): void { this.mounted = true; }
  aboutToDisappear(): void {
    this.mounted = false;
    this.publishTemporaryBack();
    this.backBridge = undefined;
  }

  private canHandle(opening: number): boolean {
    return this.mounted && this.interactive && opening === this.opening && this.isOpeningCurrent(opening);
  }

  private forwardTemporaryBack(opening: number, handler: (() => boolean) | undefined, identity: string): void {
    if (handler === undefined) {
      if (this.backBridge?.identity === identity && this.backBridge?.opening === opening) {
        this.backBridge = undefined;
        this.backBridgeRevision += 1;
      }
      this.onTemporaryBackBridge(undefined, identity, opening);
    } else if (opening === this.opening) {
      this.backBridge = { opening, identity, handler };
      this.publishTemporaryBack();
    }
  }

  private publishTemporaryBack(): void {
    const bridge = this.backBridge;
    const revision = ++this.backBridgeRevision;
    if (bridge === undefined) return;
    const handler = this.canHandle(bridge.opening) ?
      (): boolean => revision === this.backBridgeRevision && this.canHandle(bridge.opening) && bridge.handler() :
      undefined;
    this.onTemporaryBackBridge(handler, bridge.identity, bridge.opening);
  }

  build() {
    ForEach([this.opening], (opening: number): void => {
      this.catalog(opening);
    }, (opening: number): string => opening.toString());
  }

  @Builder
  private catalog(opening: number) {
    ReaderFullDirectory({ reduceMotion: this.reduceMotion, manga: this.contentKind === 'manga',
      currentPageOrdinal: this.currentPageOrdinal, currentPageTotal: this.currentPageTotal,
      mangaDownloadEnabled: this.mangaDownloadEnabled,
      onLoadDownloadActions: this.onLoadDownloadActions, onDownloadAction: this.onDownloadAction,
      headerTopSafeInset: this.headerTopSafeInset,
      sourceId: this.sourceId, bookId: this.bookId, bookTitle: this.bookTitle, bookKind: this.bookKind,
      interactive: this.interactive, isOpeningCurrent: (): boolean => this.canHandle(opening),
      chapterTitle: this.chapterTitle, catalogContext: this.catalogContext,
      entries: this.entries, catalogMessage: this.catalogMessage, catalogBusy: this.catalogBusy,
      directoryRecovery: this.directoryRecovery, currentChapterIndex: this.currentChapterIndex,
      onReconcileBookmarks: this.onReconcileBookmarks, onContinueBookmarks: this.onContinueBookmarks,
      onReconcileOffline: this.onReconcileOffline, onContinueOffline: this.onContinueOffline,
      offlineBookOperationActive: this.offlineBookOperationActive, bookmarkIdentity: this.bookmarkIdentity,
      onSelectChapter: this.onSelectChapter, onSelectNavigationTarget: this.onSelectNavigationTarget,
      onSelectBookmark: this.onSelectBookmark, onDownloadChapter: this.onDownloadChapter,
      onDownloadBook: this.onDownloadBook, onOpenCacheManagement: this.onOpenCacheManagement, onClearBookOffline: this.onClearBookOffline,
      onDeleteBookmarks: this.onDeleteBookmarks, chapterStartBookmarkCreationEnabled: this.chapterStartBookmarkCreationEnabled,
      onCreateChapterStartBookmark: this.onCreateChapterStartBookmark,
      onRetryCatalog: this.onRetryCatalog, onSwitchSource: this.onSwitchSource,
      onTemporaryBackBridge: (handler: (() => boolean) | undefined, identity: string): void =>
        this.forwardTemporaryBack(opening, handler, identity),
      onExit: this.onBack,
    })
      .accessibilityLevel(this.interactive ? 'auto' : 'no-hide-descendants')
      .hitTestBehavior(this.interactive ? HitTestMode.Default : HitTestMode.None);
  }
}
