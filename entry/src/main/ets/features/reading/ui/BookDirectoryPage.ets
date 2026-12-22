import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { RemoteReadingPositionScope } from '../../../common/reading/RemoteReadingPositionMigration';
import type { ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import type { MangaDownloadAction, MangaDownloadActionId } from '../../../common/MangaDownloadContracts';
import type { ReaderDirectoryNavigationPortFactory } from '../application/ReaderDirectoryNavigation';
import type { ReaderSecondaryChrome } from '../../../ui/chrome/ReaderSecondaryChrome';
import { EMPTY_READING_DIRECTORY_RECOVERY, type ReadingDirectoryRecovery } from '../presentation/ReadingDirectoryRecovery';
import { ReaderFullDirectory } from './ReaderFullDirectory';

/** The manga route and source-switch catalog present the same directory. */
@Component
export struct BookDirectoryPage {
  @Prop sourceId: string = '';
  @Prop bookId: string = '';
  @Prop catalogContext: 'detail' | 'reader' = 'reader';
  @Prop headerTopSafeInset: number = -1;
  @Prop bookTitle: string = '';
  @Prop entries: LocalReadingTocEntry[] = [];
  @Prop catalogMessage: string = '';
  @Prop catalogBusy: boolean = false;
  @Prop interactive: boolean = true;
  @Prop selectionBusy: boolean = false;
  @Prop reduceMotion: boolean = false;
  @Prop directoryRecovery: ReadingDirectoryRecovery = EMPTY_READING_DIRECTORY_RECOVERY;
  @Prop currentChapterIndex: number = -1;
  @Prop currentPageOrdinal: number = -1;
  @Prop currentPageTotal: number = -1;
  @Prop mangaDownloadEnabled: boolean = false;
  secondaryChrome: ReaderSecondaryChrome | undefined = undefined;
  navigationPortFactory?: ReaderDirectoryNavigationPortFactory;
  isOpeningCurrent: () => boolean = (): boolean => true;
  onReconcileBookmarks: (generation: number, identity: string) => void = (): void => {};
  onContinueBookmarks: (generation: number, identity: string) => void = (): void => {};
  onReconcileOffline: (generation: number, identity: string) => void = (): void => {};
  onContinueOffline: (generation: number, identity: string) => void = (): void => {};
  onLoadDownloadActions: (index?: number) => Promise<MangaDownloadAction[]> = async (): Promise<MangaDownloadAction[]> => [];
  onDownloadAction: (action: MangaDownloadActionId, index?: number) => Promise<void> = async (): Promise<void> => {};
  onOpenCacheManagement: () => void = (): void => {};
  onBack: () => void = (): void => {};
  onTemporaryBackBridge: (handler: (() => boolean) | undefined, identity: string) => void = (): void => {};
  onRetryCatalog: () => void = (): void => {};
  onSelectChapter: (index: number) => void = (_index: number): void => {};
  onSelectNavigationTarget: (index: number, offset: number, scope?: RemoteReadingPositionScope, proof?: ReaderDirectoryTargetProof) => void = (): void => {};

  build() {
    ReaderFullDirectory({ manga: true, sourceId: this.sourceId, bookId: this.bookId, bookTitle: this.bookTitle,
      catalogContext: this.catalogContext, headerTopSafeInset: this.headerTopSafeInset, entries: this.entries,
      catalogMessage: this.catalogMessage, catalogBusy: this.catalogBusy, interactive: this.interactive,
      selectionBusy: this.selectionBusy, reduceMotion: this.reduceMotion, directoryRecovery: this.directoryRecovery,
      currentChapterIndex: this.currentChapterIndex, currentPageOrdinal: this.currentPageOrdinal, currentPageTotal: this.currentPageTotal,
      mangaDownloadEnabled: this.mangaDownloadEnabled, secondaryChrome: this.secondaryChrome, isOpeningCurrent: this.isOpeningCurrent,
      navigationPortFactory: this.navigationPortFactory,
      onReconcileBookmarks: this.onReconcileBookmarks, onContinueBookmarks: this.onContinueBookmarks,
      onReconcileOffline: this.onReconcileOffline, onContinueOffline: this.onContinueOffline,
      onLoadDownloadActions: this.onLoadDownloadActions, onDownloadAction: this.onDownloadAction,
      onOpenCacheManagement: this.onOpenCacheManagement, onRetryCatalog: this.onRetryCatalog, onSelectChapter: this.onSelectChapter,
      onSelectNavigationTarget: this.onSelectNavigationTarget, onTemporaryBackBridge: this.onTemporaryBackBridge, onExit: this.onBack,
    });
  }
}
