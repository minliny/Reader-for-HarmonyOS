import type { ChapterPayDecision } from '../../common/reading/ChapterPayActionPolicy';
import { AppRouteFrameCallback } from './AppRouteLibraryPortBuilders';
import { hilog } from '@kit.PerformanceAnalysisKit';
import type { ReaderRuntimeOwner } from '../ReaderRuntimeOwner';
import type { ShelfBook } from '../ReaderCoreGatewayTypes';
import type { AppExtensionOpeningPorts, AppExtensionOpeningScope } from '../AppRouteCoordinator';
import type { DirectoryReturnTarget, ReaderNavigationSnapshot, ReaderReturnContext, ReaderRoute, ReaderRouteMotionKind } from '../navigation/ReaderNavigation';
import type { SystemFileOpenReaderIdentity } from '../navigation/ReaderSystemFileOpenNavigationHost';
import type { ReaderDirectoryTargetProof } from '../../common/reading/ReaderDirectoryTargetProof';
import type { ReaderBookmarkAnchorRequest } from '../../features/reading/presentation/ReaderBookmarkProjection';
import type { RemoteChapterCacheRefreshError } from '../../common/reading/RemoteReadingErrors';
import type { RemoteReadingBookSeed, RemoteReadingSession } from '../../common/reading/ReadingFlowTypes';
import type { ReadingBookDetail } from '../../common/reading/ReadingBookDetail';
import type { ReadingCommitPorts, ReadingCommitScene } from '../../features/reading/presentation/ReadingCommitPresentation';
import type { CachedChapterRecoveryPorts, ReaderExitRequest, ReadingDirectoryNavigationPorts, ReadingEntryPorts, ReadingEntryPresentation } from '../../features/reading/presentation/ReadingEntryPresentation';
import type {
  MangaPositionCandidate,
  MangaPositionHydrator,
  MangaPositionScene,
  MangaSourceLogin,
  MangaSourceLoginScene,
  MangaSourceSwitchPresentation,
  MangaSourceSwitchPorts,
  MangaSourceSwitchScene,
} from '../../features/manga/presentation/MangaSourceSwitchPresentation';
import type { ReaderLibraryAcquisitionBinding } from './ReaderLibraryAcquisitionBinding';
import type {
  BookshelfMutationPresentation,
  BookshelfReadPresentation,
  BookRemovalDialogPresentation,
} from '../../features/bookshelf/presentation/BookshelfPresentations';
import type { SharedDownloadPresentation } from '../../features/downloads/presentation/SharedDownloadPresentation';
import type { SharedDownloadOpeningIntent } from '../../features/downloads/presentation/SharedDownloadUiContract';
import type { LibrarySearchPresentation } from '../../features/search/presentation/LibrarySearchPresentation';
import type { SourceSwitchHost, SourceSwitchPendingTransaction } from '../../features/source/application/SourceSwitchHost';
import type { SourceSwitchProbeQuery } from '../../features/source/application/SourceSwitchGateway';
import { sourceSwitchProbeQuery, type SourceSwitchPresentation, type SourceSwitchScene } from '../../features/source/presentation/SourceSwitchPresentation';
import { sourceSwitchTriggerFocusId } from '../../common/SourceSwitchSurfaceLifecycle';
import { ReaderDocumentPickerActivity } from '../../platform/ReaderDocumentPickerActivity';
import { ReaderTransientFeedback, READER_FEEDBACK_EXTENDED_MS } from '../../ui/feedback/ReaderTransientFeedback';
import { ReaderNativeAlertWindow } from '../../ui/platform/ReaderNativeAlertWindow';
import type { JsonImportPresentation } from './JsonImportPresentation';
import type { ReaderDirectoryJourney, ReaderDirectoryJourneyPorts, ReaderDirectoryJourneyScope } from './ReaderDirectoryJourney';
import type { ReaderDownloadJourney } from './ReaderDownloadJourney';
import type { ReaderExitActions, ReaderExitActionPorts } from './ReaderExitActions';
import type { ReaderLibraryJourney } from './ReaderLibraryJourney';
import type { ReaderReadingEntryActions } from './ReaderReadingEntryActions';
import type { ReaderSettingsJourney } from './ReaderSettingsJourney';
import type { ReaderSourceSwitchActions } from './ReaderSourceSwitchActions';
import type { ReaderSourceSwitchJourney, ReaderSourceSwitchJourneyPorts, ReaderSourceSwitchScope } from './ReaderSourceSwitchJourney';
import type { RetainedReaderScenePorts } from './RetainedReaderScene';

const DOMAIN = 0x5244;

export interface ReadingCommitPortHost {
  readonly navigationGeneration: () => number;
  readonly mounting: () => number;
  readonly mountedOwner: () => ReaderRuntimeOwner | undefined;
  readonly isCurrentRuntime: (owner: ReaderRuntimeOwner | undefined) => boolean;
  readonly retired: () => boolean;
  readonly readingEntry: ReadingEntryPresentation;
  readonly readingEntryActions: ReaderReadingEntryActions;
  readonly directoryJourney: () => ReaderDirectoryJourney;
  readonly sourceSwitchPresentation: SourceSwitchPresentation;
  readonly refreshBookshelf: () => void;
  readonly consumeSystemFileOpen: () => void;
  readonly sourceDisplayName: (sourceId: string, persistedName?: string) => string;
  readonly sourceSwitchScene: () => SourceSwitchScene;
}

export interface SourceSwitchJourneyPortHost {
  readonly mounting: () => number;
  readonly mountedOwner: () => ReaderRuntimeOwner | undefined;
  readonly currentReadingRuntime: () => ReaderRuntimeOwner | undefined;
  readonly retired: () => boolean;
  readonly readingEntry: ReadingEntryPresentation;
  readonly readingEntryActions: ReaderReadingEntryActions;
  readonly readingEntryPorts: (owner: ReaderRuntimeOwner) => ReadingEntryPorts;
  readonly shelfRead: BookshelfReadPresentation;
  readonly shelfMutations: BookshelfMutationPresentation;
  readonly librarySearch: LibrarySearchPresentation;
  readonly downloadPresentation: SharedDownloadPresentation;
  readonly downloadNavigation: () => ReaderDownloadJourney;
  readonly readingExitActions: () => ReaderExitActions;
  readonly sourceSwitchPresentation: SourceSwitchPresentation;
  readonly mangaSourceSwitch: () => MangaSourceSwitchPresentation;
  readonly advanceNavigation: () => number;
  readonly navigateTo: (route: ReaderRoute, motion?: ReaderRouteMotionKind) => void;
  readonly bindReadingEntryReader: () => void;
  readonly refreshBookshelf: () => void;
  readonly consumeSystemFileOpen: () => void;
  readonly sourceDisplayName: (sourceId: string, persistedName?: string) => string;
  readonly detailFeedback: (sourceName: string, current: () => boolean) => void;
}

export interface MangaSourceSwitchPortHost {
  readonly ui: () => UIContext;
  readonly isCurrentRuntime: (owner: ReaderRuntimeOwner | undefined) => boolean;
  readonly foreground: () => boolean;
  readonly journeyRecoveryInputAllowed: () => boolean;
  readonly transientFeedback: ReaderTransientFeedback;
  readonly readingEntry: ReadingEntryPresentation;
  readonly sourceSwitchJourney: ReaderSourceSwitchJourney;
  readonly sourceSwitchPresentation: SourceSwitchPresentation;
  readonly refreshBookshelf: () => void;
  readonly consumeSystemFileOpen: () => void;
  readonly showIndexRecoveryNotice: (message: string, actionLabel?: string, action?: () => void, admitted?: () => boolean) => void;
  readonly getSourceSwitchHost: () => SourceSwitchHost | undefined;
  readonly performSourceSwitchSeam: (book: ShelfBook, session?: RemoteReadingSession, chapterIndex?: number) => void;
}

export interface DirectoryJourneyPortHost {
  readonly ui: () => UIContext;
  readonly mounting: () => number;
  readonly mountedOwner: () => ReaderRuntimeOwner | undefined;
  readonly currentReadingRuntime: () => ReaderRuntimeOwner | undefined;
  readonly isCurrentRuntime: (owner: ReaderRuntimeOwner | undefined) => boolean;
  readonly retired: () => boolean;
  readonly foreground: () => boolean;
  readonly webCapturesInput: () => boolean;
  readonly transientFeedback: ReaderTransientFeedback;
  readonly readingEntry: ReadingEntryPresentation;
  readonly shelfRead: BookshelfReadPresentation;
  readonly shelfMutations: BookshelfMutationPresentation;
  readonly downloadNavigation: () => ReaderDownloadJourney;
  readonly sourceSwitchPresentation: SourceSwitchPresentation;
  readonly mangaSourceSwitch: MangaSourceSwitchPresentation;
  readonly advanceNavigation: () => number;
  readonly publishNavigation: (snapshot: ReaderNavigationSnapshot) => void;
  readonly bindReadingEntryReader: () => void;
  readonly confirmDirectoryCacheClear: (title: string, message: string, accept: () => void, current: () => boolean) => void;
  readonly showOfflineDownloadFeedback: (message: string) => void;
  readonly openReading: (chapterIndex: number, proof?: ReaderDirectoryTargetProof, bookmark?: ReaderBookmarkAnchorRequest) => void;
  readonly requestReadingExit: () => void;
  readonly requestReaderBookInfo: (afterOpen?: () => void) => void;
}

export interface ReadingExitActionPortHost {
  readonly ui: () => UIContext;
  readonly route: () => ReaderRoute;
  readonly mounting: () => number;
  readonly currentReadingRuntime: () => ReaderRuntimeOwner | undefined;
  readonly foreground: () => boolean;
  readonly webCapturesInput: () => boolean;
  readonly transientFeedback: ReaderTransientFeedback;
  readonly readingEntry: ReadingEntryPresentation;
  readonly readingEntryActions: ReaderReadingEntryActions;
  readonly shelfRead: BookshelfReadPresentation;
  readonly shelfMutations: BookshelfMutationPresentation;
  readonly libraryJourney: ReaderLibraryJourney;
  readonly settingsNavigation: ReaderSettingsJourney;
  readonly downloadNavigation: ReaderDownloadJourney;
  readonly sourceSwitchPresentation: SourceSwitchPresentation;
  readonly advanceNavigation: () => number;
  readonly publishNavigation: (snapshot: ReaderNavigationSnapshot) => void;
  readonly bindReadingEntryReader: () => void;
  readonly refreshBookshelf: () => void;
  readonly showOfflineDownloadFeedback: (message: string) => void;
  readonly hydrateMangaPositions: (books: MangaPositionCandidate[]) => void;
  readonly retireSourceSwitchPresentation: () => void;
  readonly dismissJsonImport: () => void;
  readonly openShelfBook: (selection: ShelfBook) => void;
  readonly resolveReaderSourceSwitchTransaction: (sourceId: string, bookId: string) => Promise<string | undefined>;
}

export interface RetainedReaderPortHost {
  readonly route: () => ReaderRoute;
  readonly navigationGeneration: () => number;
  readonly mounting: () => number;
  readonly currentReadingRuntime: () => ReaderRuntimeOwner | undefined;
  readonly foreground: () => boolean;
  readonly readerContentInputCurrent: (readerIdentity: string) => boolean;
  readonly currentReaderPresentationIdentity: () => string;
  readonly isDirectoryOpeningCurrent: (opening: number, target: DirectoryReturnTarget) => boolean;
  readonly transientFeedback: ReaderTransientFeedback;
  readonly readingEntry: ReadingEntryPresentation;
  readonly readingEntryActions: ReaderReadingEntryActions;
  readonly confirmChapterPay: ChapterPayDecision;
  readonly downloadNavigation: ReaderDownloadJourney;
  readonly directoryJourney: ReaderDirectoryJourney;
  readonly sourceSwitchPresentation: SourceSwitchPresentation;
  readonly mangaSourceSwitch: MangaSourceSwitchPresentation;
  readonly sourceSwitchActions: ReaderSourceSwitchActions;
  readonly mangaSourceLogin: MangaSourceLogin;
  readonly requestReaderBookInfo: (afterOpen?: () => void) => void;
  readonly openRulesManagement?: () => void;
  readonly resolveReaderSourceSwitchTransaction: (sourceId: string, bookId: string) => Promise<string | undefined>;
  readonly requestShelfMutation: () => void;
  readonly openCurrentReaderGroup: (focusId?: string) => Promise<void>;
  readonly attachReadingExitRequest: (request: ReaderExitRequest, identity: string, current: () => boolean, mangaGeneration?: number) => (() => void) | undefined;
  readonly onReaderExited: (identity: string) => void;
  readonly cancelReaderExitDestination: (identity: string) => void;
  readonly registerDirectoryBackBridge: (target: DirectoryReturnTarget, opening: number, handler: (() => boolean) | undefined, identity: string) => void;
  readonly openReaderControlDirectory: () => void;
  readonly closeDirectory: () => void;
  readonly openSourceSwitch: (focusId?: string) => void;
  readonly directoryNavigationPorts: () => ReadingDirectoryNavigationPorts;
}

export interface ExtensionOpeningPortHost {
  readonly route: () => ReaderRoute;
  readonly navigationGeneration: () => number;
  readonly mounting: () => number;
  readonly mountedOwner: () => ReaderRuntimeOwner | undefined;
  readonly isCurrentRuntime: (owner: ReaderRuntimeOwner | undefined) => boolean;
  readonly retired: () => boolean;
  readonly readingEntry: ReadingEntryPresentation;
  readonly advanceNavigation: () => number;
  readonly navigateTo: (route: ReaderRoute, motion?: ReaderRouteMotionKind) => void;
}

export interface SourceSwitchFocusHost {
  readonly ui: () => UIContext;
  readonly route: () => ReaderRoute;
  readonly navigationGeneration: () => number;
  readonly mounting: () => number;
  readonly currentReadingRuntime: () => ReaderRuntimeOwner | undefined;
  readonly isCurrentRuntime: (owner: ReaderRuntimeOwner | undefined) => boolean;
  readonly retired: () => boolean;
  readonly foreground: () => boolean;
  readonly webCapturesInput: () => boolean;
  readonly readingEntry: ReadingEntryPresentation;
  readonly sourceSwitchPresentation: SourceSwitchPresentation;
  readonly mangaSourceSwitch: MangaSourceSwitchPresentation;
  readonly bookRemovalConfirmation: BookRemovalDialogPresentation;
  readonly jsonImportPresentation: JsonImportPresentation;
}

export interface CachedChapterRefreshHost {
  readonly ui: () => UIContext;
  readonly currentReadingRuntime: () => ReaderRuntimeOwner | undefined;
  readonly journeyRecoveryInputAllowed: () => boolean;
  readonly transientFeedback: ReaderTransientFeedback;
  readonly readingEntry: ReadingEntryPresentation;
  readonly showIndexRecoveryNotice: (message: string, actionLabel?: string, action?: () => void, admitted?: () => boolean) => void;
}

export interface MangaPositionHydrationHost {
  readonly route: () => ReaderRoute;
  readonly navigationGeneration: () => number;
  readonly mounting: () => number;
  readonly readingEntry: ReadingEntryPresentation;
  readonly shelfRead: BookshelfReadPresentation;
  readonly libraryAcquisition: ReaderLibraryAcquisitionBinding;
  readonly sourceSwitchPresentation: SourceSwitchPresentation;
  readonly mangaSourceSwitch: MangaSourceSwitchPresentation;
}

export function buildReadingCommitPorts(host: ReadingCommitPortHost): ReadingCommitPorts {
  return {
    entry: (): ReadingEntryPresentation => host.readingEntry,
    scene: (): ReadingCommitScene => ({
      owner: host.mountedOwner(),
      retired: host.retired(),
      navigation: host.navigationGeneration(),
      mounting: host.mounting(),
      active: host.readingEntry.sessionActive,
      readyGeneration: host.readingEntry.readyGeneration,
    }),
    ownsRuntime: (owner: ReaderRuntimeOwner): boolean => host.isCurrentRuntime(owner),
    readerSwitchPresentationOwns: (sourceId: string, bookId: string, transactionId: string): boolean =>
      host.sourceSwitchPresentation.readerSwitchPresentationOwns({ sourceId, bookId }, transactionId),
    finalize: (sourceId: string, bookId: string, transactionId: string): SourceSwitchPendingTransaction | undefined =>
      host.sourceSwitchPresentation.finalizeTarget(host.sourceSwitchScene(), { sourceId, bookId }, transactionId),
    cleanup: (sourceId: string, bookId: string): void => host.directoryJourney().operations.cleanupRetiredSource(sourceId, bookId),
    sourceName: (sourceId: string, name: string): string => host.sourceDisplayName(sourceId, name),
    applyRefreshedSession: (session: RemoteReadingSession): void => host.readingEntryActions.acceptReaderSession(session),
    refreshShelf: (): void => host.refreshBookshelf(),
    notifyFileNavigation: (): void => host.consumeSystemFileOpen(),
    diagnostic: (stage: 'window' | 'catalog', message: string): void => {
      hilog.warn(DOMAIN, 'Reader', stage === 'catalog' ? 'Near-end catalog refresh failed: %{private}s' :
        'Rolling chapter cache incomplete: %{private}s', message);
    },
  };
}

export function buildSourceSwitchJourneyPorts(host: SourceSwitchJourneyPortHost): ReaderSourceSwitchJourneyPorts {
  return {
    scope: (): ReaderSourceSwitchScope => ({
      owner: host.mountedOwner(),
      retired: host.retired(),
      mount: host.mounting(),
    }),
    runtime: (): ReaderRuntimeOwner | undefined => host.currentReadingRuntime(),
    entry: (): ReadingEntryPresentation => host.readingEntry,
    entryActions: (): ReaderReadingEntryActions => host.readingEntryActions,
    entryPorts: (owner: ReaderRuntimeOwner): ReadingEntryPorts => host.readingEntryPorts(owner),
    source: (): SourceSwitchPresentation => host.sourceSwitchPresentation,
    manga: (): MangaSourceSwitchPresentation => host.mangaSourceSwitch(),
    search: (): LibrarySearchPresentation => host.librarySearch,
    shelfBooks: (): ShelfBook[] => host.shelfRead.snapshot.books,
    removalPending: (): boolean => host.shelfMutations.snapshot.removalKey.length > 0,
    captureReturn: (): ReaderReturnContext | undefined => host.downloadNavigation().captureReaderReturn(),
    restoreReturn: (context: ReaderReturnContext | undefined): boolean => host.downloadNavigation().restoreReaderReturn(context),
    advance: (): void => { host.advanceNavigation(); },
    showReading: (): void => host.navigateTo('reading'),
    leaveReader: (): void => host.readingExitActions().completeReturn(),
    bindReader: (): void => host.bindReadingEntryReader(),
    sourceName: (sourceId: string, name?: string): string => host.sourceDisplayName(sourceId, name),
    invalidateDownloads: (): void => host.downloadPresentation.invalidateMembership(),
    refreshShelf: (): void => host.refreshBookshelf(),
    navigationSettled: (): void => host.consumeSystemFileOpen(),
    detailFeedback: host.detailFeedback,
  };
}

export function buildMangaSourceSwitchPorts(host: MangaSourceSwitchPortHost): MangaSourceSwitchPorts {
  return {
    scene: (): MangaSourceSwitchScene => host.sourceSwitchJourney.mangaScene(),
    entry: (): ReadingEntryPresentation => host.readingEntry,
    source: (): SourceSwitchPresentation => host.sourceSwitchPresentation,
    sourceHost: (): SourceSwitchHost | undefined => host.getSourceSwitchHost(),
    query: (): SourceSwitchProbeQuery => sourceSwitchProbeQuery(host.readingEntry),
    ownsRuntime: (owner: ReaderRuntimeOwner): boolean => host.isCurrentRuntime(owner),
    preview: (seed: RemoteReadingBookSeed, sourceName: string, session: RemoteReadingSession, shelfSnapshot: ShelfBook | undefined): void =>
      host.sourceSwitchJourney.preview(seed, sourceName, session, shelfSnapshot),
    committed: (book: ShelfBook, session: RemoteReadingSession, chapterIndex: number): void =>
      host.performSourceSwitchSeam(book, session, chapterIndex),
    chapterStartFeedback: (current: () => boolean): void => {
      try {
        host.transientFeedback.show(() => host.ui(), { message: '已从本章开头继续' },
          (): boolean => host.foreground() && current());
      } catch (_) { /* Chapter-start toast is advisory; the source switch already committed. */ }
    },
    refreshShelf: (): void => host.refreshBookshelf(),
    showReaderFailure: (): void => host.sourceSwitchJourney.presentReaderFailure(),
    savedRecovery: (message: string, current: () => boolean): void => {
      try {
        host.transientFeedback.show(() => host.ui(), { message, duration: READER_FEEDBACK_EXTENDED_MS },
          (): boolean => host.journeyRecoveryInputAllowed() && current());
      } catch (_) { /* Saved-recovery toast is advisory; UI context may be gone after route change. */ }
    },
    recovery: (message: string, label: string, retry: (() => void) | undefined, current: () => boolean): void =>
      host.showIndexRecoveryNotice(message, label, retry, current),
    consumeFileOpen: (): void => host.consumeSystemFileOpen(),
  };
}

export function buildDirectoryJourneyPorts(host: DirectoryJourneyPortHost): ReaderDirectoryJourneyPorts {
  return {
    scope: (): ReaderDirectoryJourneyScope => ({
      owner: host.mountedOwner(),
      mount: host.mounting(),
      retired: host.retired(),
      foreground: host.foreground() !== false,
      covered: host.webCapturesInput() || host.sourceSwitchPresentation.isSurfacePresented() || host.mangaSourceSwitch.selectionVisible,
    }),
    ownsRuntime: (owner: ReaderRuntimeOwner | undefined): boolean => host.isCurrentRuntime(owner),
    runtime: (): ReaderRuntimeOwner | undefined => host.currentReadingRuntime(),
    entry: (): ReadingEntryPresentation => host.readingEntry,
    shelfBooks: (): ShelfBook[] => host.shelfRead.snapshot.books,
    removalPending: (): boolean => host.shelfMutations.snapshot.removalKey.length > 0,
    publish: (snapshot: ReaderNavigationSnapshot): void => host.publishNavigation(snapshot),
    advance: (): void => { host.advanceNavigation(); },
    openReading: (chapter: number, proof?: ReaderDirectoryTargetProof, bookmark?: ReaderBookmarkAnchorRequest): void =>
      host.openReading(chapter, proof, bookmark),
    bindReader: (): void => host.bindReadingEntryReader(),
    requestExit: (): void => host.requestReadingExit(),
    showDownloads: (key: string): void => {
      if (host.readingEntry.sessionActive) host.downloadNavigation().requestFromReader(key);
      else host.downloadNavigation().open({ kind: 'fresh', detailKey: key });
    },
    afterReaderExitInDetail: (action: () => void): void => host.requestReaderBookInfo(action),
    confirmOfflineClear: (title: string, message: string, accept: () => void, current: () => boolean): void =>
      host.confirmDirectoryCacheClear(title, message, accept, current),
    feedback: (message: string): void => host.showOfflineDownloadFeedback(message),
    bookmarkFeedback: (book: ReadingBookDetail, message: string): void => {
      try {
        host.transientFeedback.show(() => host.ui(), { message },
          (): boolean => host.foreground() && !host.retired() &&
            host.isCurrentRuntime(host.mountedOwner()) && host.readingEntry.book === book);
      } catch (_) { /* Bookmark toast is advisory; the bookmark mutation already settled. */ }
    },
  };
}

export function buildReadingExitActionPorts(host: ReadingExitActionPortHost): ReaderExitActionPorts {
  return {
    entry: (): ReadingEntryPresentation => host.readingEntry,
    runtime: (): ReaderRuntimeOwner | undefined => host.currentReadingRuntime(),
    mounting: (): number => host.mounting(),
    foreground: (): boolean => host.foreground() && !host.webCapturesInput() && ReaderNativeAlertWindow.hasWindow(),
    captureReturn: (): ReaderReturnContext | undefined => host.downloadNavigation.captureReaderReturn(),
    switchBlocked: (book: ReadingBookDetail): boolean => host.sourceSwitchPresentation.host()?.blocksExit(book) === true,
    fileOpenBlocked: (): boolean => !ReaderNativeAlertWindow.hasWindow() || ReaderNativeAlertWindow.isPresented() ||
      ReaderDocumentPickerActivity.isPending() ||
      host.shelfMutations.snapshot.removalKey.length > 0 ||
      (host.route() === 'bookshelf' && host.shelfMutations.snapshot.importPresentation !== undefined),
    advance: (): void => { host.advanceNavigation(); },
    publish: (snapshot: ReaderNavigationSnapshot): void => host.publishNavigation(snapshot),
    bindReader: (): void => host.bindReadingEntryReader(),
    hydrateMangaPosition: (book: ReadingBookDetail): void => host.hydrateMangaPositions([book]),
    refreshDetail: (): void => { void host.readingEntryActions.refreshDetailAcquisition(); },
    refreshShelf: (): void => host.refreshBookshelf(),
    reattachShelf: (): void => host.shelfRead.attach(),
    prepareBookshelfReturn: (): Promise<boolean> => host.shelfRead.refreshAndWait(120),
    returnToBookshelf: (): void => host.libraryJourney.returnToBookshelf(),
    returnFromDetail: (): void => host.libraryJourney.returnFromDetail(),
    showDownloads: (intent: SharedDownloadOpeningIntent, afterRoutePublish?: () => void): void =>
      host.downloadNavigation.open(intent, afterRoutePublish),
    showRules: (): void => host.settingsNavigation.presentRulesFromReader(),
    unavailableDownloads: (): void => host.showOfflineDownloadFeedback('阅读位置尚未就绪，请稍后打开下载管理'),
    prepareFileOpen: (): void => {
      host.retireSourceSwitchPresentation();
      host.dismissJsonImport();
    },
    openShelfBook: (book: ShelfBook): void => host.openShelfBook(book),
    resolveFileReaderTransaction: async (book: SystemFileOpenReaderIdentity): Promise<void> => {
      await host.resolveReaderSourceSwitchTransaction(book.sourceId, book.bookId);
    },
    fileNotice: (message: string, current: () => boolean): void => {
      host.transientFeedback.show(() => host.ui(), { message }, (): boolean => host.foreground() && current());
    },
  };
}

export function buildRetainedReaderPorts(host: RetainedReaderPortHost): RetainedReaderScenePorts {
  return {
    runtime: (): ReaderRuntimeOwner | undefined => host.currentReadingRuntime(),
    inputCurrent: (readerIdentity: string): boolean => host.readerContentInputCurrent(readerIdentity),
    directory: host.directoryJourney.operations,
    directoryNavigation: host.directoryNavigationPorts(),
    toggleShelf: (): void => host.requestShelfMutation(),
    openGroup: (focusId?: string): void => { void host.openCurrentReaderGroup(focusId); },
    loginMangaSource: (): Promise<void> => host.mangaSourceLogin.openCurrent((): MangaSourceLoginScene => ({
      owner: host.currentReadingRuntime(),
      sourceId: host.readingEntry.book?.sourceId,
      navigation: host.navigationGeneration(),
      mounting: host.mounting(),
      readerIdentity: host.currentReaderPresentationIdentity(),
      chapterRequest: host.readingEntry.mangaChapterRequestGeneration,
      foreground: host.foreground(),
      route: host.route(),
      sessionActive: host.readingEntry.sessionActive,
      contentKind: host.readingEntry.contentKind,
      sourceSwitchVisible: host.sourceSwitchPresentation.isSurfacePresented(),
      candidateVisible: host.mangaSourceSwitch.selectionVisible,
    })),
    attachExit: (request: ReaderExitRequest, identity: string, current: () => boolean,
      mangaGeneration?: number): (() => void) | undefined =>
      host.attachReadingExitRequest(request, identity, current, mangaGeneration),
    exit: (identity: string): void => host.onReaderExited(identity),
    cancelExit: (identity: string): void => host.cancelReaderExitDestination(identity),
    ready: (chapter: number, sourceId: string, bookId: string, generation: number): void =>
      host.readingEntryActions.readingReadyCallback(sourceId, bookId, generation)(chapter),
    sessionReady: (session: RemoteReadingSession, refreshDirectoryDisplay?: boolean): void =>
      host.readingEntryActions.acceptReaderSession(session, refreshDirectoryDisplay),
    confirmChapterPay: host.confirmChapterPay,
    resetFeedback: (): void => host.transientFeedback.reset(),
    openBookInfo: (): void => host.requestReaderBookInfo(),
    openRulesManagement: (): void => { host.openRulesManagement?.(); },
    openDownloads: (): void => host.downloadNavigation.requestFromReader(),
    isDirectoryOpeningCurrent: (opening: number): boolean => host.isDirectoryOpeningCurrent(opening, 'readerControl'),
    directoryBack: (handler: (() => boolean) | undefined, identity: string, opening: number): void =>
      host.registerDirectoryBackBridge('readerControl', opening, handler, identity),
    openDirectory: (): void => host.openReaderControlDirectory(),
    closeDirectory: (): void => host.closeDirectory(),
    openSourceSwitch: (focusId?: string): void => host.openSourceSwitch(focusId),
    sourceSwitch: host.sourceSwitchActions,
    resolveSourceSwitchTransaction: (sourceId: string, bookId: string): Promise<string | undefined> =>
      host.resolveReaderSourceSwitchTransaction(sourceId, bookId),
  };
}

export function buildExtensionOpeningPorts(
  host: ExtensionOpeningPortHost,
  open: (owner: ReaderRuntimeOwner, identity: string, current: () => boolean) => void,
): AppExtensionOpeningPorts {
  return {
    advance: (): void => { host.advanceNavigation(); },
    endReading: (): void => { host.readingEntry.endReading(host.mountedOwner()); },
    show: (route: ReaderRoute, motion?: ReaderRouteMotionKind): void => host.navigateTo(route, motion),
    scope: (): AppExtensionOpeningScope => ({
      owner: host.mountedOwner(),
      mounting: host.mounting(),
      generation: host.navigationGeneration(),
      route: host.route(),
      retired: host.retired(),
    }),
    isCurrentOwner: (owner: ReaderRuntimeOwner): boolean => host.isCurrentRuntime(owner),
    open,
  };
}

export function bindAppSourceSwitchFocus(host: SourceSwitchFocusHost, focusId: string): void {
  const source = host.sourceSwitchPresentation;
  const owner = host.currentReadingRuntime();
  const book = host.readingEntry.book;
  if (!source.visible || owner === undefined || book === undefined) return;
  const scope = source.scopeId;
  const route = host.route();
  const navigation = host.navigationGeneration();
  const sourceId = book.sourceId;
  const bookId = book.bookId;
  const mounting = host.mounting();
  const fallback = sourceSwitchTriggerFocusId(sourceId, bookId, route === 'detail' ? 'detail-back' : 'reader-body');
  source.bindSurfaceFocus(scope, {
    current: (): boolean => !host.retired() && host.foreground() && !host.webCapturesInput() &&
      host.isCurrentRuntime(owner) && host.route() === route && host.navigationGeneration() === navigation &&
      host.mounting() === mounting && host.readingEntry.book?.sourceId === sourceId &&
      host.readingEntry.book?.bookId === bookId && !host.mangaSourceSwitch.selectionVisible &&
      !host.bookRemovalConfirmation.isOpen() && host.jsonImportPresentation.opening === undefined,
    postFrame: (action: () => void): void => host.ui().postFrameCallback(new AppRouteFrameCallback(action)),
    request: (target: string): void => host.ui().getFocusController().requestFocus(target),
    restore: (): void => {
      const focus = host.ui().getFocusController();
      if (focusId.length > 0) {
        try {
          const rect = host.ui().getComponentUtils().getRectangleById(focusId);
          if (rect.size.width > 0 && rect.size.height > 0) { focus.requestFocus(focusId); return; }
        } catch (_) { /* Original focus target may be unmounted; fall through to the fallback target. */ }
      }
      try { focus.requestFocus(fallback); } catch (_) { /* Fallback focus target may be absent after teardown; focus restore is best-effort. */ }
    },
  });
}

export function chooseAppCachedChapterRefresh(
  host: CachedChapterRefreshHost,
  error: RemoteChapterCacheRefreshError,
  current: () => boolean,
): Promise<boolean> {
  const ports: CachedChapterRecoveryPorts = {
    runtime: (): ReaderRuntimeOwner | undefined => host.currentReadingRuntime(),
    notice: (message: string, label: string, action: () => void, admitted: () => boolean): void =>
      host.showIndexRecoveryNotice(message, label, action, admitted),
    feedback: (message: string, admitted: () => boolean): void => {
      try {
        host.transientFeedback.show(() => host.ui(), { message, duration: READER_FEEDBACK_EXTENDED_MS },
          (): boolean => host.journeyRecoveryInputAllowed() && admitted());
      } catch (_) { /* Cached-chapter recovery toast is advisory; refresh choice proceeds regardless. */ }
    },
  };
  return host.readingEntry.chooseCachedChapterRefresh(error, current, ports);
}

export function hydrateAppMangaPositions(
  host: MangaPositionHydrationHost,
  mangaPositions: MangaPositionHydrator,
  books: MangaPositionCandidate[],
): void {
  mangaPositions.hydrateVisible(books, (): MangaPositionScene => {
    const shelf = host.shelfRead.snapshot;
    return {
      owner: host.libraryAcquisition.currentOwner(),
      mounting: host.mounting(),
      navigation: host.navigationGeneration(),
      route: host.route(),
      shelfGeneration: shelf.generation,
      shelfBooks: shelf.books,
      continueReading: shelf.continueReading,
      detail: host.readingEntry.book,
      covered: host.readingEntry.sessionActive ||
        host.sourceSwitchPresentation.isSurfacePresented() ||
        host.mangaSourceSwitch.selectionVisible,
    };
  }, (): void => host.readingEntry.refreshMangaPosition());
}
