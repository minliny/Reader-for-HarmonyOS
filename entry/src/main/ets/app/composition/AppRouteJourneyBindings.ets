import { ReaderPostLayoutFrame } from '../../ui/layout/ReaderPostLayoutFrame';
import { ReaderTransientFeedback, READER_FEEDBACK_EXTENDED_MS } from '../../ui/feedback/ReaderTransientFeedback';
import {
  ReaderNativeAlertOwner,
  type ReaderNativeAlertLease,
  type ReaderNativeAlertOptions,
  type ReaderNativeAlertSpecId,
} from '../../ui/platform/ReaderNativeAlertOwner';
import { ReaderNativeAlertWindow } from '../../ui/platform/ReaderNativeAlertWindow';
import { ReaderDocumentPickerActivity } from '../../platform/ReaderDocumentPickerActivity';
import {
  MangaPositionHydrator,
  MangaSourceLogin,
  MangaSourceSwitchPresentation,
  type MangaPositionCandidate,
} from '../../features/manga/presentation/MangaSourceSwitchPresentation';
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
import { ReaderCoreRequestError } from '@reader/core-harmony';
import { errorMessageOf } from '../../common/ErrorMessage';
import { ReaderCoreGateway } from '../ReaderCoreGateway';
import type { ShelfBook } from '../ReaderCoreGatewayTypes';
import {
  sameBookshelfFilter,
  type BookshelfDataState,
  type BookshelfCatalogBinding,
  type BookshelfCatalogSnapshot,
  type BookshelfFilter,
  type BookshelfCatalogOwner,
} from '../../features/bookshelf/application/BookshelfFlowGateway';
import { BookshelfCatalogFeedbackProjection } from '../../features/bookshelf/application/BookshelfCatalogFeedback';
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
import type { ReaderDirectoryTargetProof } from '../../common/reading/ReaderDirectoryTargetProof';
import type { ReaderBookmarkAnchorRequest } from '../../features/reading/presentation/ReaderBookmarkProjection';
import { chapterPayConfirmationMessage, chapterPayConfirmationTitle } from '../../common/reading/ChapterPayActionPolicy';
import {
  ReadingEntryPresentation,
  type ReadingEntryPorts,
  type ReadingShelfPreparationScene,
} from '../../features/reading/presentation/ReadingEntryPresentation';
import { RemoteChapterCacheRefreshError } from '../../common/reading/RemoteReadingErrors';
import type { RemoteReadingSession } from '../../common/reading/ReadingFlowTypes';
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
import {
  SourceSwitchPresentation,
  type SourceSwitchScene,
  type SourceSwitchWorkflowPorts,
} from '../../features/source/presentation/SourceSwitchPresentation';
import { SyncPresentation } from '../../features/sync/presentation/SyncPresentation';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { JsonImportPresentation } from './JsonImportPresentation';
import { ReaderNativeLaunchBridge, type NativeLaunchDispatchPort } from './ReaderNativeLaunchBridge';
import { ReaderContinuationState, type ReaderContinuationPayload } from '../ReaderContinuationState';
import {
  ReaderNavigation,
  TokenBackStack,
  retainedReaderRoute,
  type DirectoryReturnTarget,
  type ReaderNavigationSnapshot,
  type ReaderReturnContext,
  type ReaderRoute,
  type ReaderRouteMotionKind,
  type TemporaryBackScope,
} from '../navigation/ReaderNavigation';
import {
  confirmAppDirectoryCacheClear,
  openAppBookRemovalDialog,
  openAppCurrentDetailGroup,
  openAppCurrentReaderGroup,
  showAppBookshelfFeedback,
  showAppDetailSourceSwitchFeedback,
  showAppIndexAlert,
  showAppIndexRecoveryNotice,
  showAppOfflineDownloadFeedback,
  showAppReadingFailure,
  type AppRouteOverlayDialogHost,
} from './AppRouteOverlayDialogs';
import {
  AppRouteFrameCallback,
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
  type ExtensionOpeningPortHost,
  type MangaPositionHydrationHost,
  type RetainedReaderPortHost,
  type SourceSwitchFocusHost,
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
  readonly onDetailBackChanged?: () => void;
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
  private readonly arkWebBackStack: TokenBackStack;
  private arkWebMountSequence: number = 0;
  private readonly detailMoreBackStack: TokenBackStack;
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
  private inPlaceShelfAddKey: string = '';
  private inPlaceShelfMembershipIdentity: string = '';
  private inPlaceShelfMembershipBaseGeneration: number | string = '';
  private inPlaceShelfMembershipRevision: number = 0;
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
  private readonly overlayHost: AppRouteOverlayDialogHost;
  private readonly cachedDetailScenePorts: BookshelfDetailScenePorts;
  private readonly cachedRetainedReaderPorts: RetainedReaderScenePorts;

  constructor(navigationOwner: ReaderNavigation, routeCoordinator: AppRouteCoordinator, ports: AppRouteJourneyPorts) {
    this.navigationOwner = navigationOwner;
    this.routeCoordinator = routeCoordinator;
    this.ports = ports;
    this.instanceIdentity = ++appIndexInstance;
    this.transientFeedback = new ReaderTransientFeedback();
    this.entryStartupTrace = new ReaderEntryStartupTrace(
      (phase: ReaderShelfEntryPhase, attempt: number, navigation: number, elapsedMs: number): void => {
        hilog.info(DOMAIN, 'Reader',
          'PERF shelf-entry phase=%{public}s attempt=%{public}d navigation=%{public}d elapsedMs=%{public}d',
          phase, attempt, navigation, elapsedMs);
      });
    this.shelfReceiptRetired = false;
    this.nativeAlertOwner = new ReaderNativeAlertOwner();
    this.nativeAlertWindowUnsubscribe = undefined;
    this.documentPickerUnsubscribe = undefined;
    this.downloadPresentation = new SharedDownloadPresentation();
    this.bookRemovalConfirmation = new BookRemovalDialogPresentation();
    this.shelfManagement = new BookshelfManagementPresentation();
    this.shelfGroupPresentation = this.shelfManagement;
    this.arkWebBackStack = new TokenBackStack();
    this.detailMoreBackStack = new TokenBackStack();
    this.jsonImportPresentation = new JsonImportPresentation();
    this.rulesPresentation = new RulesManagementPresentation();
    this.discoverPresentation = new DiscoverScenePresentation();
    this.sourceSwitchPresentation = new SourceSwitchPresentation();
    this.mangaPositions = new MangaPositionHydrator();
    this.mangaSourceLogin = new MangaSourceLogin();
    this.readingEntry = new ReadingEntryPresentation((book: ReadingBookDetail, chapterIndex: number): void =>
      this.syncNativeReading(book, chapterIndex));
    this.settingsPresentation = new SettingsPresentation();
    this.libraryAcquisition = new ReaderLibraryAcquisitionBinding();
    this.librarySearch = new LibrarySearchPresentation(
      (): boolean => this.libraryAcquisition.currentOwner() !== undefined && this.searchAppForeground &&
        this.route === 'search',
      (): boolean => this.libraryAcquisition.currentOwner() !== undefined && this.navigationOwner.isSearchDetailJourney(),
    );
    this.bookshelfHost = new BookshelfHost();
    this.sourceJourney = new SourceJourneyPresentation();
    this.syncPresentation = new SyncPresentation();

    this.shelfMutations = new BookshelfMutationPresentation(buildShelfMutationScope({
      ui: (): UIContext => this.getUIContext(),
      route: (): ReaderRoute => this.route,
      navigationGeneration: (): number => this.navigationGeneration,
      mounting: (): number => this.detailShelfAdmissionMount,
      instanceIdentity: this.instanceIdentity,
      mountedOwner: (): ReaderRuntimeOwner | undefined => this.mountedRuntimeOwner,
      isCurrentRuntime: (owner: ReaderRuntimeOwner | undefined): boolean => this.isCurrentRuntime(owner),
      retired: (): boolean => this.shelfReceiptRetired,
      foreground: (): boolean => this.searchAppForeground,
      webCapturesInput: (): boolean => this.arkWebCapturesInput,
      transientFeedback: this.transientFeedback,
      bookshelfHost: this.bookshelfHost,
      shelfRead: (): BookshelfReadPresentation => this.shelfRead,
      readingEntry: this.readingEntry,
      sourceSwitchPresentation: this.sourceSwitchPresentation,
      invalidateBookshelfProjection: (): void => this.shelfRead.invalidate(),
      refreshBookshelf: (): void => this.shelfRead.refresh(),
      applyBookshelfState: (shelf: BookshelfDataState): void => this.applyBookshelfState(shelf),
      refreshSearchShelfMembership: (): void => this.shelfRead.refreshMembership(),
      showReadingFailure: (title: string, message: string): void =>
        showAppReadingFailure(this.overlayHost, title, message),
      openBookRemovalDialog: (message: string, action: () => void): void =>
        openAppBookRemovalDialog(this.overlayHost, message, action),
      libraryJourney: (): ReaderLibraryJourney => this.libraryJourney,
    }), (): void => this.readingExitActions.navigationSettled());
    this.detailShelf = this.shelfMutations;

    this.shelfRead = new BookshelfReadPresentation(buildShelfReadPorts({
      bookshelfProjectionScene: (): BookshelfProjectionScene | undefined => this.bookshelfProjectionScene(),
      librarySearch: this.librarySearch,
      sourceJourney: this.sourceJourney,
      sourceSwitchPresentation: this.sourceSwitchPresentation,
      discoverPresentation: this.discoverPresentation,
      libraryJourney: (): ReaderLibraryJourney => this.libraryJourney,
      shelfRefreshed: (readGeneration?: number): void => this.noteBookshelfRefreshed(readGeneration),
      dispatchNativeLaunch: (): void => this.nativeLaunchBridge.dispatchPending(this.nativeLaunchPort()),
      traceStartupStage: (stage: string, status: string = 'event'): void => {
        ReaderStartupTrace.current()?.mark(stage, status);
      },
      beginStartupStage: (stage: string): number => ReaderStartupTrace.current()?.begin(stage) ?? -1,
      endStartupStage: (stage: string, startedAt: number, status: string): void => {
        ReaderStartupTrace.current()?.end(stage, startedAt, status);
      },
    }));

    this.readingEntryActions = new ReaderReadingEntryActions(this.navigationOwner, this.entryStartupTrace, this.readingEntryActionPorts());

    this.readingCommits = new ReadingCommitPresentation(buildReadingCommitPorts({
      navigationGeneration: (): number => this.navigationGeneration,
      mounting: (): number => this.detailShelfAdmissionMount,
      mountedOwner: (): ReaderRuntimeOwner | undefined => this.mountedRuntimeOwner,
      isCurrentRuntime: (owner: ReaderRuntimeOwner | undefined): boolean => this.isCurrentRuntime(owner),
      retired: (): boolean => this.shelfReceiptRetired,
      readingEntry: this.readingEntry,
      readingEntryActions: this.readingEntryActions,
      directoryJourney: (): ReaderDirectoryJourney => this.directoryJourney,
      sourceSwitchPresentation: this.sourceSwitchPresentation,
      refreshBookshelf: (): void => this.shelfRead.refresh(),
      consumeSystemFileOpen: (): void => this.readingExitActions.consumeSystemFile(),
      sourceDisplayName: (sourceId: string, persistedName?: string): string => this.sourceDisplayName(sourceId, persistedName),
      sourceSwitchScene: (): SourceSwitchScene => this.sourceSwitchJourney.scene(),
    }));

    this.sourceSwitchJourney = new ReaderSourceSwitchJourney(this.navigationOwner, buildSourceSwitchJourneyPorts({
      mounting: (): number => this.detailShelfAdmissionMount,
      mountedOwner: (): ReaderRuntimeOwner | undefined => this.mountedRuntimeOwner,
      currentReadingRuntime: (): ReaderRuntimeOwner | undefined => this.currentReadingRuntime(),
      retired: (): boolean => this.shelfReceiptRetired,
      readingEntry: this.readingEntry,
      readingEntryActions: this.readingEntryActions,
      readingEntryPorts: (owner: ReaderRuntimeOwner): ReadingEntryPorts => this.readingEntryPorts(owner),
      shelfRead: this.shelfRead,
      shelfMutations: this.shelfMutations,
      librarySearch: this.librarySearch,
      downloadPresentation: this.downloadPresentation,
      downloadNavigation: (): ReaderDownloadJourney => this.downloadNavigation,
      readingExitActions: (): ReaderExitActions => this.readingExitActions,
      sourceSwitchPresentation: this.sourceSwitchPresentation,
      mangaSourceSwitch: (): MangaSourceSwitchPresentation => this.mangaSourceSwitch,
      advanceNavigation: (): number => this.nextNavigationGeneration(),
      navigateTo: (route: ReaderRoute, motion?: ReaderRouteMotionKind): void =>
        this.publishNavigation(this.navigationOwner.show(route, motion)),
      bindReadingEntryReader: (): void => this.bindReadingEntryReader(),
      refreshBookshelf: (): void => this.shelfRead.refresh(),
      consumeSystemFileOpen: (): void => this.readingExitActions.consumeSystemFile(),
      sourceDisplayName: (sourceId: string, persistedName?: string): string => this.sourceDisplayName(sourceId, persistedName),
      detailFeedback: (sourceName: string, current: () => boolean): void =>
        showAppDetailSourceSwitchFeedback(this.overlayHost, sourceName, current),
    }));

    this.mangaSourceSwitch = new MangaSourceSwitchPresentation(buildMangaSourceSwitchPorts({
      ui: (): UIContext => this.getUIContext(),
      isCurrentRuntime: (owner: ReaderRuntimeOwner | undefined): boolean => this.isCurrentRuntime(owner),
      foreground: (): boolean => this.searchAppForeground,
      journeyRecoveryInputAllowed: (): boolean => this.journeyRecoveryInputAllowed(),
      transientFeedback: this.transientFeedback,
      readingEntry: this.readingEntry,
      sourceSwitchJourney: this.sourceSwitchJourney,
      sourceSwitchPresentation: this.sourceSwitchPresentation,
      refreshBookshelf: (): void => this.shelfRead.refresh(),
      consumeSystemFileOpen: (): void => this.readingExitActions.consumeSystemFile(),
      showIndexRecoveryNotice: (message: string, actionLabel?: string, action?: () => void, admitted?: () => boolean): void =>
        showAppIndexRecoveryNotice(this.overlayHost, message, actionLabel, action, admitted),
      getSourceSwitchHost: () => this.sourceSwitchJourney.host(),
      performSourceSwitchSeam: (book: ShelfBook, session?: RemoteReadingSession, chapterIndex?: number): void =>
        this.sourceSwitchJourney.commit(book, session, chapterIndex),
    }));

    this.sourceSwitchActions = readerSourceSwitchActions(
      (): SourceSwitchPresentation => this.sourceSwitchPresentation,
      (): MangaSourceSwitchPresentation => this.mangaSourceSwitch,
      (): boolean => this.readingEntry.book?.contentKind === 'manga',
      (): SourceSwitchWorkflowPorts => this.sourceSwitchJourney.workflow(),
    );

    this.directoryJourney = new ReaderDirectoryJourney(this.navigationOwner, buildDirectoryJourneyPorts({
      ui: (): UIContext => this.getUIContext(),
      mounting: (): number => this.detailShelfAdmissionMount,
      mountedOwner: (): ReaderRuntimeOwner | undefined => this.mountedRuntimeOwner,
      currentReadingRuntime: (): ReaderRuntimeOwner | undefined => this.currentReadingRuntime(),
      isCurrentRuntime: (owner: ReaderRuntimeOwner | undefined): boolean => this.isCurrentRuntime(owner),
      retired: (): boolean => this.shelfReceiptRetired,
      foreground: (): boolean => this.searchAppForeground,
      webCapturesInput: (): boolean => this.arkWebCapturesInput,
      transientFeedback: this.transientFeedback,
      readingEntry: this.readingEntry,
      shelfRead: this.shelfRead,
      shelfMutations: this.shelfMutations,
      downloadNavigation: (): ReaderDownloadJourney => this.downloadNavigation,
      sourceSwitchPresentation: this.sourceSwitchPresentation,
      mangaSourceSwitch: this.mangaSourceSwitch,
      advanceNavigation: (): number => this.nextNavigationGeneration(),
      publishNavigation: (snapshot: ReaderNavigationSnapshot): void => this.publishNavigation(snapshot),
      bindReadingEntryReader: (): void => this.bindReadingEntryReader(),
      confirmDirectoryCacheClear: (title: string, message: string, accept: () => void, current: () => boolean): void =>
        confirmAppDirectoryCacheClear(this.overlayHost, title, message, accept, current),
      showOfflineDownloadFeedback: (message: string): void => this.showOfflineDownloadFeedback(message),
      openReading: (chapterIndex: number, proof?: ReaderDirectoryTargetProof, bookmark?: ReaderBookmarkAnchorRequest): void => {
        this.readingEntryActions.openReading(chapterIndex, proof, 'detail', bookmark);
      },
      requestReadingExit: (): void => this.readingExitActions.requestExit(),
      requestReaderBookInfo: (afterOpen?: () => void): void => this.readingExitActions.requestBookInfo(afterOpen),
    }));

    this.libraryJourney = new ReaderLibraryJourney(this.navigationOwner, buildLibraryJourneyPorts({
      ui: (): UIContext => this.getUIContext(),
      mounting: (): number => this.detailShelfAdmissionMount,
      instanceIdentity: this.instanceIdentity,
      mountedOwner: (): ReaderRuntimeOwner | undefined => this.mountedRuntimeOwner,
      currentReadingRuntime: (): ReaderRuntimeOwner | undefined => this.currentReadingRuntime(),
      isCurrentRuntime: (owner: ReaderRuntimeOwner | undefined): boolean => this.isCurrentRuntime(owner),
      retired: (): boolean => this.shelfReceiptRetired,
      foreground: (): boolean => this.searchAppForeground,
      webCapturesInput: (): boolean => this.arkWebCapturesInput,
      bookshelfContentAcceptsInput: (): boolean => this.bookshelfContentAcceptsInput(),
      transientFeedback: this.transientFeedback,
      bookshelfHost: this.bookshelfHost,
      shelfManagement: this.shelfManagement,
      shelfRead: this.shelfRead,
      shelfMutations: this.shelfMutations,
      librarySearch: this.librarySearch,
      libraryAcquisition: this.libraryAcquisition,
      readingEntry: this.readingEntry,
      readingEntryActions: this.readingEntryActions,
      checkBookshelfCatalog: (books: ShelfBook[], automatic: boolean): void => this.checkBookshelfCatalog(books, automatic),
      preparePersistedShelfBooks: (): void => this.preparePersistedShelfBooks(),
      traceStartupStage: (stage: string, status: string = 'event'): void => {
        ReaderStartupTrace.current()?.mark(stage, status);
      },
      sourceDisplayName: (sourceId: string): string => this.sourceDisplayName(sourceId),
      showReadingFailure: (title: string, message: string): void =>
        showAppReadingFailure(this.overlayHost, title, message),
      advanceNavigation: (publish: boolean = true): number => this.nextNavigationGeneration(publish),
      publishNavigation: (snapshot: ReaderNavigationSnapshot): void => this.publishNavigation(snapshot),
      refreshSearchShelfMembership: (): void => this.shelfRead.refreshMembership(),
      refreshBookshelf: (): void => this.shelfRead.refresh(),
      openDiscover: (returningFromDetail?: boolean, motion?: 'tab'): void => this.openDiscover(returningFromDetail, motion),
      onBackPress: (): boolean => this.onBackPress(),
    }));

    this.settingsNavigation = new ReaderSettingsJourney(this.navigationOwner, buildSettingsNavigationPorts({
      mounting: (): number => this.detailShelfAdmissionMount,
      instanceIdentity: this.instanceIdentity,
      mountedOwner: (): ReaderRuntimeOwner | undefined => this.mountedRuntimeOwner,
      isCurrentRuntime: (owner: ReaderRuntimeOwner | undefined): boolean => this.isCurrentRuntime(owner),
      retired: (): boolean => this.shelfReceiptRetired,
      rulesManagementInputAllowed: (): boolean => this.rulesManagementInputAllowed(),
      settingsPresentation: this.settingsPresentation,
      rulesPresentation: this.rulesPresentation,
      readingEntryActions: this.readingEntryActions,
      readingEntry: this.readingEntry,
      libraryJourney: this.libraryJourney,
      advanceNavigation: (publish: boolean = true, preserveActiveReading: boolean = false): number =>
        this.nextNavigationGeneration(publish, preserveActiveReading),
      publishNavigation: (snapshot: ReaderNavigationSnapshot): void => this.publishNavigation(snapshot),
    }));

    this.sourceNavigation = new ReaderSourceJourney(this.navigationOwner, buildSourceNavigationPorts({
      mounting: (): number => this.detailShelfAdmissionMount,
      instanceIdentity: this.instanceIdentity,
      mountedOwner: (): ReaderRuntimeOwner | undefined => this.mountedRuntimeOwner,
      currentReadingRuntime: (): ReaderRuntimeOwner | undefined => this.currentReadingRuntime(),
      isCurrentRuntime: (owner: ReaderRuntimeOwner | undefined): boolean => this.isCurrentRuntime(owner),
      retired: (): boolean => this.shelfReceiptRetired,
      foreground: (): boolean => this.searchAppForeground,
      webCapturesInput: (): boolean => this.arkWebCapturesInput,
      sourceJourney: this.sourceJourney,
      readingEntry: this.readingEntry,
      librarySearch: this.librarySearch,
      libraryAcquisition: this.libraryAcquisition,
      settingsNavigation: this.settingsNavigation,
      advanceNavigation: (publish: boolean = true): number => this.nextNavigationGeneration(publish),
      publishNavigation: (snapshot: ReaderNavigationSnapshot): void => this.publishNavigation(snapshot),
      refreshSearchShelfMembership: (): void => this.shelfRead.refreshMembership(),
    }));

    this.downloadNavigation = new ReaderDownloadJourney(this.navigationOwner, buildDownloadNavigationPorts({
      mounting: (): number => this.detailShelfAdmissionMount,
      instanceIdentity: this.instanceIdentity,
      currentReadingRuntime: (): ReaderRuntimeOwner | undefined => this.currentReadingRuntime(),
      foreground: (): boolean => this.searchAppForeground,
      webCapturesInput: (): boolean => this.arkWebCapturesInput,
      downloadPresentation: this.downloadPresentation,
      readingEntry: this.readingEntry,
      readingEntryActions: this.readingEntryActions,
      readingExitActions: (): ReaderExitActions => this.readingExitActions,
      shelfRead: this.shelfRead,
      libraryJourney: this.libraryJourney,
      settingsNavigation: this.settingsNavigation,
      advanceNavigation: (publish: boolean = true, preserveActiveReading: boolean = false): number =>
        this.nextNavigationGeneration(publish, preserveActiveReading),
      publishNavigation: (snapshot: ReaderNavigationSnapshot): void => this.publishNavigation(snapshot),
      openFullDirectory: (): void => { this.directoryJourney.open('detail'); },
      openReaderControlDirectory: (): void => {
        const opened = this.directoryJourney.open('readerControl');
        if (!opened && this.readingEntry.sessionActive && this.readingEntry.toc.length === 0 &&
          this.readingEntry.book !== undefined) {
          const targetSourceId = this.readingEntry.book.sourceId;
          const targetBookId = this.readingEntry.book.bookId;
          this.readingEntry.deferDirectoryUntilTocReady(targetSourceId, targetBookId, (): void => {
            this.directoryJourney.open('readerControl');
          }, (): void => {});
        }
      },
      showOfflineDownloadFeedback: (message: string): void => this.showOfflineDownloadFeedback(message),
    }));

    this.readingExitActions = new ReaderExitActions(this.navigationOwner, buildReadingExitActionPorts({
      ui: (): UIContext => this.getUIContext(),
      route: (): ReaderRoute => this.route,
      mounting: (): number => this.detailShelfAdmissionMount,
      currentReadingRuntime: (): ReaderRuntimeOwner | undefined => this.currentReadingRuntime(),
      foreground: (): boolean => this.searchAppForeground,
      webCapturesInput: (): boolean => this.arkWebCapturesInput,
      transientFeedback: this.transientFeedback,
      readingEntry: this.readingEntry,
      readingEntryActions: this.readingEntryActions,
      shelfRead: this.shelfRead,
      shelfMutations: this.shelfMutations,
      libraryJourney: this.libraryJourney,
      settingsNavigation: this.settingsNavigation,
      downloadNavigation: this.downloadNavigation,
      sourceSwitchPresentation: this.sourceSwitchPresentation,
      advanceNavigation: (): number => this.nextNavigationGeneration(),
      publishNavigation: (snapshot: ReaderNavigationSnapshot): void => this.publishNavigation(snapshot),
      bindReadingEntryReader: (): void => this.bindReadingEntryReader(),
      refreshBookshelf: (): void => this.shelfRead.refresh(),
      showOfflineDownloadFeedback: (message: string): void => this.showOfflineDownloadFeedback(message),
      hydrateMangaPositions: (books: MangaPositionCandidate[]): void =>
        hydrateAppMangaPositions(this.mangaPositionHost(), this.mangaPositions, books),
      retireSourceSwitchPresentation: (): void => this.sourceSwitchJourney.retire(),
      dismissJsonImport: (): void => this.jsonImportPresentation.dismiss(),
      openShelfBook: (selection: ShelfBook): void => { this.readingEntryActions.resumeShelf(selection); },
      resolveReaderSourceSwitchTransaction: (sourceId: string, bookId: string): Promise<string | undefined> =>
        this.sourceSwitchPresentation.resolveReaderTransaction({ sourceId, bookId }, this.sourceSwitchJourney.workflow()),
    }));

    this.overlayHost = this.overlayDialogHost();
    this.cachedDetailScenePorts = buildDetailScenePorts({
      mounting: (): number => this.detailShelfAdmissionMount,
      mountedOwner: (): ReaderRuntimeOwner | undefined => this.mountedRuntimeOwner,
      currentReadingRuntime: (): ReaderRuntimeOwner | undefined => this.currentReadingRuntime(),
      isCurrentRuntime: (owner: ReaderRuntimeOwner | undefined): boolean => this.isCurrentRuntime(owner),
      detailOwnsRoute: (): boolean => this.detailOwnsRoute(),
      isCurrentDetailPresentation: (identity: string, owner: ReaderRuntimeOwner | undefined): boolean =>
        this.isCurrentDetailPresentation(identity, owner),
      detailShelf: this.detailShelf,
      readingEntry: this.readingEntry,
      shelfRead: this.shelfRead,
      downloadNavigation: this.downloadNavigation,
      openReading: (chapterIndex?: number): void => { this.readingEntryActions.openReading(chapterIndex); },
      openFullDirectory: (): void => { this.directoryJourney.open('detail'); },
      openDetailSourceSwitch: (focusId?: string): void => this.openDetailSourceSwitch(focusId),
      openCurrentDetailGroup: (identity: string, focusId?: string): Promise<void> =>
        openAppCurrentDetailGroup(this.overlayHost, identity, focusId),
      registerDetailMoreBack: (handler: (() => boolean) | undefined, identity: string): void => {
        const hadAny = this.detailMoreBackStack.hasAny();
        this.detailMoreBackStack.set(identity, handler);
        if (this.detailMoreBackStack.hasAny() !== hadAny) this.ports.onDetailBackChanged?.();
      },
      openSourceManagement: (): void => this.sourceNavigation.openManagement(),
      refreshBookshelf: (): void => this.shelfRead.refresh(),
      onBackPress: (): boolean => this.onBackPress(),
    });
    this.cachedRetainedReaderPorts = buildRetainedReaderPorts(this.readingPortHost());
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
      currentReaderPresentationIdentity: (): string => this.readingEntry.readerPresentationIdentity(),
      transientFeedback: this.transientFeedback,
      nativeAlertOwner: this.nativeAlertOwner,
      detailShelf: this.detailShelf,
      shelfRead: this.shelfRead,
      shelfGroupPresentation: this.shelfGroupPresentation,
      bookRemovalConfirmation: this.bookRemovalConfirmation,
      readingEntry: this.readingEntry,
      refreshBookshelf: (): void => this.shelfRead.refresh(),
      groupBlocked: (): boolean => this.appModalBlocksBookshelfGroup(),
      isDetailDirectoryRoute: (): boolean => this.isDetailDirectoryRoute(),
    };
  }

  private appModalBlocksBookshelfGroup(): boolean {
    return this.bookRemovalConfirmation.isOpen() ||
      this.jsonImportPresentation.opening !== undefined ||
      this.shelfMutations.snapshot.importPresentation !== undefined ||
      this.sourceSwitchPresentation.isSurfacePresented() ||
      this.mangaSourceSwitch.selectionVisible;
  }

  private readingPortHost(): RetainedReaderPortHost {
    return {
      route: (): ReaderRoute => this.route,
      navigationGeneration: (): number => this.navigationGeneration,
      mounting: (): number => this.detailShelfAdmissionMount,
      currentReadingRuntime: (): ReaderRuntimeOwner | undefined => this.currentReadingRuntime(),
      foreground: (): boolean => this.searchAppForeground,
      readerContentInputCurrent: (readerIdentity: string): boolean => this.readerContentInputCurrent(readerIdentity),
      currentReaderPresentationIdentity: (): string => this.readingEntry.readerPresentationIdentity(),
      isDirectoryOpeningCurrent: (opening: number, target: DirectoryReturnTarget): boolean =>
        this.directoryJourney.isOpeningCurrent(opening, target),
      transientFeedback: this.transientFeedback,
      readingEntry: this.readingEntry,
      readingEntryActions: this.readingEntryActions,
      confirmChapterPay: (title, kind, current): Promise<boolean> => this.confirmChapterPay(title, kind, current),
      downloadNavigation: this.downloadNavigation,
      directoryJourney: this.directoryJourney,
      sourceSwitchPresentation: this.sourceSwitchPresentation,
      mangaSourceSwitch: this.mangaSourceSwitch,
      sourceSwitchActions: this.sourceSwitchActions,
      mangaSourceLogin: this.mangaSourceLogin,
      requestReaderBookInfo: (afterOpen?: () => void): void => this.readingExitActions.requestBookInfo(afterOpen),
      openRulesManagement: (): void => this.settingsNavigation.presentRulesFromReader(),
      resolveReaderSourceSwitchTransaction: (sourceId: string, bookId: string): Promise<string | undefined> =>
        this.sourceSwitchPresentation.resolveReaderTransaction({ sourceId, bookId }, this.sourceSwitchJourney.workflow()),
      requestShelfMutation: (): void => {
        const book = this.readingEntry.book;
        if (this.readingEntry.sessionActive && !this.readingEntry.inBookshelf &&
          book !== undefined && book.sourceId !== 'local') {
          this.addCurrentReadingBookToShelfInPlace();
          return;
        }
        this.inPlaceShelfMembershipIdentity = '';
        this.inPlaceShelfMembershipBaseGeneration = '';
        this.readingExitActions.requestShelfMutation((): void => this.detailShelf.request(this.detailShelf.identity()));
      },
      openCurrentReaderGroup: (focusId?: string): Promise<void> =>
        openAppCurrentReaderGroup(this.overlayHost, focusId),
      attachReadingExitRequest: (request, identity, current, mangaGeneration): (() => void) | undefined =>
        this.readingExitActions.attach(request, identity, current, mangaGeneration),
      onReaderExited: (identity: string): void => this.readingExitActions.accepted(identity),
      cancelReaderExitDestination: (identity: string): void => {
        this.readingExitActions.cancel(identity);
        this.nativeLaunchBridge.clearExitRequest();
      },
      registerDirectoryBackBridge: (target: DirectoryReturnTarget, opening: number,
        handler: (() => boolean) | undefined, identity: string): void =>
        this.directoryJourney.registerBack(target, opening, handler, identity),
      openReaderControlDirectory: (): void => { this.directoryJourney.open('readerControl'); },
      closeDirectory: (): void => this.directoryJourney.close(),
      openSourceSwitch: (focusId?: string): void => this.openSourceSwitch(focusId),
      directoryNavigationPorts: () => this.directoryJourney.navigationPorts(),
    };
  }

  private extensionOpeningHost(): ExtensionOpeningPortHost {
    return {
      route: (): ReaderRoute => this.route,
      navigationGeneration: (): number => this.navigationGeneration,
      mounting: (): number => this.detailShelfAdmissionMount,
      mountedOwner: (): ReaderRuntimeOwner | undefined => this.mountedRuntimeOwner,
      isCurrentRuntime: (owner: ReaderRuntimeOwner | undefined): boolean => this.isCurrentRuntime(owner),
      retired: (): boolean => this.shelfReceiptRetired,
      readingEntry: this.readingEntry,
      advanceNavigation: (): number => this.nextNavigationGeneration(),
      navigateTo: (route: ReaderRoute, motion?: ReaderRouteMotionKind): void =>
        this.publishNavigation(this.navigationOwner.show(route, motion)),
    };
  }

  private sourceSwitchFocusHost(): SourceSwitchFocusHost {
    return {
      ui: (): UIContext => this.getUIContext(),
      route: (): ReaderRoute => this.route,
      navigationGeneration: (): number => this.navigationGeneration,
      mounting: (): number => this.detailShelfAdmissionMount,
      currentReadingRuntime: (): ReaderRuntimeOwner | undefined => this.currentReadingRuntime(),
      isCurrentRuntime: (owner: ReaderRuntimeOwner | undefined): boolean => this.isCurrentRuntime(owner),
      retired: (): boolean => this.shelfReceiptRetired,
      foreground: (): boolean => this.searchAppForeground,
      webCapturesInput: (): boolean => this.arkWebCapturesInput,
      readingEntry: this.readingEntry,
      sourceSwitchPresentation: this.sourceSwitchPresentation,
      mangaSourceSwitch: this.mangaSourceSwitch,
      bookRemovalConfirmation: this.bookRemovalConfirmation,
      jsonImportPresentation: this.jsonImportPresentation,
    };
  }

  private mangaPositionHost(): MangaPositionHydrationHost {
    return {
      route: (): ReaderRoute => this.route,
      navigationGeneration: (): number => this.navigationGeneration,
      mounting: (): number => this.detailShelfAdmissionMount,
      readingEntry: this.readingEntry,
      shelfRead: this.shelfRead,
      libraryAcquisition: this.libraryAcquisition,
      sourceSwitchPresentation: this.sourceSwitchPresentation,
      mangaSourceSwitch: this.mangaSourceSwitch,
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
    this.syncNativeReading(this.readingEntry.book, this.readingEntry.directoryCurrentChapterIndex);
    if (!this.readingEntry.sessionActive) {
      this.nativeLaunchBridge.dispatchPending(this.nativeLaunchPort());
    }
  }

  private syncNativeReading(book: ReadingBookDetail | undefined, chapterIndex: number): void {
    const route = this.route === 'directory' && this.readingEntry.sessionActive ? 'reading' : this.route;
    this.nativeLaunchBridge.syncActiveReading(route, book, chapterIndex);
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

  nextArkWebMountToken(): string {
    return `arkweb-host:${this.instanceIdentity}:${++this.arkWebMountSequence}`;
  }

  bindWebBack(handler: (() => boolean) | undefined, token: string): void {
    this.arkWebBackStack.set(token, handler);
  }

  retireDetailBack(): void {
    const hadAny = this.detailMoreBackStack.hasAny();
    this.detailMoreBackStack.clear();
    if (hadAny) this.ports.onDetailBackChanged?.();
  }

  hasDetailBack(): boolean { return this.detailMoreBackStack.hasAny(); }
  navigationSettled(): void {
    this.readingExitActions.navigationSettled();
    this.nativeLaunchBridge.dispatchPending(this.nativeLaunchPort());
  }
  refreshDetailDirectoryPosition(): void { this.directoryJourney.refreshDetailPosition(); }

  private mountPresentations(owner: ReaderRuntimeOwner): void {
    this.libraryAcquisition.mount(owner, {
      ownsRuntime: (owner: ReaderRuntimeOwner): boolean => this.isCurrentRuntime(owner),
      detailBook: (): ReadingBookDetail | undefined => this.readingEntry.book,
      refreshShelf: (): void => this.shelfRead.refresh(),
      refreshMembership: (): void => this.shelfRead.refreshMembership(),
      refreshDetail: (): void => { void this.readingEntryActions.refreshDetailAcquisition(); },
    });
    this.librarySearch.model.verification = {
      enabled: (): boolean => ReaderUIVerificationProbe.enabled(),
      emit: (kind: string, channel: ReaderUIVerificationChannel, payload: Object): void =>
        ReaderUIVerificationProbe.emit(kind, channel, payload),
    };
    this.librarySearch.mount();
    this.shelfMutations.mount(owner);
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
    this.shelfRead.refresh();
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
    this.arkWebBackStack.clear();
    this.detailMoreBackStack.clear();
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
    this.jsonImportPresentation.dismiss();
    this.shelfRead.retire();
    this.shelfMutations.detach();
    this.readingEntry.clearExitRequest();
    // The library binding already retires this root's preparation scope.
    this.readingEntry.retire(false);
    this.sourceSwitchJourney.retire();
    this.librarySearch.dispose();
    this.librarySearch.model.verification = undefined;
    this.mountedRuntimeOwner = undefined;
  }

  onBackPress(): boolean {
    if (this.currentReadingRuntime() === undefined) return false;
    return this.navigationOwner.dispatchBack({
      wideSettings: this.ports.wideSettings(),
      nativeSurface: (): boolean => this.arkWebBackStack.consume() ||
        (this.route === 'detail' && this.detailMoreBackStack.consume()),
      mangaSelection: this.mangaSourceSwitch.selectionVisible ? (): void => this.mangaSourceSwitch.backFromSelection() : undefined,
      bookRemoval: this.bookRemovalConfirmation.isOpen() ? (): void => { this.bookRemovalConfirmation.dismiss(); } : undefined,
      jsonImport: this.jsonImportPresentation.opening !== undefined ? (): void => this.jsonImportPresentation.dismiss() : undefined,
      sourceSwitch: this.sourceSwitchPresentation.isSurfacePresented() ? this.sourceSwitchActions.back : undefined,
      bookshelfImport: this.route === 'bookshelf' && this.shelfMutations.snapshot.importPresentation !== undefined ?
        (): void => this.shelfMutations.closeImport() : undefined,
      bookshelfGroup: (): boolean => this.shelfGroupPresentation.back(),
      temporaryOwner: (): ReaderRuntimeOwner | undefined => this.currentReadingRuntime(),
      onTemporaryFailure: (error: Error): void => {
        try { hilog.error(DOMAIN, 'Reader', 'Temporary surface Back failed: %{private}s', errorMessageOf(error)); } catch (_) { /* hilog itself failing must not break the temporary-surface Back path. */ }
      },
      exitAdmission: (): boolean => this.ports.detailPopping(),
      shelfPreparation: this.readingEntryActions.shelfPreparing ? (): void => this.readingExitActions.cancelShelfPreparation() : undefined,
      destination: (target): void => dispatchAppBackDestination({
        wideSettings: (): boolean => this.ports.wideSettings(),
        libraryJourney: this.libraryJourney,
        settingsNavigation: this.settingsNavigation,
        sourceNavigation: this.sourceNavigation,
        downloadNavigation: this.downloadNavigation,
        setSettingsSection: (section): void => this.publishNavigation(this.navigationOwner.setSettingsSection(section)),
        closeDirectory: (): void => this.directoryJourney.close(),
        requestReadingExit: (): void => this.readingExitActions.requestExit(),
        handleDetailBack: (): void => this.handleDetailBack(),
      }, target),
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

  private readingEntryActionPorts(): ReaderReadingEntryActionPorts {
    return {
      runtime: (): ReaderRuntimeOwner | undefined => this.currentReadingRuntime(),
      mounting: (): number => this.detailShelfAdmissionMount,
      entry: (): ReadingEntryPresentation => this.readingEntry,
      search: (): LibrarySearchPresentation => this.librarySearch,
      sourceSwitch: (): SourceSwitchPresentation => this.sourceSwitchPresentation,
      shelfBooks: (): ShelfBook[] => this.shelfRead.snapshot.books,
      removalPending: (): boolean => this.shelfMutations.snapshot.removalKey.length > 0,
      advance: (publish: boolean = true): number => this.nextNavigationGeneration(publish),
      show: (route: ReaderRoute, motion?: 'pop'): void => this.publishNavigation(this.navigationOwner.show(route, motion)),
      bindReader: (): void => this.bindReadingEntryReader(),
      restoreReaderReturn: (context: ReaderReturnContext | undefined): boolean => this.downloadNavigation.restoreReaderReturn(context),
      entryPorts: (owner: ReaderRuntimeOwner): ReadingEntryPorts => this.readingEntryPorts(owner),
      sourceName: (sourceId: string, name?: string): string => this.sourceDisplayName(sourceId, name),
      detailReadAllowed: (): boolean => this.journeyRecoveryInputAllowed(),
      failure: (title: string, message: string): void => showAppReadingFailure(this.overlayHost, title, message),
      afterOpening: (project: () => void): void => project(),
      postFrame: (action: () => void): void => this.getUIContext().postFrameCallback(new AppRouteFrameCallback(action)),
      refreshNearEnd: (session: RemoteReadingSession, chapterIndex: number): void => this.readingCommits.refreshNearEnd(session, chapterIndex),
      requestDownloadChapterSwitch: (run: () => boolean, canAdmit?: () => boolean): boolean =>
        this.readingExitActions.requestDownloadChapterSwitch(run, canAdmit),
    };
  }

  private handleDetailBack(): void {
    this.navigationOwner.backFromDetail(this.readingEntry.currentExitLease(), (): void => this.libraryJourney.returnFromDetail());
  }

  bookshelfScenePorts(owner: ReaderRuntimeOwner | undefined, mounting: number): BookshelfScenePorts {
    return buildBookshelfScenePorts({
      route: (): ReaderRoute => this.route,
      navigationGeneration: (): number => this.navigationGeneration,
      mounting: (): number => this.detailShelfAdmissionMount,
      mountedOwner: (): ReaderRuntimeOwner | undefined => this.mountedRuntimeOwner,
      isCurrentRuntime: (ownerArg: ReaderRuntimeOwner | undefined): boolean => this.isCurrentRuntime(ownerArg),
      retired: (): boolean => this.shelfReceiptRetired,
      isCurrentBookshelfPresentation: (generation: number, ownerArg: ReaderRuntimeOwner | undefined, mountingArg: number): boolean =>
        this.libraryJourney.isCurrentBookshelf(generation, ownerArg, mountingArg),
      isInteractiveBookshelfPresentation: (generation: number, ownerArg: ReaderRuntimeOwner | undefined, mountingArg: number): boolean =>
        this.libraryJourney.isInteractiveBookshelf(generation, ownerArg, mountingArg),
      navigationOwner: this.navigationOwner,
      librarySearch: this.librarySearch,
      shelfRead: this.shelfRead,
      libraryJourney: this.libraryJourney,
      settingsNavigation: this.settingsNavigation,
      downloadNavigation: this.downloadNavigation,
      registerTemporaryBackBridge: (scope: TemporaryBackScope, generation: number, ownerArg: ReaderRuntimeOwner | undefined,
        handler: (() => boolean) | undefined, identity: string, blocksSettingsSwitch?: () => boolean): void =>
        this.registerTemporaryBackBridge(scope, generation, ownerArg, handler, identity, blocksSettingsSwitch),
      prepareVisibleReadingBooks: (books: ShelfBook[]): void => this.prepareVisibleReadingBooks(books),
      openDiscover: (returningFromDetail?: boolean, motion?: 'tab'): void => this.openDiscover(returningFromDetail, motion),
      openShelfBook: (selection: ShelfBook): void => { this.readingEntryActions.resumeShelf(selection); },
      openShelfBookInfo: (selection: ShelfBook): void => { this.readingEntryActions.openShelfEntry(selection, 'info'); },
      checkBookshelfCatalog: (books: ShelfBook[], automatic: boolean): void => this.checkBookshelfCatalog(books, automatic),
      reconcileBookshelfCatalog: (generation: number): void => this.reconcileBookshelfCatalog(generation),
    }, owner, mounting);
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
    return this.cachedDetailScenePorts;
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
      buildExtensionOpeningPorts(this.extensionOpeningHost(),
        (owner: ReaderRuntimeOwner, identity: string, current: () => boolean): void =>
          this.discoverPresentation.open(owner, identity, current, returningFromDetail)));
  }

  openSettingsDestination(destination: SettingsDestination): void {
    openAppSettingsDestination({
      sourceNavigation: this.sourceNavigation,
      settingsNavigation: this.settingsNavigation,
      downloadNavigation: this.downloadNavigation,
      openSync: (): void => this.openSync(),
      openDiscover: (returningFromDetail?: boolean, motion?: 'tab'): void => this.openDiscover(returningFromDetail, motion),
    }, destination);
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

  private isCurrentRuntime(owner: ReaderRuntimeOwner | undefined): boolean {
    return owner !== undefined && ReaderRuntimeOwner.isCurrent(owner);
  }

  canUseJsonImport(): boolean {
    return !this.shelfReceiptRetired && this.searchAppForeground && !this.arkWebCapturesInput;
  }

  private async confirmChapterPay(title: string, kind: 'text' | 'manga', current: () => boolean): Promise<boolean> {
    const lease = this.showIndexAlert('confirmation-cancelable', {
      title: chapterPayConfirmationTitle(kind),
      message: chapterPayConfirmationMessage(title, kind),
      primaryButton: { value: '取消', action: (): void => {} },
      secondaryButton: { value: '继续阅读', action: (): void => {} },
    }, (): boolean => this.searchAppForeground && current());
    return lease !== undefined && await lease.decision === 'secondary' && this.searchAppForeground && current();
  }

  showIndexAlert(spec: ReaderNativeAlertSpecId, options: ReaderNativeAlertOptions,
    isCurrent: () => boolean = (): boolean => true): ReaderNativeAlertLease | undefined {
    return showAppIndexAlert(this.overlayHost, spec, options, isCurrent);
  }

  private openSync(): void {
    this.routeCoordinator.openExtension(this.instanceIdentity, 'sync', undefined,
      buildExtensionOpeningPorts(this.extensionOpeningHost(),
        (owner: ReaderRuntimeOwner, identity: string, current: () => boolean): void =>
          this.syncPresentation.open(owner, identity, current)));
  }

  private readingEntryPorts(owner: ReaderRuntimeOwner): ReadingEntryPorts {
    const generation = this.navigationGeneration, mounting = this.detailShelfAdmissionMount;
    return {
      current: (): boolean => !this.shelfReceiptRetired && this.libraryAcquisition.currentOwner() === owner &&
        generation === this.navigationGeneration && mounting === this.detailShelfAdmissionMount,
      afterDetailLayout: (): Promise<void> => new Promise<void>((resolve): void => {
        const context = this.getUIContext();
        context.postFrameCallback(new ReaderPostLayoutFrame(context, (): void => resolve()));
      }),
      projectionVisible: (): boolean => this.route === 'detail' && !this.readingEntry.sessionActive && !this.sourceSwitchPresentation.isSurfacePresented(),
      membership: () => {
        const base = this.detailShelf.readingMembership();
        if (this.inPlaceShelfMembershipIdentity.length === 0) return base;
        if (!this.readingEntry.sessionActive ||
          this.inPlaceShelfMembershipIdentity !== this.readingEntry.readerPresentationIdentity() ||
          base.generation !== this.inPlaceShelfMembershipBaseGeneration) {
          this.inPlaceShelfMembershipIdentity = '';
          this.inPlaceShelfMembershipBaseGeneration = '';
          return base;
        }
        if (base.blocked) return base;
        return {
          generation: `${base.generation}:inPlace:${this.inPlaceShelfMembershipRevision}`,
          blocked: base.blocked,
          value: true,
        };
      },
      confirmChapterPay: (title, kind, current): Promise<boolean> => this.confirmChapterPay(title, kind, current),
      cacheDecision: (error: RemoteChapterCacheRefreshError, current: () => boolean): Promise<boolean> =>
        chooseAppCachedChapterRefresh({
          ui: (): UIContext => this.getUIContext(),
          currentReadingRuntime: (): ReaderRuntimeOwner | undefined => this.currentReadingRuntime(),
          journeyRecoveryInputAllowed: (): boolean => this.journeyRecoveryInputAllowed(),
          transientFeedback: this.transientFeedback,
          readingEntry: this.readingEntry,
          showIndexRecoveryNotice: (message: string, actionLabel?: string, action?: () => void, admitted?: () => boolean): void =>
            showAppIndexRecoveryNotice(this.overlayHost, message, actionLabel, action, admitted),
        }, error, current),
      notice: (title: string, message: string): void => showAppReadingFailure(this.overlayHost, title, message),
      refreshShelf: (): void => this.shelfRead.refresh(),
    };
  }

  private refreshBookshelfAfterAdd(owner: ReaderRuntimeOwner): void {
    if (!this.isCurrentRuntime(owner)) return;
    this.shelfRead.refresh();
    this.shelfRead.refreshMembership();
  }

  private markInPlaceShelfAdded(identity: string): void {
    this.inPlaceShelfMembershipBaseGeneration = this.detailShelf.readingMembership().generation;
    this.inPlaceShelfMembershipIdentity = identity;
    this.inPlaceShelfMembershipRevision += 1;
    this.readingEntry.inBookshelf = true;
  }

  private addCurrentReadingBookToShelfInPlace(): void {
    const owner = this.currentReadingRuntime();
    const book = this.readingEntry.book;
    if (owner === undefined || book === undefined || book.sourceId === 'local' ||
      !this.readingEntry.sessionActive || this.readingEntry.inBookshelf) return;
    const key = `${book.sourceId}\u0000${book.bookId}`;
    if (this.inPlaceShelfAddKey === key) return;
    this.inPlaceShelfAddKey = key;
    const sourceId = book.sourceId;
    const bookId = book.bookId;
    const identity = this.readingEntry.readerPresentationIdentity();
    const session = this.readingEntry.session?.identity.sourceId === sourceId &&
      this.readingEntry.session.identity.bookId === bookId ? this.readingEntry.session : undefined;
    const metadata = session?.book ?? book;
    const current = (): boolean => this.isCurrentRuntime(owner) && !this.shelfReceiptRetired &&
      this.readingEntry.sessionActive &&
      this.readingEntry.readerPresentationIdentity() === identity &&
      this.readingEntry.book?.sourceId === sourceId && this.readingEntry.book?.bookId === bookId;
    void new ReaderCoreGateway(owner).upsertBook({
      sourceId,
      bookId,
      title: metadata.title,
      author: metadata.author,
      coverUrl: metadata.coverUrl,
      intro: metadata.intro,
      kind: metadata.kind,
      lastChapter: metadata.lastChapter,
    }).then((): void => {
      this.refreshBookshelfAfterAdd(owner);
      if (!current()) return;
      this.markInPlaceShelfAdded(identity);
      this.transientFeedback.show((): Object => this.getUIContext(),
        { message: '已加入书架', key: 'reader-shelf-add' },
        (): boolean => this.searchAppForeground && current());
    }).catch((error: Object): void => {
      const duplicate = error instanceof ReaderCoreRequestError && error.event.error.code === 'BOOK_ALREADY_ON_SHELF';
      if (duplicate) this.refreshBookshelfAfterAdd(owner);
      if (!current()) return;
      if (duplicate) {
        this.markInPlaceShelfAdded(identity);
        this.transientFeedback.show((): Object => this.getUIContext(),
          { message: '这本书已在书架中', key: 'reader-shelf-add' },
          (): boolean => this.searchAppForeground && current());
        return;
      }
      this.transientFeedback.show((): Object => this.getUIContext(),
        { message: `加入书架未完成：${errorMessageOf(error)}`, tone: 'error', key: 'reader-shelf-add' },
        (): boolean => this.searchAppForeground && current());
    }).finally((): void => {
      if (this.inPlaceShelfAddKey === key) this.inPlaceShelfAddKey = '';
    });
  }

  private bindReadingEntryReader(): void {
    const owner = this.currentReadingRuntime();
    if (owner === undefined) return;
    const book = this.readingEntry.book;
    const sourceHost = this.sourceSwitchJourney.host();
    const pendingPreview = this.readingEntry.requestedChapterIndex === undefined && book !== undefined
      ? sourceHost?.peekPendingPreviewTarget(book.sourceId, book.bookId)
      : undefined;
    // ReadingEntryLifecycle.openRemote clears toc synchronously while awaiting
    // validatedSession; SourceSwitchHost already matched chapterIndex against
    // that exact session's entries, so do not gate on isKnownChapter here.
    const matchedChapterIndex = pendingPreview?.kind === 'matched' &&
      pendingPreview.chapterIndex !== undefined &&
      Number.isSafeInteger(pendingPreview.chapterIndex) && pendingPreview.chapterIndex >= 0
      ? pendingPreview.chapterIndex
      : undefined;
    if (matchedChapterIndex !== undefined && book !== undefined) {
      sourceHost?.consumePendingPreviewTarget(book.sourceId, book.bookId);
      if (this.readingEntry.contentKind === 'manga') {
        this.readingEntry.requestMangaChapterBeginning(matchedChapterIndex);
      } else {
        this.readingEntry.requestedChapterIndex = matchedChapterIndex;
      }
    }
    this.readingEntry.bindReader(owner, this.readingEntryPorts(owner));
    if (matchedChapterIndex !== undefined &&
      this.readingEntry.requestedChapterIndex === matchedChapterIndex) {
      const identity = this.readingEntry.readerPresentationIdentity();
      this.transientFeedback.show((): Object => this.getUIContext(),
        { message: '已从目标书源的本章开头继续', key: 'preview-switch-chapter' },
        (): boolean => this.searchAppForeground && this.readingEntry.readerPresentationIdentity() === identity);
    } else if ((pendingPreview?.kind === 'ambiguous' || pendingPreview?.kind === 'unmatched') && book !== undefined) {
      const identity = this.readingEntry.readerPresentationIdentity();
      const targetSourceId = book.sourceId;
      const targetBookId = book.bookId;
      this.transientFeedback.show((): Object => this.getUIContext(),
        {
          message: pendingPreview.kind === 'ambiguous'
            ? '目标书源存在多个同名章节，请在目录中选择'
            : '未找到对应章节，请在目录中选择',
          key: 'preview-switch-chapter',
        },
        (): boolean => this.searchAppForeground && this.readingEntry.readerPresentationIdentity() === identity);
      const opened = this.directoryJourney.open('readerControl', {
        sourceId: targetSourceId,
        bookId: targetBookId,
        settle: (): void => { sourceHost?.consumePendingPreviewTarget(targetSourceId, targetBookId); },
      });
      if (!opened) {
        if (this.readingEntry.sessionActive && this.readingEntry.toc.length === 0) {
          this.readingEntry.deferDirectoryUntilTocReady(targetSourceId, targetBookId, (): void => {
            const retryOpened = this.directoryJourney.open('readerControl', {
              sourceId: targetSourceId,
              bookId: targetBookId,
              settle: (): void => { sourceHost?.consumePendingPreviewTarget(targetSourceId, targetBookId); },
            });
            if (!retryOpened) {
              sourceHost?.consumePendingPreviewTarget(targetSourceId, targetBookId);
            }
          }, (): void => {
            sourceHost?.consumePendingPreviewTarget(targetSourceId, targetBookId);
          });
        } else {
          sourceHost?.consumePendingPreviewTarget(targetSourceId, targetBookId);
        }
      }
    }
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

  private prepareVisibleReadingBooks(books: ShelfBook[]): void {
    hydrateAppMangaPositions(this.mangaPositionHost(), this.mangaPositions, books);
    this.readingEntry.prepareShelf((): ReadingShelfPreparationScene => this.readingShelfPreparationScene(), books);
  }

  showOfflineDownloadFeedback(message: string): void {
    showAppOfflineDownloadFeedback(this.overlayHost, message);
  }

  showBookshelfFeedback(message: string, current: () => boolean): void {
    showAppBookshelfFeedback(this.overlayHost, message, current);
  }

  retainedReaderPorts(): RetainedReaderScenePorts {
    return this.cachedRetainedReaderPorts;
  }

  private openSourceSwitch(focusId: string = ''): void {
    this.sourceSwitchJourney.openReader();
    bindAppSourceSwitchFocus(this.sourceSwitchFocusHost(), focusId);
  }

  openDetailSourceSwitch(focusId: string = ''): void {
    this.sourceSwitchJourney.openDetail();
    bindAppSourceSwitchFocus(this.sourceSwitchFocusHost(), focusId);
  }

  currentReadingRuntime(): ReaderRuntimeOwner | undefined {
    if (this.shelfReceiptRetired) return undefined;
    const owner = this.libraryAcquisition.currentOwner();
    return owner === this.mountedRuntimeOwner ? owner : undefined;
  }

  private readerContentInputCurrent(readerIdentity: string): boolean {
    return this.currentReadingRuntime() !== undefined && this.readingEntry.sessionActive &&
      readerIdentity === this.readingEntry.readerPresentationIdentity() &&
      retainedReaderRoute(this.route, this.directoryReturnTarget) === 'reading' &&
      this.searchAppForeground && !this.arkWebCapturesInput &&
      this.shelfGroupPresentation.groupIdentity.length === 0 &&
      !this.sourceSwitchPresentation.isSurfacePresented() && !this.mangaSourceSwitch.selectionVisible;
  }

  private reconcilePendingSourceSwitches(): Promise<void> {
    return this.sourceSwitchPresentation.inspectPending((): SourceSwitchScene => this.sourceSwitchJourney.scene(),
      (count: number): void => hilog.info(DOMAIN, 'Reader', 'Retained pending source switches: %{public}d', count),
      (error: Error): void => hilog.warn(DOMAIN, 'Reader', 'Pending source switch read failed: %{private}s', errorMessageOf(error)),
      (): void => this.shelfRead.refresh());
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
      this.libraryJourney.isCurrentBookshelf(scene.navigation, scene.owner, scene.mounting);
    const feedback = new BookshelfCatalogFeedbackProjection();
    const binding: BookshelfCatalogBinding = {
      identity: JSON.stringify([scene.instance, scene.mounting, scene.navigation]), current,
      automaticAllowed: (): boolean => this.settingsPresentation.autoCheckUpdateEnabled() &&
        !this.readingEntry.sessionActive && this.searchAppForeground,
      revision: (): string => this.shelfRead.snapshot.revision,
      filter: (): BookshelfFilter => this.shelfRead.filter(),
      readGeneration: (): number => this.shelfRead.readGeneration,
      emit: (snapshot: BookshelfCatalogSnapshot): void => {
        if (!current()) return;
        this.shelfRead.catalogSnapshot = snapshot;
        const notice = feedback.accept(snapshot);
        if (notice === undefined) return;
        this.transientFeedback.show(() => this.getUIContext(),
          { message: notice.message, key: notice.key, tone: notice.tone, duration: READER_FEEDBACK_EXTENDED_MS },
          (): boolean => this.searchAppForeground && current());
      },
      project: (shelf: BookshelfDataState, filter?: BookshelfFilter): void => {
        if (filter !== undefined && !sameBookshelfFilter(filter, this.shelfRead.filter())) return;
        this.shelfRead.invalidate();
        this.shelfRead.accept(shelf, true, true, filter);
      },
      prefetch: (session: RemoteReadingSession, live: () => boolean, canDispatch?: () => boolean): Promise<void> =>
        this.readingCommits.prefetch(session, undefined, live, scene.owner, canDispatch),
      diagnostic: (message: string): void => hilog.warn(DOMAIN, 'Reader', '%{private}s', message),
    };
    if (!owner.attach(binding)) return undefined;
    this.catalog = { owner, binding };
    return this.catalog;
  }

  private noteBookshelfRefreshed(readGeneration?: number): void {
    const active = this.currentShelfCatalog();
    if (active !== undefined) active.owner.noteShelfRefreshed(active.binding, readGeneration);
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
    if (previous.manualRunning || previous.automaticRunning || previous.reconciling) {
      this.shelfRead.catalogSnapshot = { generation: previous.generation, manualRunning: false, automaticRunning: false,
        reconciling: false, done: previous.done, total: previous.total, readbackFailed: previous.readbackFailed,
        facts: previous.facts, seeds: previous.seeds };
    }
  }

  private nextNavigationGeneration(publish: boolean = true, preserveActiveReading: boolean = false): number {
    this.transientFeedback.reset();
    this.downloadPresentation.retire();
    if (!preserveActiveReading) {
      this.readingCommits.retire();
    }
    this.settingsPresentation.retire();
    this.sourceJourney.retire();
    this.sourceSwitchJourney.retire();
    if (!preserveActiveReading) {
      this.readingEntry.retire();
    }
    this.retireShelfCatalog();
    this.shelfMutations.retireSelection();
    this.shelfManagement.retire();
    this.discoverPresentation.retire();
    this.rulesPresentation.retire();
    this.syncPresentation.retire();
    this.nativeAlertOwner.retire();
    this.readingEntryActions.retirePreparation();
    const snapshot = this.navigationOwner.advance();
    if (publish) this.publishNavigation(snapshot);
    return snapshot.generation;
  }

  private isCurrentRoute(generation: number, route: ReaderRoute): boolean {
    return generation === this.navigationGeneration && this.route === route;
  }

  private applyBookshelfState(state: BookshelfDataState): void {
    this.shelfRead.accept(state);
  }

  private nativeLaunchPort(): NativeLaunchDispatchPort {
    return {
      canDispatch: (): boolean => !this.shelfReceiptRetired && this.searchAppForeground && !this.arkWebCapturesInput &&
        this.mountedRuntimeOwner !== undefined && this.isCurrentRuntime(this.mountedRuntimeOwner) &&
        !this.readingEntryActions.shelfPreparing && !this.readingEntry.sessionActive &&
        !this.bookshelfModalVisible() && !this.bookRemovalConfirmation.isOpen() &&
        this.jsonImportPresentation.opening === undefined && !this.sourceSwitchPresentation.isSurfacePresented(),
      readingActive: (): boolean => !this.shelfReceiptRetired && this.searchAppForeground && !this.arkWebCapturesInput &&
        this.mountedRuntimeOwner !== undefined && this.isCurrentRuntime(this.mountedRuntimeOwner) &&
        this.readingEntry.sessionActive && !this.readingEntryActions.shelfPreparing &&
        !this.bookshelfModalVisible() && !this.bookRemovalConfirmation.isOpen() &&
        this.jsonImportPresentation.opening === undefined && !this.sourceSwitchPresentation.isSurfacePresented(),
      requestReadingExit: (): boolean => {
        if (!this.readingEntry.sessionActive) return false;
        this.readingExitActions.requestExit();
        return true;
      },
      shelfReady: (): boolean => this.shelfRead.snapshot.value !== undefined,
      shelfBooks: (): ShelfBook[] => this.shelfRead.snapshot.books,
      loadShelfBook: (sourceId: string, bookId: string, current: () => boolean): Promise<ShelfBook | undefined> => {
        const owner = this.mountedRuntimeOwner;
        const mounting = this.detailShelfAdmissionMount;
        const navigation = this.navigationGeneration;
        if (owner === undefined) return Promise.reject(new Error('BOOKSHELF_READ_RETIRED'));
        return new ReaderCoreGateway(owner).loadShelfBook(sourceId, bookId, (): boolean =>
          current() && this.isCurrentRuntime(owner) && mounting === this.detailShelfAdmissionMount &&
          navigation === this.navigationGeneration);
      },
      continueReadingBook: (): ShelfBook | undefined => this.shelfRead.snapshot.continueReading,
      openSearch: (): boolean => {
        if (this.route !== 'bookshelf') this.libraryJourney.returnToBookshelf();
        this.libraryJourney.openSearch('header');
        return this.route === 'search';
      },
      openImport: (): boolean => {
        if (this.shelfGroupPresentation.groupIdentity.length > 0) this.shelfGroupPresentation.retire();
        if (this.route !== 'bookshelf') this.libraryJourney.returnToBookshelf();
        return this.shelfMutations.openImport() !== undefined;
      },
      openShelfBook: (book: ShelfBook, chapterIndex?: number): boolean =>
        this.readingEntryActions.resumeShelf(book, chapterIndex),
      openRemoteContinuation: (payload: ReaderContinuationPayload): boolean => {
        return this.readingEntryActions.openRemoteDetail({
          seed: {
            sourceId: payload.sourceId,
            bookId: payload.bookId,
            detailUrl: payload.bookId,
            title: payload.bookTitle,
            author: payload.bookAuthor ?? '',
            coverUrl: '',
            intro: '',
            contentKind: payload.contentKind,
          },
          sourceName: this.sourceDisplayName(payload.sourceId),
        }, 'bookshelf', undefined, undefined, payload.chapterIndex);
      },
      notifyContinuationUnavailable: (payload: ReaderContinuationPayload,
        reason: 'localBookMissing' | 'retryableFailure'): void => {
        const retryable = reason === 'retryableFailure';
        this.transientFeedback.show((): Object => this.getUIContext(),
          { message: retryable ? `暂时无法接续《${payload.bookTitle}》` :
            `《${payload.bookTitle}》不在本机书架中，请先导入本地书籍后继续阅读`,
            tone: 'error', key: `continuation-${reason}`, action: retryable ? {
              label: '重试',
              onAction: (): void => {
                if (ReaderContinuationState.peekIncoming() === payload) {
                  this.nativeLaunchBridge.dispatchPending(this.nativeLaunchPort());
                }
              },
            } : undefined },
          (): boolean => this.searchAppForeground && ReaderContinuationState.peekIncoming() === payload);
      },
    };
  }
}
