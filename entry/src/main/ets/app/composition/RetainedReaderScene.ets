import type { ChapterPayDecision } from '../../common/reading/ChapterPayActionPolicy';
import type { ReaderRuntimeOwner } from '../ReaderRuntimeOwner';
import { MangaSourceSwitchPresentation } from '../../features/manga/presentation/MangaSourceSwitchPresentation';
import { readerEntryPresentation, type ReaderRetainedPresentation } from '../../features/reading/ui/LocalReadingExperience';
import type { ReadingCommit } from '../../features/reading/application/ReadingCommit';
import type { ReadingPrefetchActivity } from '../../features/reading/application/ReadingPrefetchHost';
import type { RemoteReadingFailureKind } from '../../common/reading/RemoteContentAdmission';
import type { LocalReadingTocEntry } from '../../common/reading/LocalReadingFlowTypes';
import type { RemoteReadingSession } from '../../common/reading/ReadingFlowTypes';
import { ReadingCommitPresentation } from '../../features/reading/presentation/ReadingCommitPresentation';
import type {
  ReaderCurrentPageBookmarkRequest,
  ReaderPageBookmarkToggleRequest,
} from '../../features/reading/presentation/ReaderBookmarkProjection';
import type { ReaderDirectoryOperations } from '../../features/reading/presentation/ReaderDirectoryOperations';
import {
  ReadingEntryPresentation,
  readerDirectoryActions,
  type ReaderDirectoryActions,
  type ReaderExitRequest,
  type ReadingDirectoryNavigationPorts,
} from '../../features/reading/presentation/ReadingEntryPresentation';
import { isDefaultCoverUrl } from '../../common/reading/CoverChangePolicy';
import { ReaderShell } from '../../features/reading/ui/ReaderShell';
import { SourceSwitchPresentation } from '../../features/source/presentation/SourceSwitchPresentation';
import type { ReaderSourceSwitchActions } from './ReaderSourceSwitchActions';

export interface RetainedReaderScenePorts {
  runtime: () => ReaderRuntimeOwner | undefined;
  inputCurrent: (readerIdentity: string) => boolean;
  directory: ReaderDirectoryOperations;
  directoryNavigation: ReadingDirectoryNavigationPorts;
  toggleShelf: () => void;
  openGroup: (focusId?: string) => void;
  loginMangaSource: () => Promise<void>;
  attachExit: (request: ReaderExitRequest, identity: string, current: () => boolean,
    mangaGeneration?: number) => (() => void) | undefined;
  exit: (identity: string) => void;
  cancelExit: (identity: string) => void;
  ready: (chapter: number, sourceId: string, bookId: string, generation: number) => void;
  sessionReady: (session: RemoteReadingSession, refreshDirectoryDisplay?: boolean) => void;
  resetFeedback: () => void;
  confirmChapterPay: ChapterPayDecision;
  openBookInfo: () => void;
  openRulesManagement?: () => void;
  openDownloads: () => void;
  isDirectoryOpeningCurrent: (opening: number) => boolean;
  directoryBack: (handler: (() => boolean) | undefined, identity: string, opening: number) => void;
  openDirectory: () => void;
  closeDirectory: () => void;
  openSourceSwitch: (focusId?: string) => void;
  sourceSwitch: ReaderSourceSwitchActions;
  resolveSourceSwitchTransaction: (sourceId: string, bookId: string) => Promise<string | undefined>;
}

/** Maps the admitted reading session onto the retained reader shell. */
@Component
export struct RetainedReaderScene {
  @ObjectLink reading: ReadingEntryPresentation;
  @ObjectLink commits: ReadingCommitPresentation;
  @ObjectLink source: SourceSwitchPresentation;
  @ObjectLink manga: MangaSourceSwitchPresentation;
  @Prop visibleRoute: 'reading' | 'directory' | undefined = undefined;
  @Prop ownsWindowChrome: boolean = true;
  onBack: () => boolean = (): boolean => false;
  @Prop reduceMotion: boolean = false;
  @Prop expandedLayout: boolean = false;
  @Prop inputAllowed: boolean = true;
  @State private catalogRetryRequest: number = 0;
  ports: RetainedReaderScenePorts | undefined = undefined;
  private readonly directoryActions: ReaderDirectoryActions = readerDirectoryActions(() => this.reading,
    () => this.ports?.directoryNavigation, () => this.ports?.directory);

  build() {
    if (this.reading.book !== undefined && this.ports !== undefined) {
      ReaderShell({
        contentKind: this.reading.contentKind, inBookshelf: this.reading.inBookshelf,
        bookId: this.reading.book.bookId, bookTitle: this.reading.book.title,
        bookAuthor: this.reading.book.author,
        bookCoverUrl: isDefaultCoverUrl(this.reading.book.customCoverUrl)
          ? ''
          : (this.reading.book.displayCoverUrl ?? this.reading.book.effectiveCoverUrl ??
            this.reading.book.customCoverUrl ?? this.reading.book.coverUrl ?? ''),
        latestChapterTitle: this.reading.book.lastChapter ?? '', sourceId: this.reading.book.sourceId,
        sourceName: this.reading.book.sourceName, bookKind: this.reading.book.kind,
        remoteSession: this.reading.session, remoteBookSeed: this.reading.seed,
        entryPresentationProvider: (): ReaderRetainedPresentation | undefined => this.reading.book === undefined ? undefined :
          readerEntryPresentation(this.reading.book.sourceId, this.reading.book.bookId),
        sourceSwitchFailureMessage: this.source.failureMessage, sourceSwitchScopeId: this.source.scopeId,
        sourceSwitchCompletion: this.commits.completion, sourceSwitchTransactionId: this.source.currentTransaction(this.reading.book),
        readerSwitchPresentationOwned: this.source.readerSwitchPresentationOwns(this.reading.book),
        sourceSwitchRollbackInFlight: this.source.rollbackInFlight,
        onRetryFailedSourceSwitch: this.ports.sourceSwitch.retryFailure, onDismissSourceSwitchFailure: this.ports.sourceSwitch.dismissFailure,
        onRollbackReaderTarget: this.ports.sourceSwitch.rollbackReaderTarget,
        resolveSourceSwitchTransactionId: this.ports.resolveSourceSwitchTransaction,
        onRemoteSessionReady: this.ports.sessionReady,
        totalChapters: this.reading.toc.length, requestedChapterIndex: this.reading.requestedChapterIndex,
        mangaChapterRequestGeneration: this.reading.mangaChapterRequestGeneration,
        mangaStartAtChapterFirst: this.reading.mangaStartsAtChapterBeginning(),
        requestedMangaDirectoryTargetProof: this.reading.requestedMangaDirectoryTargetProof,
        requestedMangaOfflineChapterId: this.reading.requestedMangaOfflineChapterId,
        requestedBookmarkAnchor: this.reading.requestedBookmarkAnchor, bookmarkIdentity: this.reading.bookmarkIdentity(),
        expandedLayout: this.expandedLayout, reduceMotion: this.reduceMotion,
        visible: this.visibleRoute !== undefined, ownsWindowChrome: this.ownsWindowChrome,
        route: this.visibleRoute ?? 'reading', inputAllowed: this.inputAllowed,
        inputCurrent: (readerIdentity: string): boolean => this.ports?.inputCurrent(readerIdentity) === true,
        tocEntries: this.reading.toc, catalogMessage: this.reading.loadingMessage, catalogBusy: this.reading.catalogBusy,
        bookmarkLoadMessage: this.ports.directory.bookmarkMessage(this.reading.directoryOperation),
        directoryCurrentChapterIndex: this.reading.directoryCurrentChapterIndex,
        directoryCurrentChapterOffsetScalar: this.reading.directoryCurrentChapterOffsetScalar,
        directoryChapterTitle: this.reading.directoryChapterTitle,
        directoryCurrentPageOrdinal: this.reading.book.mangaPosition?.chapterIndex === this.reading.directoryCurrentChapterIndex ?
          this.reading.book.mangaPosition?.pageOrdinal ?? -1 : -1,
        directoryCurrentPageTotal: this.reading.book.mangaPosition?.chapterIndex === this.reading.directoryCurrentChapterIndex ?
          this.reading.book.mangaPosition?.totalPages ?? -1 : -1,
        offlineBookOperationActive: this.reading.offlineOperationActive,
        directoryRecovery: this.ports.directory.recovery(this.reading.directoryOperation, this.reading.offlineOperation,
          this.reading.bookmarkRecoveryRevision),
        onReconcileBookmarks: this.directoryActions.reconcileBookmarks,
        onContinueBookmarks: this.directoryActions.continueBookmarks,
        onReconcileOffline: this.directoryActions.reconcileOffline,
        onContinueOffline: this.directoryActions.continueOffline,
        mangaDownloadEnabled: this.reading.contentKind === 'manga' && this.ports.runtime()?.supportsCoreCapability('manga.offline.v1') === true,
        onLoadMangaDownloadActions: this.directoryActions.loadMangaActions,
        onMangaDownloadAction: this.directoryActions.performMangaAction,
        chapterStartBookmarkCreationEnabled: true,
        // Observe the attachment directly, including the last exit callback after visible has changed.
        sourceSwitchVisible: this.source.visible, sourceSwitchPresented: this.source.surfaceAttached || this.source.visible,
        sourceSwitchSurface: this.source, sourceSwitchCovered: this.manga.selectionVisible, sourceSwitchState: this.source.state,
        sourceSwitchActionDecision: this.source.actions(),
        allowCancelSourceSwitchWhilePreparing: this.manga.canCancelPreparation() ||
          this.source.host()?.canClose(this.source.scopeId) === true,
        onExitRequestHandler: this.ports.attachExit, onExit: this.ports.exit, onExitCancelled: this.ports.cancelExit,
        onOpenBookInfo: this.ports.openBookInfo, onOpenRulesManagement: this.ports.openRulesManagement, onOpenDownloads: this.ports.openDownloads,
        onRetryCatalog: (): void => {
          this.ports?.directory.loadDirectory();
          this.catalogRetryRequest += 1;
        },
        catalogRetryRequest: this.catalogRetryRequest,
        onToggleShelf: this.ports.toggleShelf, onOpenGroup: this.ports.openGroup, onMangaLogin: this.ports.loginMangaSource,
        readingReadyGeneration: this.reading.readyGeneration, onReadingReady: this.ports.ready,
        onReadingCommitted: (commit: ReadingCommit): void => this.commits.accept(commit),
        onReadingPrefetchActivity: (sourceId: string, bookId: string, activity: ReadingPrefetchActivity): void =>
          this.commits.observeReading(sourceId, bookId, activity),
        confirmChapterPay: this.ports.confirmChapterPay,
        onReadingFailure: (sourceId: string, bookId: string, message: string, kind?: RemoteReadingFailureKind): void => {
          if (this.ports?.runtime() !== undefined) this.reading.projectReaderFailure(sourceId, bookId, message, kind);
        },
        onChapterCommitted: (chapter: number, title: string): void => {
          const ports = this.ports, owner = ports?.runtime();
          if (ports !== undefined && owner !== undefined) this.reading.commitDirectoryChapter(owner, chapter, title, ports.resetFeedback);
        },
        onAdjacentChapterCommitted: (chapter: number, title: string): void => {
          const ports = this.ports, owner = ports?.runtime();
          if (ports !== undefined && owner !== undefined) this.reading.commitMangaAdjacentChapter(owner, chapter, title, ports.resetFeedback);
        },
        onSelectChapter: this.directoryActions.selectChapter,
        onSelectNavigationTarget: this.directoryActions.selectTarget,
        onSelectBookmark: this.directoryActions.selectBookmark,
        onDownloadChapter: this.directoryActions.downloadChapter,
        onDownloadBook: this.directoryActions.downloadBook,
        onClearBookOffline: this.directoryActions.clearBookOffline,
        onDeleteBookmarks: this.directoryActions.deleteBookmarks,
        onDirectoryProjectionChanged: (entries: LocalReadingTocEntry[], readerIdentity: string): void => {
          const owner = this.ports?.runtime();
          if (owner !== undefined && this.reading.sessionActive && readerIdentity === this.reading.readerPresentationIdentity()) {
            this.reading.applyDirectoryProjection(entries, owner);
          }
        },
        onLoadControlBookmarks: (sourceId: string, bookId: string, current: () => boolean): Promise<void> =>
          this.ports?.directory.loadControlBookmarks(sourceId, bookId, current) ?? Promise.reject(new Error('Bookmark projection loader unavailable')),
        onCreateChapterStartBookmark: this.directoryActions.createChapterStart,
        onCreateCurrentPageBookmark: (request: ReaderCurrentPageBookmarkRequest): void => this.ports?.directory.createCurrentPageBookmark(request),
        onTogglePageBookmark: (request: ReaderPageBookmarkToggleRequest): void => this.ports?.directory.togglePageBookmark(request),
        directoryOpening: this.reading.directoryPresentationGeneration,
        isDirectoryOpeningCurrent: this.ports.isDirectoryOpeningCurrent, onDirectoryBackBridge: this.ports.directoryBack,
        onCloseDirectory: this.ports.closeDirectory, onOpenDirectory: this.ports.openDirectory,
        onDirectorySystemBack: this.onBack,
        onSwitchSource: this.ports.openSourceSwitch,
        onCloseSourceSwitch: this.ports.sourceSwitch.close, onRetrySourceSwitch: this.ports.sourceSwitch.retry,
        onRefreshSourceSwitch: this.ports.sourceSwitch.refresh, onStopSourceSwitch: this.ports.sourceSwitch.stop,
        onPickSource: this.ports.sourceSwitch.select, onRollbackSourceSwitch: this.ports.sourceSwitch.rollback,
      }).clip(true)
        .hitTestBehavior(this.inputAllowed ? HitTestMode.Default : HitTestMode.None)
        .accessibilityLevel(this.inputAllowed ? 'auto' : 'no-hide-descendants');
    }
  }
}
