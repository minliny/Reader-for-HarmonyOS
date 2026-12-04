import type { ReaderDirectoryTargetProof } from '../../common/reading/ReaderDirectoryTargetProof';
import { ReaderTransientFeedback, READER_FEEDBACK_EXTENDED_MS } from '../../ui/feedback/ReaderTransientFeedback';
import {
  ReaderNativeAlertOwner,
  type ReaderNativeAlertLease,
  type ReaderNativeAlertOptions,
  type ReaderNativeAlertSpecId,
} from '../../ui/platform/ReaderNativeAlertOwner';
import { ReaderNativeAlertWindow } from '../../ui/platform/ReaderNativeAlertWindow';
import { ReaderDocumentPickerActivity } from '../../platform/ReaderDocumentPickerActivity';
import { MangaPositionHydrator, type MangaPositionCandidate } from '../../features/manga/presentation/MangaPositionHydrator';
import { MangaSourceLogin } from '../../features/manga/presentation/MangaSourceLogin';
import { MangaSourceSwitchPresentation } from '../../features/manga/presentation/MangaSourceSwitchPresentation';
import {
  type BookshelfGroupPresentation,
  type BookshelfDetailPresentation,
  BookshelfMutationPresentation,
  BookRemovalDialogPresentation,
  BookshelfManagementPresentation,
  BookshelfReadPresentation,
  type BookshelfProjectionScene,
} from '../../features/bookshelf/presentation/BookshelfPresentations';
import { LibrarySearchPresentation } from '../../features/search/presentation/LibrarySearchPresentation';
import { ReaderRuntimeOwner } from '../ReaderRuntimeOwner';
import { AppRouteCoordinator } from '../AppRouteCoordinator';
import { ReaderUIVerificationProbe, type ReaderUIVerificationChannel } from '../diagnostics/ReaderUIVerificationProbe';
import { ReaderEntryStartupTrace, ReaderStartupTrace, type ReaderShelfEntryPhase } from '../../common/ReaderStartupTrace';
import { ReaderExitActions } from './ReaderExitActions';
import { errorMessageOf } from '../../common/ErrorMessage';
import type { ShelfBook } from '../ReaderCoreGatewayTypes';
import type {
  BookshelfDataState,
  BookshelfCatalogBinding,
  BookshelfCatalogSnapshot,
  BookshelfFilter,
  BookshelfCatalogOwner,
  BookshelfReadableAdmissionSnapshot,
  BookshelfOperationSnapshot,
} from '../../features/bookshelf/application/BookshelfFlowGateway';
import type { BookshelfDetailScenePorts, BookshelfScenePorts } from '../../features/bookshelf/ui/BookshelfScene';
import { BookshelfHost } from '../../features/bookshelf/application/BookshelfHost';
import { DiscoverScenePresentation } from '../../features/discover/presentation/DiscoverScenePresentation';
import type { DiscoverBook } from '../../features/discover/application/DiscoverGateway';
import type { RetainedReaderScenePorts } from './RetainedReaderScene';
import { ReaderReadingEntryActions, type ReaderReadingEntryActionPorts } from './ReaderReadingEntryActions';
import { ReaderDirectoryJourney } from './ReaderDirectoryJourney';
import { ReaderSourceSwitchJourney } from './ReaderSourceSwitchJourney';
import { readerSourceSwitchActions, type ReaderSourceSwitchActions } from './ReaderSourceSwitchActions';
import type { ReadingBookDetail } from '../../common/reading/ReadingBookDetail';
import { chapterPayConfirmationMessage, chapterPayConfirmationTitle } from '../../features/reading/presentation/ChapterPayActionPolicy';
import {
  ReadingEntryPresentation,
  type ReadingEntryPorts,
  type ReaderExitRequest,
  type ReadingShelfPreparationScene,
  type ReadingDirectoryNavigationPorts,
  type ReadingShelfEntryIntent,
} from '../../features/reading/presentation/ReadingEntryPresentation';
import {
  RemoteChapterCacheRefreshError,
  type RemoteReadingSession,
} from '../../features/reading/application/RemoteReadingFlowGateway';
import { ReadingCommitPresentation } from '../../features/reading/presentation/ReadingCommitPresentation';
import { SettingsPresentation } from '../../features/settings/presentation/SettingsPresentation';
import type { SettingsDestination } from './SettingsScenes';
import { ReaderLibraryAcquisitionBinding } from './ReaderLibraryAcquisitionBinding';
import { ReaderLibraryJourney } from './ReaderLibraryJourney';
import { ReaderSettingsJourney } from './ReaderSettingsJourney';
import { ReaderSourceJourney } from './ReaderSourceJourney';
import { ReaderDownloadJourney } from './ReaderDownloadJourney';
import { SharedDownloadPresentation } from '../../features/downloads/presentation/SharedDownloadPresentation';
import { RulesManagementPresentation } from '../../features/settings/presentation/RulesManagementPresentation';
import { SourceJourneyPresentation } from '../../features/source/presentation/SourceJourneyPresentation';
import { SourceOrchestrator } from '../../features/source/application/SourceOrchestrator';
import type { SourceSwitchHost } from '../../features/source/application/SourceSwitchHost';
import {
  SourceSwitchPresentation,
  type SourceSwitchScene,
  type SourceSwitchWorkflowPorts,
} from '../../features/source/presentation/SourceSwitchPresentation';
import { SyncPresentation } from '../../features/sync/presentation/SyncPresentation';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { JsonImportPresentation } from './JsonImportPresentation';
import { ReaderNativeLaunchBridge, type NativeLaunchDispatchPort } from './ReaderNativeLaunchBridge';
import type { ReaderContinuationPayload } from '../ReaderContinuationState';
import {
  ReaderNavigation,
  retainedReaderRoute,
  type DetailReturnRoute,
  type DirectoryReturnTarget,
  type ReaderNavigationSnapshot,
  type ReaderReturnContext,
  type ReaderRoute,
  type SettingsSection,
  type ReaderBackTarget,
  type ReaderRouteMotionKind,
  type TemporaryBackScope,
} from '../navigation/ReaderNavigation';
import {
  confirmAppDirectoryCacheClear,
  openAppBookRemovalDialog,
  openAppCurrentDetailGroup,
  openAppCurrentReaderGroup,
  showAppBookshelfFeedback,
  showAppIndexAlert,
  showAppIndexRecoveryNotice,
  showAppOfflineDownloadFeedback,
  showAppReadingFailure,
  type AppRouteOverlayDialogHost,
} from './AppRouteOverlayDialogs';
import {
  ReaderNavigationBackfillFrame,
  buildBookshelfScenePorts,
  buildDetailScenePorts,
  buildDownloadNavigationPorts,
  buildLibraryJourneyPorts,
  buildSettingsNavigationPorts,
  buildShelfMutationScope,
  buildShelfReadPorts,
  buildSourceNavigationPorts,
  dispatchAppBackDestination,
  openAppSettingsDestination,
  type AppRouteLibraryPortHost,
} from './AppRouteLibraryPortBuilders';
import {
  bindAppSourceSwitchFocus,
  chooseAppCachedChapterRefresh,
  buildDirectoryJourneyPorts,
  buildExtensionOpeningPorts,
  buildMangaSourceSwitchPorts,
  buildReadingCommitPorts,
  buildReadingExitActionPorts,
  buildRetainedReaderPorts,
  buildSourceSwitchJourneyPorts,
  hydrateAppMangaPositions,
  type AppRouteReadingPortHost,
} from './AppRouteReadingPortBuilders';

const DOMAIN = 0x5244;

let appIndexInstance: number = 0;

export interface AppRouteJourneyPorts {
  readonly route: () => ReaderRoute;
  readonly generation: () => number;
  readonly mounting: () => number;
  readonly directoryTarget: () => DirectoryReturnTarget;
  readonly foreground: () => boolean;
  readonly webCapturesInput: () => boolean;
  readonly wideSettings: () => boolean;
  readonly detailPopping: () => boolean;
  readonly scheme: () => string;
  readonly ui: () => UIContext;
  readonly publish: (snapshot: ReaderNavigationSnapshot) => void;
}

/** Owns the current mount and its original route presentations. The page
 * supplies reactive route facts and renders each presentation in place.
 * Retiring an opening does not transfer accepted operations to another owner.
 */
interface AppBookshelfCatalog {
  owner: BookshelfCatalogOwner;
  binding: BookshelfCatalogBinding;
}

export class AppRouteJourneyBindings {
  private readonly transientFeedback: ReaderTransientFeedback;
  private readonly entryStartupTrace: ReaderEntryStartupTrace;
  readonly shelfMutations: BookshelfMutationPresentation;
  private shelfReceiptRetired: boolean;
  private readonly nativeAlertOwner: ReaderNativeAlertOwner;
  private nativeAlertWindowUnsubscribe: (() => void) | undefined;
  private documentPickerUnsubscribe: (() => void) | undefined;
  readonly shelfGroupPresentation: BookshelfGroupPresentation;
  readonly shelfRead: BookshelfReadPresentation;
  readonly downloadPresentation: SharedDownloadPresentation;
  private catalog?: AppBookshelfCatalog;
  readonly bookRemovalConfirmation: BookRemovalDialogPresentation;
  readonly shelfManagement: BookshelfManagementPresentation;
  private arkWebBack: (() => boolean) | undefined;
  private detailMoreBack: (() => boolean) | undefined;
  private detailMoreBackIdentity: string;
  readonly jsonImportPresentation: JsonImportPresentation;
  readonly readingEntryActions: ReaderReadingEntryActions;
  readonly rulesPresentation: RulesManagementPresentation;
  readonly discoverPresentation: DiscoverScenePresentation;
  readonly sourceSwitchPresentation: SourceSwitchPresentation;
  readonly readingCommits: ReadingCommitPresentation;
  private readonly sourceSwitchJourney: ReaderSourceSwitchJourney;
  readonly mangaSourceSwitch: MangaSourceSwitchPresentation;
  readonly sourceSwitchActions: ReaderSourceSwitchActions;
  readonly directoryJourney: ReaderDirectoryJourney;
  private readonly mangaPositions: MangaPositionHydrator;
  private readonly mangaSourceLogin: MangaSourceLogin;
  readonly detailShelf: BookshelfDetailPresentation;
  readonly readingEntry: ReadingEntryPresentation;
  readonly settingsPresentation: SettingsPresentation;
  readonly libraryAcquisition: ReaderLibraryAcquisitionBinding;
  readonly librarySearch: LibrarySearchPresentation;
  private readonly bookshelfHost: BookshelfHost;
  private mountedRuntimeOwner: ReaderRuntimeOwner | undefined;
  private lastAutoCheckUpdateEnabled: boolean | undefined = undefined;
  private lastForeground: boolean = true;
  private sourcePrewarmTimer: number | undefined = undefined;
  readonly libraryJourney: ReaderLibraryJourney;
  readonly settingsNavigation: ReaderSettingsJourney;
  readonly sourceJourney: SourceJourneyPresentation;
  readonly sourceNavigation: ReaderSourceJourney;
  readonly downloadNavigation: ReaderDownloadJourney;
  readonly instanceIdentity: number;
  readonly syncPresentation: SyncPresentation;
  private readonly readingExitActions: ReaderExitActions;
  private readonly navigationOwner: ReaderNavigation;
  private readonly routeCoordinator: AppRouteCoordinator;
  private readonly ports: AppRouteJourneyPorts;
  private readonly nativeLaunchBridge: ReaderNativeLaunchBridge = new ReaderNativeLaunchBridge();

  constructor(navigationOwner: ReaderNavigation, routeCoordinator: AppRouteCoordinator, ports: AppRouteJourneyPorts) {
    this.navigationOwner = navigationOwner;
    this.routeCoordinator = routeCoordinator;
    this.ports = ports;
    this.transientFeedback = new ReaderTransientFeedback();
    this.entryStartupTrace = new ReaderEntryStartupTrace(
      (phase: ReaderShelfEntryPhase, attempt: number, navigation: number, elapsedMs: number): void => {
        hilog.info(DOMAIN, 'Reader',
          'PERF shelf-entry phase=%{public}s attempt=%{public}d navigation=%{public}d elapsedMs=%{public}d',
          phase, attempt, navigation, elapsedMs);
      });
    const libHost = this.libraryPortHost();
    const readHost = this.readingPortHost();
    this.shelfMutations = new BookshelfMutationPresentation(buildShelfMutationScope(libHost));
    this.shelfReceiptRetired = false;
    this.nativeAlertOwner = new ReaderNativeAlertOwner();
    this.nativeAlertWindowUnsubscribe = undefined;
    this.documentPickerUnsubscribe = undefined;
    this.shelfRead = new BookshelfReadPresentation(buildShelfReadPorts(libHost));
    this.downloadPresentation = new SharedDownloadPresentation();
    this.bookRemovalConfirmation = new BookRemovalDialogPresentation();
    this.shelfManagement = new BookshelfManagementPresentation();
    this.shelfGroupPresentation = this.shelfManagement;
    this.arkWebBack = undefined;
    this.detailMoreBack = undefined;
    this.detailMoreBackIdentity = '';
    this.jsonImportPresentation = new JsonImportPresentation();
    this.readingEntryActions = new ReaderReadingEntryActions(this.navigationOwner, this.entryStartupTrace, this.readingEntryActionPorts());
    this.rulesPresentation = new RulesManagementPresentation();
    this.discoverPresentation = new DiscoverScenePresentation();
    this.sourceSwitchPresentation = new SourceSwitchPresentation();
    this.readingCommits = new ReadingCommitPresentation(buildReadingCommitPorts(readHost));
    this.sourceSwitchJourney = new ReaderSourceSwitchJourney(this.navigationOwner, buildSourceSwitchJourneyPorts(readHost));
    this.mangaSourceSwitch = new MangaSourceSwitchPresentation(buildMangaSourceSwitchPorts(readHost));
    this.sourceSwitchActions = readerSourceSwitchActions(
      (): SourceSwitchPresentation => this.sourceSwitchPresentation,
      (): MangaSourceSwitchPresentation => this.mangaSourceSwitch,
      (): boolean => this.readingEntry.book?.contentKind === 'manga',
      (): SourceSwitchWorkflowPorts => this.sourceSwitchPorts(),
    );
    this.directoryJourney = new ReaderDirectoryJourney(this.navigationOwner, buildDirectoryJourneyPorts(readHost));
    this.mangaPositions = new MangaPositionHydrator();
    this.mangaSourceLogin = new MangaSourceLogin();
    this.detailShelf = this.shelfMutations;
    this.readingEntry = new ReadingEntryPresentation();
    this.settingsPresentation = new SettingsPresentation();
    this.libraryAcquisition = new ReaderLibraryAcquisitionBinding();
    this.librarySearch = new LibrarySearchPresentation(
      (): boolean => this.libraryAcquisition.currentOwner() !== undefined && this.searchAppForeground &&
        (this.route === 'search' || this.navigationOwner.isSearchDetailJourney()),
      (): boolean => this.libraryAcquisition.currentOwner() !== undefined && this.navigationOwner.isSearchDetailJourney(),
    );
    this.bookshelfHost = new BookshelfHost(
      (snapshot: BookshelfOperationSnapshot, owner: ReaderRuntimeOwner): void => {
        const removalPending = this.shelfMutations.snapshot.removalKey.length > 0;
        const importOpen = this.shelfMutations.snapshot.importPresentation !== undefined;
        this.shelfMutations.accept(snapshot, owner);
        if ((removalPending && this.shelfMutations.snapshot.removalKey.length === 0) ||
          (importOpen && this.shelfMutations.snapshot.importPresentation === undefined)) {
          this.readingExitActions.navigationSettled();
        }
      },
      (snapshots: BookshelfReadableAdmissionSnapshot[], owner: ReaderRuntimeOwner): void => this.shelfMutations.acceptAdmissions(snapshots, owner),
    );
    this.libraryJourney = new ReaderLibraryJourney(this.navigationOwner, buildLibraryJourneyPorts(libHost));
    this.settingsNavigation = new ReaderSettingsJourney(this.navigationOwner, buildSettingsNavigationPorts(libHost));
    this.sourceJourney = new SourceJourneyPresentation();
    this.sourceNavigation = new ReaderSourceJourney(this.navigationOwner, buildSourceNavigationPorts(libHost));
    this.downloadNavigation = new ReaderDownloadJourney(this.navigationOwner, buildDownloadNavigationPorts(libHost));
    this.instanceIdentity = ++appIndexInstance;
    this.syncPresentation = new SyncPresentation();
    this.readingExitActions = new ReaderExitActions(this.navigationOwner, buildReadingExitActionPorts(readHost));
  }

  private overlayDialogHost(): AppRouteOverlayDialogHost {
    return {
      ui: (): UIContext => this.getUIContext(),
      route: (): ReaderRoute => this.route,
      navigationGeneration: (): number => this.navigationGeneration,
      mounting: (): number => this.detailShelfAdmissionMount,
      mountedOwner: (): ReaderRuntimeOwner | undefined => this.mountedRuntimeOwner,
      currentReadingRuntime: (): ReaderRuntimeOwner | undefined => this.currentReadingRuntime(),
      isCurrentRuntime: (owner: ReaderRuntimeOwner | undefined): boolean => this.isCurrentRuntime(owner),
      retired: (): boolean => this.shelfReceiptRetired,
      foreground: (): boolean => this.searchAppForeground,
      webCapturesInput: (): boolean => this.arkWebCapturesInput,
      scheme: (): string => this.appThemeScheme,
      detailContentIsForeground: (): boolean => this.detailContentIsForeground(),
      readerContentInputCurrent: (readerIdentity: string): boolean => this.readerContentInputCurrent(readerIdentity),
      currentReaderPresentationIdentity: (): string => this.currentReaderPresentationIdentity(),
      transientFeedback: this.transientFeedback,
      nativeAlertOwner: this.nativeAlertOwner,
      detailShelf: this.detailShelf,
      shelfRead: this.shelfRead,
      shelfGroupPresentation: this.shelfGroupPresentation,
      bookRemovalConfirmation: this.bookRemovalConfirmation,
      readingEntry: this.readingEntry,
      refreshBookshelf: (): void => this.refreshBookshelf(),
      groupBlocked: (): boolean => this.appModalBlocksBookshelfGroup(),
    };
  }

  private appModalBlocksBookshelfGroup(): boolean {
    return this.bookRemovalConfirmation.isOpen() ||
      this.jsonImportPresentation.opening !== undefined ||
      this.shelfMutations.snapshot.importPresentation !== undefined ||
      this.sourceSwitchPresentation.isSurfacePresented() ||
      this.mangaSourceSwitch.selectionVisible;
  }

  private libraryPortHost(): AppRouteLibraryPortHost {
    return {
      ui: (): UIContext => this.getUIContext(),
      route: (): ReaderRoute => this.route,
      navigationGeneration: (): number => this.navigationGeneration,
      mounting: (): number => this.detailShelfAdmissionMount,
      instanceIdentity: (): number => this.instanceIdentity,
      mountedOwner: (): ReaderRuntimeOwner | undefined => this.mountedRuntimeOwner,
      currentReadingRuntime: (): ReaderRuntimeOwner | undefined => this.currentReadingRuntime(),
      isCurrentRuntime: (owner: ReaderRuntimeOwner | undefined): boolean => this.isCurrentRuntime(owner),
      retired: (): boolean => this.shelfReceiptRetired,
      foreground: (): boolean => this.searchAppForeground,
      webCapturesInput: (): boolean => this.arkWebCapturesInput,
      wideSettings: (): boolean => this.ports.wideSettings(),
      scheme: (): string => this.appThemeScheme,
      detailContentIsForeground: (): boolean => this.detailContentIsForeground(),
      detailOwnsRoute: (): boolean => this.detailOwnsRoute(),
      isCurrentDetailPresentation: (identity: string, owner: ReaderRuntimeOwner | undefined): boolean =>
        this.isCurrentDetailPresentation(identity, owner),
      isCurrentBookshelfPresentation: (generation: number, owner: ReaderRuntimeOwner | undefined, mounting: number): boolean =>
        this.isCurrentBookshelfPresentation(generation, owner, mounting),
      isInteractiveBookshelfPresentation: (generation: number, owner: ReaderRuntimeOwner | undefined, mounting: number): boolean =>
        this.isInteractiveBookshelfPresentation(generation, owner, mounting),
      bookshelfContentAcceptsInput: (): boolean => this.bookshelfContentAcceptsInput(),
      rulesManagementInputAllowed: (): boolean => this.rulesManagementInputAllowed(),
      bookshelfProjectionScene: (): BookshelfProjectionScene | undefined => this.bookshelfProjectionScene(),
      navigationOwner: this.navigationOwner,
      transientFeedback: this.transientFeedback,
      bookshelfHost: (): BookshelfHost => this.bookshelfHost,
      shelfRead: (): BookshelfReadPresentation => this.shelfRead,
      shelfMutations: (): BookshelfMutationPresentation => this.shelfMutations,
      checkBookshelfCatalog: (books: ShelfBook[], automatic: boolean): void => this.checkBookshelfCatalog(books, automatic),
      reconcileBookshelfCatalog: (generation: number): void => this.reconcileBookshelfCatalog(generation),
      shelfManagement: (): BookshelfManagementPresentation => this.shelfManagement,
      detailShelf: (): BookshelfDetailPresentation => this.detailShelf,
      readingEntry: (): ReadingEntryPresentation => this.readingEntry,
      readingEntryActions: (): ReaderReadingEntryActions => this.readingEntryActions,
      readingCommits: (): ReadingCommitPresentation => this.readingCommits,
      readingExitActions: (): ReaderExitActions => this.readingExitActions,
      librarySearch: (): LibrarySearchPresentation => this.librarySearch,
      libraryAcquisition: (): ReaderLibraryAcquisitionBinding => this.libraryAcquisition,
      libraryJourney: (): ReaderLibraryJourney => this.libraryJourney,
      settingsPresentation: (): SettingsPresentation => this.settingsPresentation,
      rulesPresentation: (): RulesManagementPresentation => this.rulesPresentation,
      settingsNavigation: (): ReaderSettingsJourney => this.settingsNavigation,
      sourceJourney: (): SourceJourneyPresentation => this.sourceJourney,
      sourceNavigation: (): ReaderSourceJourney => this.sourceNavigation,
      downloadPresentation: (): SharedDownloadPresentation => this.downloadPresentation,
      downloadNavigation: (): ReaderDownloadJourney => this.downloadNavigation,
      jsonImportPresentation: (): JsonImportPresentation => this.jsonImportPresentation,
      sourceSwitchPresentation: (): SourceSwitchPresentation => this.sourceSwitchPresentation,
      mangaSourceSwitch: (): MangaSourceSwitchPresentation => this.mangaSourceSwitch,
      advanceNavigation: (): number => this.nextNavigationGeneration(),
      publishNavigation: (snapshot: ReaderNavigationSnapshot): void => this.publishNavigation(snapshot),
      navigateTo: (route: ReaderRoute, motion?: ReaderRouteMotionKind): void => this.navigateTo(route, motion),
      refreshBookshelf: (): void => this.refreshBookshelf(),
      invalidateBookshelfProjection: (): void => this.invalidateBookshelfProjection(),
      applyBookshelfState: (shelf: BookshelfDataState): void => this.applyBookshelfState(shelf),
      refreshSearchShelfMembership: (): void => this.refreshSearchShelfMembership(),
      preparePersistedShelfBooks: (): void => this.preparePersistedShelfBooks(),
      prepareVisibleReadingBooks: (books: ShelfBook[]): void => this.prepareVisibleReadingBooks(books),
      openBookRemovalDialog: (message: string, action: () => void): void => this.openBookRemovalDialog(message, action),
      showReadingFailure: (title: string, message: string): void => this.showReadingFailure(title, message),
      showOfflineDownloadFeedback: (message: string): void => this.showOfflineDownloadFeedback(message),
      showIndexAlert: (spec: ReaderNativeAlertSpecId, options: ReaderNativeAlertOptions, current: () => boolean): void => {
        this.showIndexAlert(spec, options, current);
      },
      sourceDisplayName: (sourceId: string): string => this.sourceDisplayName(sourceId),
      openDiscover: (returningFromDetail?: boolean, motion?: 'tab'): void => this.openDiscover(returningFromDetail, motion),
      openSync: (): void => this.openSync(),
      setSettingsSection: (section: SettingsSection): void => this.setSettingsSection(section),
      closeDirectory: (): void => this.closeDirectory(),
      requestReadingExit: (): void => this.requestReadingExit(),
      handleDetailBack: (): void => this.handleDetailBack(),
      openShelfBook: (selection: ShelfBook): void => this.openShelfBook(selection),
      openShelfBookInfo: (selection: ShelfBook): void => this.openShelfBookInfo(selection),
      openReading: (chapterIndex?: number): void => this.openReading(chapterIndex),
      openFullDirectory: (): void => this.openFullDirectory(),
      openDetailSourceSwitch: (focusId?: string): void => this.openDetailSourceSwitch(focusId),
      openCurrentDetailGroup: (identity: string, focusId?: string): Promise<void> => this.openCurrentDetailGroup(identity, focusId),
      registerDetailMoreBack: (handler: (() => boolean) | undefined, identity: string): void => {
        if (handler === undefined && this.detailMoreBackIdentity !== identity) return;
        this.detailMoreBackIdentity = handler === undefined ? '' : identity;
        this.detailMoreBack = handler;
      },
      registerTemporaryBackBridge: (scope: TemporaryBackScope, generation: number, owner: ReaderRuntimeOwner | undefined,
        handler: (() => boolean) | undefined, identity: string): void =>
        this.registerTemporaryBackBridge(scope, generation, owner, handler, identity),
      traceStartupStage: (stage: string, status?: string): void => this.traceStartupStage(stage, status),
      beginStartupStage: (stage: string): number => this.beginStartupStage(stage),
      endStartupStage: (stage: string, startedAt: number, status: string): void => this.endStartupStage(stage, startedAt, status),
      onBackPress: (): boolean => this.onBackPress(),
    };
  }

  private readingPortHost(): AppRouteReadingPortHost {
    return {
      ui: (): UIContext => this.getUIContext(),
      route: (): ReaderRoute => this.route,
      navigationGeneration: (): number => this.navigationGeneration,
      mounting: (): number => this.detailShelfAdmissionMount,
      mountedOwner: (): ReaderRuntimeOwner | undefined => this.mountedRuntimeOwner,
      currentReadingRuntime: (): ReaderRuntimeOwner | undefined => this.currentReadingRuntime(),
      isCurrentRuntime: (owner: ReaderRuntimeOwner | undefined): boolean => this.isCurrentRuntime(owner),
      retired: (): boolean => this.shelfReceiptRetired,
      foreground: (): boolean => this.searchAppForeground,
      webCapturesInput: (): boolean => this.arkWebCapturesInput,
      journeyRecoveryInputAllowed: (): boolean => this.journeyRecoveryInputAllowed(),
      readerContentInputCurrent: (readerIdentity: string): boolean => this.readerContentInputCurrent(readerIdentity),
      currentReaderPresentationIdentity: (): string => this.currentReaderPresentationIdentity(),
      isDirectoryOpeningCurrent: (opening: number, target: DirectoryReturnTarget): boolean =>
        this.isDirectoryOpeningCurrent(opening, target),
      transientFeedback: this.transientFeedback,
      readingEntry: (): ReadingEntryPresentation => this.readingEntry,
      readingEntryActions: (): ReaderReadingEntryActions => this.readingEntryActions,
      readingEntryPorts: (owner: ReaderRuntimeOwner): ReadingEntryPorts => this.readingEntryPorts(owner),
      shelfRead: (): BookshelfReadPresentation => this.shelfRead,
      shelfMutations: (): BookshelfMutationPresentation => this.shelfMutations,
      librarySearch: (): LibrarySearchPresentation => this.librarySearch,
      libraryAcquisition: (): ReaderLibraryAcquisitionBinding => this.libraryAcquisition,
      libraryJourney: (): ReaderLibraryJourney => this.libraryJourney,
      settingsNavigation: (): ReaderSettingsJourney => this.settingsNavigation,
      downloadPresentation: (): SharedDownloadPresentation => this.downloadPresentation,
      downloadNavigation: (): ReaderDownloadJourney => this.downloadNavigation,
      directoryJourney: (): ReaderDirectoryJourney => this.directoryJourney,
      readingExitActions: (): ReaderExitActions => this.readingExitActions,
      sourceSwitchJourney: (): ReaderSourceSwitchJourney => this.sourceSwitchJourney,
      sourceSwitchPresentation: (): SourceSwitchPresentation => this.sourceSwitchPresentation,
      mangaSourceSwitch: (): MangaSourceSwitchPresentation => this.mangaSourceSwitch,
      sourceSwitchActions: (): ReaderSourceSwitchActions => this.sourceSwitchActions,
      mangaSourceLogin: (): MangaSourceLogin => this.mangaSourceLogin,
      bookRemovalConfirmation: (): BookRemovalDialogPresentation => this.bookRemovalConfirmation,
      jsonImportPresentation: (): JsonImportPresentation => this.jsonImportPresentation,
      advanceNavigation: (): number => this.nextNavigationGeneration(),
      publishNavigation: (snapshot: ReaderNavigationSnapshot): void => this.publishNavigation(snapshot),
      navigateTo: (route: ReaderRoute, motion?: ReaderRouteMotionKind): void => this.navigateTo(route, motion),
      bindReadingEntryReader: (): void => this.bindReadingEntryReader(),
      refreshBookshelf: (): void => this.refreshBookshelf(),
      consumeSystemFileOpen: (): void => this.consumeSystemFileOpen(),
      sourceDisplayName: (sourceId: string, persistedName?: string): string => this.sourceDisplayName(sourceId, persistedName),
      showIndexRecoveryNotice: (message: string, actionLabel?: string, action?: () => void, admitted?: () => boolean): void =>
        this.showIndexRecoveryNotice(message, actionLabel, action, admitted),
      confirmDirectoryCacheClear: (title: string, message: string, accept: () => void, current: () => boolean): void =>
        this.confirmDirectoryCacheClear(title, message, accept, current),
      showOfflineDownloadFeedback: (message: string): void => this.showOfflineDownloadFeedback(message),
      openReading: (chapterIndex?: number, proof?: ReaderDirectoryTargetProof): void => this.openReading(chapterIndex, proof),
      requestReadingExit: (): void => this.requestReadingExit(),
      requestReaderBookInfo: (afterOpen?: () => void): void => this.requestReaderBookInfo(afterOpen),
      hydrateMangaPositions: (books: MangaPositionCandidate[]): void => this.hydrateMangaPositions(books),
      retireSourceSwitchPresentation: (): void => this.retireSourceSwitchPresentation(),
      dismissJsonImport: (): void => this.dismissJsonImport(),
      openShelfBook: (selection: ShelfBook): void => this.openShelfBook(selection),
      resolveReaderSourceSwitchTransaction: (sourceId: string, bookId: string): Promise<string | undefined> =>
        this.resolveReaderSourceSwitchTransaction(sourceId, bookId),
      requestShelfMutation: (): void => this.requestShelfMutation(),
      openCurrentReaderGroup: (focusId?: string): Promise<void> => this.openCurrentReaderGroup(focusId),
      attachReadingExitRequest: (request: ReaderExitRequest, identity: string, current: () => boolean,
        mangaGeneration?: number): (() => void) | undefined =>
        this.registerReadingExitRequest(request, identity, current, mangaGeneration),
      onReaderExited: (identity: string): void => this.onReaderExited(identity),
      cancelReaderExitDestination: (identity: string): void => this.cancelReaderExitDestination(identity),
      registerDirectoryBackBridge: (target: DirectoryReturnTarget, opening: number,
        handler: (() => boolean) | undefined, identity: string): void =>
        this.registerDirectoryBackBridge(target, opening, handler, identity),
      openReaderControlDirectory: (): void => this.openReaderControlDirectory(),
      closeDirectory: (): void => this.closeDirectory(),
      openSourceSwitch: (focusId?: string): void => this.openSourceSwitch(focusId),
      sourceSwitchScene: (): SourceSwitchScene => this.sourceSwitchScene(),
      getSourceSwitchHost: (): SourceSwitchHost | undefined => this.getSourceSwitchHost(),
      sourceSwitchPorts: (): SourceSwitchWorkflowPorts => this.sourceSwitchPorts(),
      performSourceSwitchSeam: (book: ShelfBook, session?: RemoteReadingSession, chapterIndex?: number): void =>
        this.performSourceSwitchSeam(book, session, chapterIndex),
      directoryNavigationPorts: (): ReadingDirectoryNavigationPorts => this.directoryNavigationPorts(),
    };
  }

  private get route(): ReaderRoute { return this.ports.route(); }
  private get navigationGeneration(): number { return this.ports.generation(); }
  private get detailShelfAdmissionMount(): number { return this.ports.mounting(); }
  private get directoryReturnTarget(): DirectoryReturnTarget { return this.ports.directoryTarget(); }
  private get searchAppForeground(): boolean { return this.ports.foreground(); }
  private get arkWebCapturesInput(): boolean { return this.ports.webCapturesInput(); }
  private get appThemeScheme(): string { return this.ports.scheme(); }

  private getUIContext(): UIContext { return this.ports.ui(); }
  private publishNavigation(snapshot: ReaderNavigationSnapshot): void {
    const enteringShelf = snapshot.route === 'bookshelf' && this.route !== 'bookshelf';
    this.ports.publish(snapshot);
    if (enteringShelf) this.shelfMutations.restore();
    this.nativeLaunchBridge.syncActiveReading(
      this.route,
      this.readingEntry.book,
      this.readingEntry.directoryCurrentChapterIndex,
    );
  }

  runtime(): ReaderRuntimeOwner | undefined { return this.mountedRuntimeOwner; }
  retired(): boolean { return this.shelfReceiptRetired; }

  mount(prepareRoot: () => void): void {
    const owner = ReaderRuntimeOwner.current();
    this.mountedRuntimeOwner = owner;
    this.shelfReceiptRetired = false;
    prepareRoot();
    this.mountPresentations(owner);
  }

  retireOpening(): void { this.shelfReceiptRetired = true; }

  bindWebBack(handler: (() => boolean) | undefined): void { this.arkWebBack = handler; }

  retireDetailBack(): void {
    this.detailMoreBack = undefined;
    this.detailMoreBackIdentity = '';
  }

  hasDetailBack(): boolean { return this.detailMoreBack !== undefined; }
  navigationSettled(): void { this.readingExitActions.navigationSettled(); }
  refreshDetailDirectoryPosition(): void { this.directoryJourney.refreshDetailPosition(); }

  private mountPresentations(owner: ReaderRuntimeOwner): void {
    this.libraryAcquisition.mount(owner, {
      ownsRuntime: (owner: ReaderRuntimeOwner): boolean => this.isCurrentRuntime(owner),
      detailBook: (): ReadingBookDetail | undefined => this.readingEntry.book,
      refreshShelf: (): void => this.refreshBookshelf(),
      refreshMembership: (): void => this.refreshSearchShelfMembership(),
      refreshDetail: (): void => { void this.readingEntryActions.refreshDetailAcquisition(); },
    });
    this.librarySearch.model.verification = {
      enabled: (): boolean => ReaderUIVerificationProbe.enabled(),
      emit: (kind: string, channel: ReaderUIVerificationChannel, payload: Object): void =>
        ReaderUIVerificationProbe.emit(kind, channel, payload),
    };
    this.librarySearch.mount();
    this.detailShelf.mount(owner);
    this.lastAutoCheckUpdateEnabled = undefined;
    this.lastForeground = this.searchAppForeground;
    // Mount after configuration recovery to avoid recursively waiting on that barrier.
    this.settingsPresentation.mount(owner, (): void => {
      const enabled = this.settingsPresentation.autoCheckUpdateEnabled();
      const becameEnabled = enabled && this.lastAutoCheckUpdateEnabled !== true;
      this.lastAutoCheckUpdateEnabled = enabled;
      if (becameEnabled && this.shelfRead.snapshot.visualAdmitted) {
        this.checkBookshelfCatalog(this.shelfRead.snapshot.books, true);
      }
    });
    this.shelfMutations.restore();
    // Show the shelf immediately and read original source-switch receipts in parallel.
    this.refreshBookshelf();
    void this.reconcilePendingSourceSwitches();
    this.mountSystemFileOpenNavigation(owner);
    this.scheduleSourcePrewarm(owner);
  }

  private scheduleSourcePrewarm(owner: ReaderRuntimeOwner): void {
    if (this.sourcePrewarmTimer !== undefined) {
      clearTimeout(this.sourcePrewarmTimer);
      this.sourcePrewarmTimer = undefined;
    }
    this.sourcePrewarmTimer = setTimeout((): void => {
      this.sourcePrewarmTimer = undefined;
      if (this.shelfReceiptRetired || this.mountedRuntimeOwner !== owner || !this.isCurrentRuntime(owner)) return;
      void SourceOrchestrator.forRuntime(owner)?.prewarm();
    }, 400);
  }

  disposePresentations(): void {
    if (this.sourcePrewarmTimer !== undefined) {
      clearTimeout(this.sourcePrewarmTimer);
      this.sourcePrewarmTimer = undefined;
    }
    this.sourceSwitchPresentation.retireMangaRecovery();
    this.entryStartupTrace.retire();
    this.libraryAcquisition.dispose();
    this.mangaPositions.retire();
    this.nativeAlertWindowUnsubscribe?.();
    this.nativeAlertWindowUnsubscribe = undefined;
    this.documentPickerUnsubscribe?.();
    this.documentPickerUnsubscribe = undefined;
    this.nativeLaunchBridge.dispose();
    this.readingExitActions.dispose();
    this.transientFeedback.reset();
    this.downloadPresentation.dispose();
    this.readingCommits.retire();
    this.navigationOwner.retire();
    this.settingsPresentation.dispose();
    this.sourceJourney.retire();
    this.nativeAlertOwner.retire();
    this.retireShelfCatalog();
    this.shelfManagement.retire();
    this.discoverPresentation.retire();
    this.rulesPresentation.retire();
    this.syncPresentation.retire();
    this.bookRemovalConfirmation.dismiss();
    this.dismissJsonImport();
    this.shelfRead.retire();
    this.shelfMutations.detach();
    this.readingEntry.clearExitRequest();
    // The library binding already retires this root's preparation scope.
    this.readingEntry.retire(false);
    this.retireSourceSwitchPresentation();
    this.librarySearch.dispose();
    this.librarySearch.model.verification = undefined;
    this.mountedRuntimeOwner = undefined;
  }

  onBackPress(): boolean {
    if (this.currentReadingRuntime() === undefined) return false;
    if (this.ports.detailPopping()) return true;
    return this.navigationOwner.dispatchBack({
      wideSettings: this.ports.wideSettings(),
      nativeSurface: (): boolean => this.arkWebBack?.() === true ||
        (this.route === 'detail' && this.detailMoreBack?.() === true),
      mangaSelection: this.mangaSourceSwitch.selectionVisible ? (): void => this.mangaSourceSwitch.backFromSelection() : undefined,
      bookRemoval: this.bookRemovalConfirmation.isOpen() ? (): void => { this.bookRemovalConfirmation.dismiss(); } : undefined,
      jsonImport: this.jsonImportPresentation.opening !== undefined ? (): void => this.dismissJsonImport() : undefined,
      sourceSwitch: this.sourceSwitchPresentation.isSurfacePresented() ? this.sourceSwitchActions.back : undefined,
      bookshelfImport: this.route === 'bookshelf' && this.shelfMutations.snapshot.importPresentation !== undefined ?
        (): void => this.shelfMutations.closeImport() : undefined,
      bookshelfGroup: (): boolean => this.shelfGroupPresentation.back(),
      temporaryOwner: (): ReaderRuntimeOwner | undefined => this.currentReadingRuntime(),
      onTemporaryFailure: (error: Error): void => {
        try { hilog.error(DOMAIN, 'Reader', 'Temporary surface Back failed: %{private}s', errorMessageOf(error)); } catch (_) { /* hilog itself failing must not break the temporary-surface Back path. */ }
      },
      shelfPreparation: this.readingEntryActions.shelfPreparing ? (): void => this.cancelShelfReadingPreparation() : undefined,
      destination: (target: ReaderBackTarget): void => this.dispatchBackDestination(target),
    });
  }

  visibilityChanged(): void {
    this.transientFeedback.reset();
    const foreground = this.searchAppForeground;
    const resumed = foreground && !this.lastForeground;
    this.lastForeground = foreground;
    if (this.libraryAcquisition.currentOwner() === undefined || this.shelfReceiptRetired) return;
    this.readingEntry.shelfPreparationVisibilityChanged((): ReadingShelfPreparationScene => this.readingShelfPreparationScene());
    this.libraryAcquisition.visibilityChanged(this.route === 'search' && this.searchAppForeground);
    this.librarySearch.host.visibilityChanged();
    if (resumed && this.route === 'bookshelf' && !this.readingEntry.sessionActive && this.shelfRead.snapshot.visualAdmitted) {
      this.checkBookshelfCatalog(this.shelfRead.snapshot.books, true);
    }
    void this.readingEntryActions.refreshDetailAcquisition();
    this.readingExitActions.navigationSettled();
    this.nativeLaunchBridge.dispatchPending(this.nativeLaunchPort());
  }

  private setSettingsSection(section: SettingsSection): void {
    this.publishNavigation(this.navigationOwner.setSettingsSection(section));
  }

  private navigateTo(route: ReaderRoute, motion?: ReaderRouteMotionKind): void {
    this.publishNavigation(this.navigationOwner.show(route, motion));
  }

  private readingEntryActionPorts(): ReaderReadingEntryActionPorts {
    return {
      runtime: (): ReaderRuntimeOwner | undefined => this.currentReadingRuntime(),
      mounting: (): number => this.detailShelfAdmissionMount,
      entry: (): ReadingEntryPresentation => this.readingEntry,
      search: (): LibrarySearchPresentation => this.librarySearch,
      sourceSwitch: (): SourceSwitchPresentation => this.sourceSwitchPresentation,
      shelfBooks: (): ShelfBook[] => this.shelfRead.snapshot.books,
      removalPending: (): boolean => this.shelfMutations.snapshot.removalKey.length > 0,
      advance: (): number => this.nextNavigationGeneration(),
      show: (route: ReaderRoute, motion?: 'pop'): void => this.navigateTo(route, motion),
      bindReader: (): void => this.bindReadingEntryReader(),
      restoreReaderReturn: (context: ReaderReturnContext | undefined): boolean => this.downloadNavigation.restoreReaderReturn(context),
      entryPorts: (owner: ReaderRuntimeOwner): ReadingEntryPorts => this.readingEntryPorts(owner),
      sourceName: (sourceId: string, name?: string): string => this.sourceDisplayName(sourceId, name),
      detailReadAllowed: (): boolean => this.journeyRecoveryInputAllowed(),
      failure: (title: string, message: string): void => this.showReadingFailure(title, message),
      afterOpening: (project: () => void): void => project(),
      postFrame: (action: () => void): void => this.getUIContext().postFrameCallback(new ReaderNavigationBackfillFrame(action)),
      refreshNearEnd: (session: RemoteReadingSession, chapterIndex: number): void => this.readingCommits.refreshNearEnd(session, chapterIndex),
      confirmChapterPay: (title: string, contentKind: 'text' | 'manga', current: () => boolean, accept: () => void): void => {
        this.showIndexAlert('confirmation-cancelable', {
          title: chapterPayConfirmationTitle(contentKind),
          message: chapterPayConfirmationMessage(title, contentKind),
          primaryButton: { value: '取消', action: (): void => {} },
          secondaryButton: { value: '继续阅读', action: accept },
        }, current);
      },
    };
  }

  private cancelShelfReadingPreparation(): void { this.readingExitActions.cancelShelfPreparation(); }

  private dispatchBackDestination(target: ReaderBackTarget): void {
    dispatchAppBackDestination(this.libraryPortHost(), target);
  }

  private handleDetailBack(): void {
    this.navigationOwner.backFromDetail(this.readingEntry.currentExitLease(), (): void => this.libraryJourney.returnFromDetail());
  }

  bookshelfScenePorts(owner: ReaderRuntimeOwner | undefined, mounting: number): BookshelfScenePorts {
    return buildBookshelfScenePorts(this.libraryPortHost(), owner, mounting);
  }

  bookshelfModalVisible(): boolean {
    return this.route === 'bookshelf' && (this.shelfMutations.snapshot.importPresentation !== undefined ||
      this.shelfGroupPresentation.groupIdentity.length > 0);
  }

  bookshelfContentAcceptsInput(modalVisible: boolean = this.bookshelfModalVisible()): boolean {
    return !this.arkWebCapturesInput && this.route === 'bookshelf' && !this.readingEntryActions.shelfPreparing &&
      !this.readingEntry.sessionActive && !modalVisible &&
      !this.bookRemovalConfirmation.isOpen() && this.jsonImportPresentation.opening === undefined &&
      !this.sourceSwitchPresentation.isSurfacePresented() && !this.mangaSourceSwitch.selectionVisible;
  }

  isInteractiveBookshelfPresentation(generation: number, owner: ReaderRuntimeOwner | undefined,
    mounting: number): boolean {
    return this.libraryJourney.isInteractiveBookshelf(generation, owner, mounting);
  }

  detailScenePorts(): BookshelfDetailScenePorts {
    return buildDetailScenePorts(this.libraryPortHost());
  }

  private openCurrentDetailGroup(identity: string, focusId?: string): Promise<void> {
    return openAppCurrentDetailGroup(this.overlayDialogHost(), identity, focusId);
  }

  detailContentIsForeground(): boolean {
    return this.searchAppForeground !== false && this.detailOwnsRoute();
  }

  private detailOwnsRoute(): boolean {
    return !this.arkWebCapturesInput && this.route === 'detail' &&
      this.shelfGroupPresentation.groupIdentity.length === 0 &&
      !this.sourceSwitchPresentation.isSurfacePresented() && !this.mangaSourceSwitch.selectionVisible;
  }

  private isCurrentDetailPresentation(identity: string, owner: ReaderRuntimeOwner | undefined): boolean {
    return this.detailContentIsForeground() && owner !== undefined && this.mountedRuntimeOwner === owner &&
      this.isCurrentRuntime(owner) && this.detailShelf.isCurrent(identity);
  }

  private isDirectoryOpeningCurrent(opening: number, target: DirectoryReturnTarget): boolean {
    return this.directoryJourney.isOpeningCurrent(opening, target);
  }

  isDetailDirectoryRoute(): boolean {
    return this.route === 'directory' && this.directoryReturnTarget === 'detail';
  }

  openDiscoveredBook(generation: number, book: DiscoverBook): void {
    if (!this.isCurrentRoute(generation, 'discover') || !this.searchAppForeground || this.arkWebCapturesInput) return;
    this.navigationOwner.admitDetailFrom('discover', (): void => {
      this.readingEntryActions.openRemoteDetail({ seed: { sourceId: book.sourceId, bookId: book.bookId,
        detailUrl: book.bookId, title: book.name, author: book.author, coverUrl: book.coverUrl, intro: book.intro,
        contentKind: book.category === 'comic' ? 'manga' : 'text' }, sourceName: this.sourceDisplayName(book.sourceId) }, 'discover');
    });
  }

  openDiscover(returningFromDetail: boolean = false, motion?: 'tab'): void {
    this.routeCoordinator.openExtension(this.instanceIdentity, 'discover', returningFromDetail ? 'pop' : motion,
      buildExtensionOpeningPorts(this.readingPortHost(),
        (owner: ReaderRuntimeOwner, identity: string, current: () => boolean): void =>
          this.discoverPresentation.open(owner, identity, current, returningFromDetail)));
  }

  openSettingsDestination(destination: SettingsDestination): void {
    openAppSettingsDestination(this.libraryPortHost(), destination);
  }

  rulesManagementInputAllowed(): boolean {
    return this.searchAppForeground && !this.arkWebCapturesInput && this.jsonImportPresentation.opening === undefined;
  }

  registerTemporaryBackBridge(
    scope: TemporaryBackScope,
    generation: number,
    owner: ReaderRuntimeOwner | undefined,
    handler: (() => boolean) | undefined,
    identity: string,
    blocksSettingsSwitch?: () => boolean,
  ): void {
    if (owner === undefined || this.currentReadingRuntime() !== owner) return;
    this.navigationOwner.setTemporaryBack(scope, generation, owner, handler, identity, blocksSettingsSwitch);
  }

  private registerDirectoryBackBridge(target: DirectoryReturnTarget, opening: number,
    handler: (() => boolean) | undefined, identity: string): void {
    this.directoryJourney.registerBack(target, opening, handler, identity);
  }

  private isCurrentRuntime(owner: ReaderRuntimeOwner | undefined): boolean {
    return owner !== undefined && ReaderRuntimeOwner.isCurrent(owner);
  }

  canUseJsonImport(): boolean {
    return !this.shelfReceiptRetired && this.searchAppForeground && !this.arkWebCapturesInput;
  }

  private dismissJsonImport(): void { this.jsonImportPresentation.dismiss(); }

  showIndexAlert(spec: ReaderNativeAlertSpecId, options: ReaderNativeAlertOptions,
    isCurrent: () => boolean = (): boolean => true): ReaderNativeAlertLease | undefined {
    return showAppIndexAlert(this.overlayDialogHost(), spec, options, isCurrent);
  }

  private openSync(): void {
    this.routeCoordinator.openExtension(this.instanceIdentity, 'sync', undefined,
      buildExtensionOpeningPorts(this.readingPortHost(),
        (owner: ReaderRuntimeOwner, identity: string, current: () => boolean): void =>
          this.syncPresentation.open(owner, identity, current)));
  }

  private openShelfBook(selection: ShelfBook): void {
    this.readingEntryActions.resumeShelf(selection);
  }

  private readingEntryPorts(owner: ReaderRuntimeOwner): ReadingEntryPorts {
    const generation = this.navigationGeneration, mounting = this.detailShelfAdmissionMount;
    return {
      current: (): boolean => !this.shelfReceiptRetired && this.libraryAcquisition.currentOwner() === owner &&
        generation === this.navigationGeneration && mounting === this.detailShelfAdmissionMount,
      projectionVisible: (): boolean => this.route === 'detail' && !this.readingEntry.sessionActive && !this.sourceSwitchPresentation.isSurfacePresented(),
      membership: () => this.detailShelf.readingMembership(),
      cacheDecision: (error: RemoteChapterCacheRefreshError, current: () => boolean): Promise<boolean> =>
        this.chooseCachedChapterRefresh(error, current),
      notice: (title: string, message: string): void => this.showReadingFailure(title, message),
      refreshShelf: (): void => this.refreshBookshelf(),
    };
  }

  private bindReadingEntryReader(): void {
    const owner = this.currentReadingRuntime();
    if (owner !== undefined) this.readingEntry.bindReader(owner, this.readingEntryPorts(owner));
  }

  private readingShelfPreparationScene(): ReadingShelfPreparationScene {
    return { runtime: this.libraryAcquisition.currentOwner(), mounting: this.detailShelfAdmissionMount,
      foreground: this.searchAppForeground, shelfVisible: this.route === 'bookshelf',
      settingsAvailable: this.settingsPresentation.ready(), revision: this.shelfRead.snapshot.revision,
      shared: this.shelfRead.catalogSnapshot.seeds };
  }

  private preparePersistedShelfBooks(): void {
    this.readingEntry.prepareShelf((): ReadingShelfPreparationScene => this.readingShelfPreparationScene());
  }

  private hydrateMangaPositions(books: MangaPositionCandidate[]): void {
    hydrateAppMangaPositions(this.readingPortHost(), this.mangaPositions, books);
  }

  private prepareVisibleReadingBooks(books: ShelfBook[]): void {
    this.hydrateMangaPositions(books);
    this.readingEntry.prepareShelf((): ReadingShelfPreparationScene => this.readingShelfPreparationScene(), books);
  }

  private traceStartupStage(stage: string, status: string = 'event'): void {
    ReaderStartupTrace.current()?.mark(stage, status);
  }

  private beginStartupStage(stage: string): number {
    return ReaderStartupTrace.current()?.begin(stage) ?? -1;
  }

  private endStartupStage(stage: string, startedAt: number, status: string): void {
    ReaderStartupTrace.current()?.end(stage, startedAt, status);
  }

  private openShelfBookInfo(selection: ShelfBook, retainedParent?: DetailReturnRoute): void {
    this.openShelfEntry(selection, 'info', retainedParent);
  }

  private openShelfEntry(selection: ShelfBook, intent: ReadingShelfEntryIntent, retainedParent?: DetailReturnRoute): void {
    this.readingEntryActions.openShelfEntry(selection, intent, retainedParent);
  }

  showOfflineDownloadFeedback(message: string): void {
    showAppOfflineDownloadFeedback(this.overlayDialogHost(), message);
  }

  showBookshelfFeedback(message: string, current: () => boolean): void {
    showAppBookshelfFeedback(this.overlayDialogHost(), message, current);
  }

  private confirmDirectoryCacheClear(title: string, message: string, accept: () => void, current: () => boolean): void {
    confirmAppDirectoryCacheClear(this.overlayDialogHost(), title, message, accept, current);
  }

  private openBookRemovalDialog(message: string, action: () => void): void {
    openAppBookRemovalDialog(this.overlayDialogHost(), message, action);
  }

  private openReading(chapterIndex: number | undefined, mangaDirectoryTargetProof?: ReaderDirectoryTargetProof): void {
    this.readingEntryActions.openReading(chapterIndex, mangaDirectoryTargetProof);
  }

  retainedReaderPorts(): RetainedReaderScenePorts {
    return buildRetainedReaderPorts(this.readingPortHost());
  }

  private directoryNavigationPorts(): ReadingDirectoryNavigationPorts { return this.directoryJourney.navigationPorts(); }

  private openFullDirectory(): void { this.directoryJourney.open('detail'); }

  private openReaderControlDirectory(): void { this.directoryJourney.open('readerControl'); }

  private retryDirectoryCatalog(): void { this.directoryJourney.retryDetailCatalog(); }

  private requestShelfMutation(): void {
    this.readingExitActions.requestShelfMutation((): void => this.detailShelf.request(this.detailShelf.identity()));
  }

  private openCurrentReaderGroup(focusId?: string): Promise<void> {
    return openAppCurrentReaderGroup(this.overlayDialogHost(), focusId);
  }

  private requestReaderBookInfo(afterOpen?: () => void): void { this.readingExitActions.requestBookInfo(afterOpen); }

  private currentReaderPresentationIdentity(): string {
    return this.readingEntry.readerPresentationIdentity();
  }

  private registerReadingExitRequest(requestExit: ReaderExitRequest, readerIdentity: string,
    surfaceCurrent: () => boolean, mangaGeneration?: number): (() => void) | undefined {
    return this.readingExitActions.attach(requestExit, readerIdentity, surfaceCurrent, mangaGeneration);
  }

  private cancelReaderExitDestination(readerIdentity: string): void { this.readingExitActions.cancel(readerIdentity); }

  private onReaderExited(readerIdentity: string): void { this.readingExitActions.accepted(readerIdentity); }

  private closeDirectory(): void { this.directoryJourney.close(); }

  private requestReadingExit(): void { this.readingExitActions.requestExit(); }

  private sourceSwitchScene(): SourceSwitchScene { return this.sourceSwitchJourney.scene(); }

  private getSourceSwitchHost(): SourceSwitchHost | undefined { return this.sourceSwitchJourney.host(); }

  private sourceSwitchPorts(): SourceSwitchWorkflowPorts { return this.sourceSwitchJourney.workflow(); }

  private retireSourceSwitchPresentation(): void { this.sourceSwitchJourney.retire(); }

  private openSourceSwitch(focusId: string = ''): void {
    this.sourceSwitchJourney.openReader();
    this.bindSourceSwitchFocus(focusId);
  }

  openDetailSourceSwitch(focusId: string = ''): void {
    this.sourceSwitchJourney.openDetail();
    this.bindSourceSwitchFocus(focusId);
  }

  private bindSourceSwitchFocus(focusId: string): void {
    bindAppSourceSwitchFocus(this.readingPortHost(), focusId);
  }

  private performSourceSwitchSeam(book: ShelfBook, session?: RemoteReadingSession, chapterIndex?: number): void {
    this.sourceSwitchJourney.commit(book, session, chapterIndex);
  }

  currentReadingRuntime(): ReaderRuntimeOwner | undefined {
    if (this.shelfReceiptRetired) return undefined;
    const owner = this.libraryAcquisition.currentOwner();
    return owner === this.mountedRuntimeOwner ? owner : undefined;
  }

  private readerContentInputCurrent(readerIdentity: string): boolean {
    return this.currentReadingRuntime() !== undefined && this.readingEntry.sessionActive &&
      readerIdentity === this.currentReaderPresentationIdentity() &&
      retainedReaderRoute(this.route, this.directoryReturnTarget) === 'reading' &&
      this.searchAppForeground && !this.arkWebCapturesInput &&
      this.shelfGroupPresentation.groupIdentity.length === 0 &&
      !this.sourceSwitchPresentation.isSurfacePresented() && !this.mangaSourceSwitch.selectionVisible;
  }

  private chooseCachedChapterRefresh(error: RemoteChapterCacheRefreshError, current: () => boolean): Promise<boolean> {
    return chooseAppCachedChapterRefresh(this.readingPortHost(), error, current);
  }

  private showReadingFailure(title: string, message: string): void {
    showAppReadingFailure(this.overlayDialogHost(), title, message);
  }

  private showIndexRecoveryNotice(message: string, actionLabel: string = '', action?: () => void,
    admitted: () => boolean = (): boolean => true): void {
    showAppIndexRecoveryNotice(this.overlayDialogHost(), message, actionLabel, action, admitted);
  }

  private reconcilePendingSourceSwitches(): Promise<void> {
    return this.sourceSwitchPresentation.inspectPending((): SourceSwitchScene => this.sourceSwitchScene(),
      (count: number): void => hilog.info(DOMAIN, 'Reader', 'Retained pending source switches: %{public}d', count),
      (error: Error): void => hilog.warn(DOMAIN, 'Reader', 'Pending source switch read failed: %{private}s', errorMessageOf(error)),
      (): void => this.refreshBookshelf());
  }

  journeyRecoveryInputAllowed(): boolean {
    return this.searchAppForeground && !this.arkWebCapturesInput && this.currentReadingRuntime() !== undefined &&
      !this.bookshelfModalVisible() && !this.bookRemovalConfirmation.isOpen() &&
      this.jsonImportPresentation.opening === undefined && !this.sourceSwitchPresentation.isSurfacePresented() &&
      !this.mangaSourceSwitch.selectionVisible;
  }

  canPresentMangaRecovery(): boolean {
    return this.bookshelfContentAcceptsInput() && this.journeyRecoveryInputAllowed();
  }

  private resolveReaderSourceSwitchTransaction(sourceId: string, bookId: string): Promise<string | undefined> {
    return this.sourceSwitchPresentation.resolveReaderTransaction({ sourceId, bookId }, this.sourceSwitchPorts());
  }

  private mountSystemFileOpenNavigation(owner: ReaderRuntimeOwner): void {
    this.nativeAlertWindowUnsubscribe?.();
    this.documentPickerUnsubscribe?.();
    const mounting = this.detailShelfAdmissionMount;
    const settled = (): void => {
      if (mounting === this.detailShelfAdmissionMount && this.currentReadingRuntime() === owner) {
        this.readingExitActions.navigationSettled();
      }
    };
    this.nativeAlertWindowUnsubscribe = ReaderNativeAlertWindow.subscribe(settled);
    this.documentPickerUnsubscribe = ReaderDocumentPickerActivity.subscribe(settled);
    this.readingExitActions.mountSystemFile(owner);
    this.nativeLaunchBridge.mount(this.nativeLaunchPort());
  }

  private consumeSystemFileOpen(): void { this.readingExitActions.consumeSystemFile(); }

  private sourceDisplayName(sourceId: string, persistedName: string = ''): string {
    const candidate = this.sourceSwitchPresentation.namedCandidate;
    return this.shelfRead.sourceDisplayName(sourceId, persistedName, candidate === undefined ? undefined :
      { sourceId: candidate.sourceId, sourceName: candidate.sourceName });
  }

  private bookshelfProjectionScene(): BookshelfProjectionScene | undefined {
    const owner = this.libraryAcquisition.currentOwner();
    if (owner === undefined || this.shelfReceiptRetired) return undefined;
    return { owner, instance: this.instanceIdentity, mounting: this.detailShelfAdmissionMount,
      navigation: this.navigationGeneration, route: this.route };
  }

  private currentShelfCatalog(): AppBookshelfCatalog | undefined {
    const scene = this.bookshelfProjectionScene();
    if (scene === undefined || scene.route !== 'bookshelf') return undefined;
    if (this.catalog?.binding.current() === true) return this.catalog;
    this.retireShelfCatalog();
    const owner = this.bookshelfHost.catalog(scene.owner);
    if (owner === undefined) return undefined;
    const current = (): boolean => scene.instance === this.instanceIdentity &&
      this.isCurrentBookshelfPresentation(scene.navigation, scene.owner, scene.mounting);
    let feedbackKey = '';
    const binding: BookshelfCatalogBinding = {
      identity: JSON.stringify([scene.instance, scene.mounting, scene.navigation]), current,
      automaticAllowed: (): boolean => this.settingsPresentation.autoCheckUpdateEnabled() &&
        !this.readingEntry.sessionActive && this.searchAppForeground,
      revision: (): string => this.shelfRead.snapshot.revision,
      filter: (): BookshelfFilter => this.shelfRead.filter(),
      emit: (snapshot: BookshelfCatalogSnapshot): void => {
        if (!current()) return;
        this.shelfRead.catalogSnapshot = snapshot;
        const facts = snapshot.facts;
        if (snapshot.manualRunning || snapshot.automaticRunning || facts === undefined || facts.fact === 'current') {
          feedbackKey = '';
          return;
        }
        if (facts.fact !== 'refreshFailed' && facts.fact !== 'failed' && facts.fact !== 'partial') return;
        const message = facts.message ?? '刷新失败，保留已有书架';
        const key = `${facts.generation}:${message}`;
        if (key === feedbackKey) return;
        feedbackKey = key;
        this.transientFeedback.show(() => this.getUIContext(), { message, duration: READER_FEEDBACK_EXTENDED_MS },
          (): boolean => this.searchAppForeground && current());
      },
      project: (shelf: BookshelfDataState): void => {
        this.shelfRead.invalidate();
        this.shelfRead.accept(shelf, true);
      },
      prefetch: (session: RemoteReadingSession, live: () => boolean): Promise<void> =>
        this.readingCommits.prefetch(session, undefined, live, scene.owner),
      diagnostic: (message: string): void => hilog.warn(DOMAIN, 'Reader', '%{private}s', message),
    };
    if (!owner.attach(binding)) return undefined;
    this.catalog = { owner, binding };
    return this.catalog;
  }

  private checkBookshelfCatalog(books: ShelfBook[], automatic: boolean): void {
    const active = this.currentShelfCatalog();
    if (active === undefined) return;
    const interval = 10 * 60 * 1000;
    if (automatic) active.owner.automatic(books, active.binding, interval);
    else active.owner.manual(books, active.binding, interval);
  }

  private reconcileBookshelfCatalog(generation: number): void {
    const active = this.currentShelfCatalog();
    if (active !== undefined) void active.owner.reconcile(generation, active.binding);
  }

  private retireShelfCatalog(): void {
    const active = this.catalog;
    this.catalog = undefined;
    active?.owner.detach(active.binding.identity);
    const previous = this.shelfRead.catalogSnapshot;
    if (previous.manualRunning || previous.automaticRunning) {
      this.shelfRead.catalogSnapshot = { generation: previous.generation, manualRunning: false, automaticRunning: false,
        done: previous.done, total: previous.total, readbackFailed: previous.readbackFailed, facts: previous.facts, seeds: previous.seeds };
    }
  }

  private isCurrentBookshelfPresentation(generation: number, owner: ReaderRuntimeOwner | undefined, mounting: number): boolean {
    return this.libraryJourney.isCurrentBookshelf(generation, owner, mounting);
  }

  private refreshSearchShelfMembership(): void {
    this.shelfRead.refreshMembership();
  }

  private refreshBookshelf(): void {
    this.shelfRead.refresh();
  }

  private invalidateBookshelfProjection(): void {
    this.shelfRead.invalidate();
  }

  private nextNavigationGeneration(): number {
    this.transientFeedback.reset();
    this.downloadPresentation.retire();
    this.readingCommits.retire();
    this.settingsPresentation.retire();
    this.sourceJourney.retire();
    this.retireSourceSwitchPresentation();
    this.readingEntry.retire();
    this.retireShelfCatalog();
    this.shelfMutations.retireSelection();
    this.shelfManagement.retire();
    this.discoverPresentation.retire();
    this.rulesPresentation.retire();
    this.syncPresentation.retire();
    this.nativeAlertOwner.retire();
    this.readingEntryActions.retirePreparation();
    this.publishNavigation(this.navigationOwner.advance());
    return this.navigationGeneration;
  }

  private isCurrentRoute(generation: number, route: ReaderRoute): boolean {
    return generation === this.navigationGeneration && this.route === route;
  }

  private applyBookshelfState(state: BookshelfDataState): void {
    this.shelfRead.accept(state);
    this.nativeLaunchBridge.dispatchPending(this.nativeLaunchPort());
  }

  private nativeLaunchPort(): NativeLaunchDispatchPort {
    return {
      canDispatch: (): boolean => !this.shelfReceiptRetired && this.searchAppForeground && !this.arkWebCapturesInput &&
        this.mountedRuntimeOwner !== undefined && this.isCurrentRuntime(this.mountedRuntimeOwner) &&
        !this.readingEntryActions.shelfPreparing && !this.readingEntry.sessionActive &&
        !this.bookshelfModalVisible() && !this.bookRemovalConfirmation.isOpen() &&
        this.jsonImportPresentation.opening === undefined && !this.sourceSwitchPresentation.isSurfacePresented(),
      shelfReady: (): boolean => this.shelfRead.snapshot.visualAdmitted,
      shelfBooks: (): ShelfBook[] => this.shelfRead.snapshot.books,
      openSearch: (): void => {
        if (this.route !== 'bookshelf') this.libraryJourney.returnToBookshelf();
        this.libraryJourney.openSearch('header');
      },
      openImport: (): void => {
        if (this.shelfGroupPresentation.groupIdentity.length > 0) this.shelfGroupPresentation.retire();
        if (this.route !== 'bookshelf') this.libraryJourney.returnToBookshelf();
        this.shelfMutations.openImport();
      },
      openShelfBook: (book: ShelfBook): void => this.openShelfBook(book),
      openRemoteContinuation: (payload: ReaderContinuationPayload): void => {
        this.readingEntryActions.openRemoteDetail({
          seed: {
            sourceId: payload.sourceId,
            bookId: payload.bookId,
            detailUrl: payload.bookId,
            title: payload.bookTitle,
            author: payload.bookAuthor ?? '',
            coverUrl: '',
            intro: '',
            contentKind: 'text',
          },
          sourceName: this.sourceDisplayName(payload.sourceId),
        }, 'bookshelf');
      },
    };
  }
}
