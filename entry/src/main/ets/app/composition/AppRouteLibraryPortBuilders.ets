import { FrameCallback } from '@kit.ArkUI';
import type { ReaderRuntimeOwner } from '../ReaderRuntimeOwner';
import type { ShelfBook, BookshelfState } from '../ReaderCoreGatewayTypes';
import type { BookshelfDataState, BookshelfFilter } from '../../features/bookshelf/application/BookshelfFlowGateway';
import type { BookshelfCatalogOwner } from '../../features/bookshelf/application/BookshelfCatalogOwner';
import type { BookshelfHost } from '../../features/bookshelf/application/BookshelfHost';
import type { BookshelfProjectionOwner, BookshelfProjectionSnapshot } from '../../features/bookshelf/application/BookshelfProjectionOwner';
import type { BookshelfNamedSource } from '../../features/bookshelf/application/BookshelfSourceNameProjection';
import type { BookshelfCatalogPorts, BookshelfCatalogPresentation } from '../../features/bookshelf/presentation/BookshelfCatalogPresentation';
import type { BookshelfDetailPresentation, BookshelfDetailScope } from '../../features/bookshelf/presentation/BookshelfDetailPresentation';
import type { BookshelfGroupPresentation } from '../../features/bookshelf/presentation/BookshelfGroupPresentation';
import type { BookshelfManagementPresentation } from '../../features/bookshelf/presentation/BookshelfManagementPresentation';
import type { BookshelfMutationPresentation, BookshelfMutationScope } from '../../features/bookshelf/presentation/BookshelfMutationPresentation';
import type { BookshelfProjectionScene, BookshelfReadPorts, BookshelfReadPresentation } from '../../features/bookshelf/presentation/BookshelfReadPresentation';
import type { BookshelfDetailReturnFocus } from '../../features/bookshelf/presentation/BookshelfViewState';
import type { BookshelfDetailScenePorts } from '../../features/bookshelf/ui/BookshelfDetailScene';
import type { BookshelfSceneDestination, BookshelfScenePorts } from '../../features/bookshelf/ui/BookshelfScene';
import type { SharedDownloadPresentation } from '../../features/downloads/presentation/SharedDownloadPresentation';
import type { RemoteReadingSession } from '../../features/reading/application/RemoteReadingFlowGateway';
import type { ReadingBookDetail } from '../../features/reading/presentation/ReadingBookDetail';
import type { ReadingCommitPresentation } from '../../features/reading/presentation/ReadingCommitPresentation';
import type { ReadingEntryPresentation } from '../../features/reading/presentation/ReadingEntryPresentation';
import type { RssJourneyNavigation, RssJourneyPresentation, RssRoute } from '../../features/rss/presentation/RssJourneyPresentation';
import type { LibrarySearchPresentation } from '../../features/search/presentation/LibrarySearchPresentation';
import type { RulesManagementPresentation } from '../../features/settings/presentation/RulesManagementPresentation';
import type { SettingsPresentation } from '../../features/settings/presentation/SettingsPresentation';
import type { SourceJourneyPresentation } from '../../features/source/presentation/SourceJourneyPresentation';
import type { SourceSwitchPresentation } from '../../features/source/presentation/SourceSwitchPresentation';
import type { MangaSourceSwitchPresentation } from '../../features/manga/presentation/MangaSourceSwitchPresentation';
import type { ReaderSurfaceRect } from '../../ui/layout/ReaderSurfaceRect';
import { ReaderTransientFeedback, READER_FEEDBACK_EXTENDED_MS } from '../../ui/feedback/ReaderTransientFeedback';
import type { ReaderNativeAlertOptions, ReaderNativeAlertSpecId } from '../../ui/platform/ReaderNativeAlertOwner';
import type { ReaderNavigation, ReaderNavigationSnapshot, ReaderBackTarget, ReaderRoute, ReaderRouteMotionKind, SettingsSection, TemporaryBackScope } from '../navigation/ReaderNavigation';
import type { SettingsDestination } from './SettingsScenes';
import type { ReaderDownloadJourney, ReaderDownloadJourneyPorts, ReaderDownloadJourneyScope } from './ReaderDownloadJourney';
import type { ReaderExitActions } from './ReaderExitActions';
import type { ReaderLibraryAcquisitionBinding } from './ReaderLibraryAcquisitionBinding';
import type { ReaderLibraryJourney, ReaderLibraryJourneyPorts, ReaderLibraryScope } from './ReaderLibraryJourney';
import type { ReaderReadingEntryActions } from './ReaderReadingEntryActions';
import type { ReaderSettingsJourney, ReaderSettingsJourneyPorts, ReaderSettingsJourneyScope } from './ReaderSettingsJourney';
import type { ReaderSourceJourney, ReaderSourceJourneyPorts, ReaderSourceJourneyScope } from './ReaderSourceJourney';
import type { JsonImportPresentation } from './JsonImportPresentation';

export class ReaderNavigationBackfillFrame extends FrameCallback {
  private action: () => void;
  constructor(action: () => void) { super(); this.action = action; }
  onFrame(_time: number): void { this.action(); }
  onIdle(_remaining: number): void {}
}

export interface AppRouteLibraryPortHost {
  readonly ui: () => UIContext;
  readonly route: () => ReaderRoute;
  readonly navigationGeneration: () => number;
  readonly mounting: () => number;
  readonly rssInstanceIdentity: () => number;
  readonly mountedOwner: () => ReaderRuntimeOwner | undefined;
  readonly currentReadingRuntime: () => ReaderRuntimeOwner | undefined;
  readonly isCurrentRuntime: (owner: ReaderRuntimeOwner | undefined) => boolean;
  readonly retired: () => boolean;
  readonly foreground: () => boolean;
  readonly webCapturesInput: () => boolean;
  readonly wideSettings: () => boolean;
  readonly scheme: () => string;
  readonly detailContentIsForeground: () => boolean;
  readonly detailOwnsRoute: () => boolean;
  readonly isCurrentDetailPresentation: (identity: string, owner: ReaderRuntimeOwner | undefined) => boolean;
  readonly isCurrentBookshelfPresentation: (generation: number, owner: ReaderRuntimeOwner | undefined, mounting: number) => boolean;
  readonly isInteractiveBookshelfPresentation: (generation: number, owner: ReaderRuntimeOwner | undefined, mounting: number) => boolean;
  readonly bookshelfContentAcceptsInput: () => boolean;
  readonly rulesManagementInputAllowed: () => boolean;
  readonly bookshelfProjectionScene: () => BookshelfProjectionScene | undefined;
  readonly navigationOwner: ReaderNavigation;
  readonly transientFeedback: ReaderTransientFeedback;
  readonly bookshelfHost: () => BookshelfHost;
  readonly shelfRead: () => BookshelfReadPresentation;
  readonly shelfMutations: () => BookshelfMutationPresentation;
  readonly shelfCatalog: () => BookshelfCatalogPresentation;
  readonly shelfManagement: () => BookshelfManagementPresentation;
  readonly shelfGroupPresentation: () => BookshelfGroupPresentation;
  readonly detailShelf: () => BookshelfDetailPresentation;
  readonly readingEntry: () => ReadingEntryPresentation;
  readonly readingEntryActions: () => ReaderReadingEntryActions;
  readonly readingCommits: () => ReadingCommitPresentation;
  readonly readingExitActions: () => ReaderExitActions;
  readonly librarySearch: () => LibrarySearchPresentation;
  readonly libraryAcquisition: () => ReaderLibraryAcquisitionBinding;
  readonly libraryJourney: () => ReaderLibraryJourney;
  readonly settingsPresentation: () => SettingsPresentation;
  readonly rulesPresentation: () => RulesManagementPresentation;
  readonly settingsNavigation: () => ReaderSettingsJourney;
  readonly sourceJourney: () => SourceJourneyPresentation;
  readonly sourceNavigation: () => ReaderSourceJourney;
  readonly downloadPresentation: () => SharedDownloadPresentation;
  readonly downloadNavigation: () => ReaderDownloadJourney;
  readonly rssJourney: () => RssJourneyPresentation;
  readonly jsonImportPresentation: () => JsonImportPresentation;
  readonly sourceSwitchPresentation: () => SourceSwitchPresentation;
  readonly mangaSourceSwitch: () => MangaSourceSwitchPresentation;
  readonly advanceNavigation: () => number;
  readonly publishNavigation: (snapshot: ReaderNavigationSnapshot) => void;
  readonly navigateTo: (route: ReaderRoute, motion?: ReaderRouteMotionKind) => void;
  readonly refreshBookshelf: () => void;
  readonly invalidateBookshelfProjection: () => void;
  readonly applyBookshelfState: (shelf: BookshelfDataState) => void;
  readonly refreshSearchShelfMembership: () => void;
  readonly preparePersistedShelfBooks: () => void;
  readonly prepareVisibleReadingBooks: (books: ShelfBook[]) => void;
  readonly openBookRemovalDialog: (message: string, action: () => void) => void;
  readonly showReadingFailure: (title: string, message: string) => void;
  readonly showOfflineDownloadFeedback: (message: string) => void;
  readonly showIndexAlert: (spec: ReaderNativeAlertSpecId, options: ReaderNativeAlertOptions, current: () => boolean) => void;
  readonly sourceDisplayName: (sourceId: string) => string;
  readonly openDiscover: (returningFromDetail?: boolean, motion?: 'tab') => void;
  readonly openSync: () => void;
  readonly setSettingsSection: (section: SettingsSection) => void;
  readonly closeDirectory: () => void;
  readonly requestReadingExit: () => void;
  readonly handleDetailBack: () => void;
  readonly openShelfBook: (selection: ShelfBook) => void;
  readonly openShelfBookInfo: (selection: ShelfBook) => void;
  readonly openReading: (chapterIndex?: number) => void;
  readonly openFullDirectory: () => void;
  readonly openDetailSourceSwitch: (focusId?: string) => void;
  readonly openCurrentDetailGroup: (identity: string, focusId?: string) => Promise<void>;
  readonly registerDetailMoreBack: (handler: (() => boolean) | undefined, identity: string) => void;
  readonly registerTemporaryBackBridge: (scope: TemporaryBackScope, generation: number, owner: ReaderRuntimeOwner | undefined, handler: (() => boolean) | undefined, identity: string) => void;
  readonly traceStartupStage: (stage: string, status?: string) => void;
  readonly beginStartupStage: (stage: string) => number;
  readonly endStartupStage: (stage: string, startedAt: number, status: string) => void;
  readonly onBackPress: () => boolean;
}

export function buildShelfReadPorts(host: AppRouteLibraryPortHost): BookshelfReadPorts {
  return {
    scene: (): BookshelfProjectionScene | undefined => host.bookshelfProjectionScene(),
    projection: (owner: ReaderRuntimeOwner): BookshelfProjectionOwner | undefined => host.bookshelfHost().projection(owner),
    sources: (): BookshelfNamedSource[][] => [
      host.librarySearch().host.sources(),
      host.sourceJourney().snapshot().sources,
      host.sourceJourney().snapshot().tools.sources,
    ],
    membership: (books: ShelfBook[]): void => host.librarySearch().host.updateShelf(books),
    accepted: (state: BookshelfDataState, filterOnly?: boolean): void =>
      host.libraryJourney().acceptShelfState(state, filterOnly === true),
    ready: (): void => host.traceStartupStage('shelf.model-ready', 'ready'),
    beginRead: (): number => host.beginStartupStage('shelf.query'),
    endRead: (startedAt: number, status: string): void => host.endStartupStage('shelf.query', startedAt, status),
  };
}

export function buildShelfMutationScope(host: AppRouteLibraryPortHost): BookshelfMutationScope {
  return {
    host: (): BookshelfHost => host.bookshelfHost(),
    owner: (): ReaderRuntimeOwner | undefined => host.mountedOwner(),
    isCurrentOwner: (owner: ReaderRuntimeOwner | undefined): boolean => host.isCurrentRuntime(owner),
    route: (): string => host.route(),
    generation: (): number => host.navigationGeneration(),
    mounting: (): number => host.mounting(),
    instance: (): number => host.rssInstanceIdentity(),
    retired: (): boolean => host.retired(),
    filter: (): BookshelfFilter => host.shelfRead().filter(),
    pickerInputAllowed: (): boolean => host.foreground() && !host.webCapturesInput(),
    invalidate: (): void => host.invalidateBookshelfProjection(),
    refreshShelf: (): void => host.refreshBookshelf(),
    apply: (shelf: BookshelfDataState): void => host.applyBookshelfState(shelf),
    readSelection: (): Promise<BookshelfState | undefined> => host.shelfRead().selection(),
    shelfProjection: (): BookshelfProjectionSnapshot => host.shelfRead().snapshot,
    readingActive: (): boolean => host.readingEntry().sessionActive,
    selectionMatches: (selection: BookshelfState, current: () => boolean, filter?: BookshelfFilter): Promise<boolean | undefined> =>
      host.shelfRead().selectionMatches(selection, current, filter),
    confirmRemoval: (message: string, action: () => void): void => host.openBookRemovalDialog(message, action),
    leaveSelection: (): void => host.libraryJourney().returnToBookshelf(),
    finishSelection: (): void => host.libraryJourney().finishSelection(),
    feedback: (message: string, current: () => boolean): void => {
      host.transientFeedback.show(() => host.ui(), { message, duration: READER_FEEDBACK_EXTENDED_MS },
        (): boolean => host.foreground() && current());
    },
  };
}

export function buildShelfCatalogPorts(host: AppRouteLibraryPortHost): BookshelfCatalogPorts {
  return {
    scene: (): BookshelfProjectionScene | undefined => host.bookshelfProjectionScene(),
    catalog: (owner: ReaderRuntimeOwner): BookshelfCatalogOwner | undefined => host.bookshelfHost().catalog(owner),
    automaticAllowed: (): boolean => host.settingsPresentation().autoCheckUpdateEnabled() &&
      !host.readingEntry().sessionActive && host.foreground(),
    revision: (): string => host.shelfRead().snapshot.revision,
    filter: (): BookshelfFilter => host.shelfRead().filter(),
    project: (state: BookshelfDataState): void => {
      host.shelfRead().invalidate();
      host.shelfRead().accept(state, true);
    },
    prefetch: (session: RemoteReadingSession, current: () => boolean, owner: ReaderRuntimeOwner): Promise<void> =>
      host.readingCommits().prefetch(session, undefined, current, owner),
    feedback: (message: string, current: () => boolean): void => {
      host.transientFeedback.show(() => host.ui(),
        { message, duration: READER_FEEDBACK_EXTENDED_MS }, (): boolean => host.foreground() && current());
    },
  };
}

export function buildDetailShelfScope(host: AppRouteLibraryPortHost): BookshelfDetailScope {
  return {
    owner: (): ReaderRuntimeOwner | undefined => host.mountedOwner(),
    isCurrentOwner: (owner: ReaderRuntimeOwner | undefined): boolean => host.isCurrentRuntime(owner),
    retired: (): boolean => host.retired(),
    route: (): string => host.route(),
    generation: (): number => host.navigationGeneration(),
    mounting: (): number => host.mounting(),
    book: (): ReadingBookDetail | undefined => host.readingEntry().book,
    session: (): RemoteReadingSession | undefined => host.readingEntry().session,
    inBookshelf: (): boolean => host.readingEntry().inBookshelf,
    blocked: (book: ReadingBookDetail): boolean => host.readingEntry().sessionActive ||
      host.sourceSwitchPresentation().pending !== undefined || host.sourceSwitchPresentation().host()?.blocksExit(book) === true ||
      host.readingEntry().offlineOperationActive,
    host: (): BookshelfHost => host.bookshelfHost(),
    mutations: (): BookshelfMutationPresentation => host.shelfMutations(),
    filter: (): BookshelfFilter => host.shelfRead().filter(),
    setMembership: (membership: boolean): void => { host.readingEntry().inBookshelf = membership; },
    refreshBookshelf: (): void => host.refreshBookshelf(),
    refreshSearchMembership: (): void => host.refreshSearchShelfMembership(),
    invalidateProjection: (): void => host.invalidateBookshelfProjection(),
    applyProjection: (shelf: BookshelfDataState): void => host.applyBookshelfState(shelf),
    confirm: (message: string, action: () => void): void => host.openBookRemovalDialog(message, action),
    showFailure: (title: string, message: string): void => host.showReadingFailure(title, message),
    postFrame: (action: () => void): void => host.ui().postFrameCallback(new ReaderNavigationBackfillFrame(action)),
  };
}

export function buildRssJourneyNavigation(host: AppRouteLibraryPortHost): RssJourneyNavigation {
  return {
    route: (): string => host.route(),
    generation: (): number => host.navigationGeneration(),
    mounting: (): number => host.mounting(),
    instance: (): number => host.rssInstanceIdentity(),
    owner: (): ReaderRuntimeOwner | undefined => host.mountedOwner(),
    retired: (): boolean => host.retired(),
    isCurrentOwner: (owner: ReaderRuntimeOwner | undefined): boolean => host.isCurrentRuntime(owner),
    advance: (): number => host.advanceNavigation(),
    show: (route: RssRoute, motion?: 'tab'): void => host.navigateTo(route, motion),
    endReading: (): void => { host.readingEntry().endReading(host.mountedOwner()); },
    importVisible: (): boolean => host.jsonImportPresentation().opening !== undefined,
    openImport: (context: 'rssMerge' | 'rssReplace'): void =>
      host.jsonImportPresentation().openRss(host.rssJourney(), context, host.rssJourney().rssPresentationIdentity),
    confirm: (options: ReaderNativeAlertOptions, current: () => boolean): void => {
      host.showIndexAlert('confirmation-cancelable', options, current);
    },
    scheme: (): string => host.scheme(),
  };
}

export function buildLibraryJourneyPorts(host: AppRouteLibraryPortHost): ReaderLibraryJourneyPorts {
  return {
    scope: (): ReaderLibraryScope => ({
      owner: host.mountedOwner(),
      instance: host.rssInstanceIdentity(),
      mounting: host.mounting(),
      retired: host.retired(),
      inputAllowed: host.foreground() && !host.webCapturesInput(),
    }),
    ownsRuntime: (owner: ReaderRuntimeOwner): boolean => host.isCurrentRuntime(owner),
    shelfHost: (): BookshelfHost => host.bookshelfHost(),
    management: (): BookshelfManagementPresentation => host.shelfManagement(),
    group: (): BookshelfGroupPresentation => host.shelfGroupPresentation(),
    read: (): BookshelfReadPresentation => host.shelfRead(),
    catalog: (): BookshelfCatalogPresentation => host.shelfCatalog(),
    preparePersistedShelf: (): void => host.preparePersistedShelfBooks(),
    emptyShelfReady: (): void => host.traceStartupStage('shelf.empty-model-ready', 'ready'),
    mutations: (): BookshelfMutationPresentation => host.shelfMutations(),
    runtime: (): ReaderRuntimeOwner | undefined => host.currentReadingRuntime(),
    search: (): LibrarySearchPresentation => host.librarySearch(),
    acquisition: (): ReaderLibraryAcquisitionBinding => host.libraryAcquisition(),
    reading: (): ReadingEntryPresentation => host.readingEntry(),
    readingActions: (): ReaderReadingEntryActions => host.readingEntryActions(),
    shelfBooks: (): ShelfBook[] => host.shelfRead().snapshot.books,
    sourceName: (sourceId: string): string => host.sourceDisplayName(sourceId),
    failure: (title: string, message: string): void => host.showReadingFailure(title, message),
    advance: (): number => host.advanceNavigation(),
    publish: (snapshot: ReaderNavigationSnapshot): void => host.publishNavigation(snapshot),
    refreshMembership: (): void => host.refreshSearchShelfMembership(),
    refreshShelf: (): void => host.refreshBookshelf(),
    readbackOnBookshelf: (): void => host.detailShelf().readbackOnBookshelf(),
    clearRssSelection: (): void => host.rssJourney().clearSelection(),
    showDiscover: (): void => host.openDiscover(true),
    feedback: (message: string, current: () => boolean): void => {
      host.transientFeedback.show(() => host.ui(), { message, duration: READER_FEEDBACK_EXTENDED_MS },
        (): boolean => host.foreground() && current());
    },
    bookshelfInputAllowed: (): boolean => host.foreground() && host.bookshelfContentAcceptsInput(),
    back: (): void => { host.onBackPress(); },
  };
}

export function buildSettingsNavigationPorts(host: AppRouteLibraryPortHost): ReaderSettingsJourneyPorts {
  return {
    scope: (): ReaderSettingsJourneyScope => ({
      owner: host.mountedOwner(),
      instance: host.rssInstanceIdentity(),
      mounting: host.mounting(),
      retired: host.retired(),
      inputAllowed: host.rulesManagementInputAllowed(),
    }),
    ownsRuntime: (owner: ReaderRuntimeOwner): boolean => host.isCurrentRuntime(owner),
    settings: (): SettingsPresentation => host.settingsPresentation(),
    rules: (): RulesManagementPresentation => host.rulesPresentation(),
    readingActions: (): ReaderReadingEntryActions => host.readingEntryActions(),
    reading: (): ReadingEntryPresentation => host.readingEntry(),
    advance: (): void => { host.advanceNavigation(); },
    publish: (snapshot: ReaderNavigationSnapshot): void => host.publishNavigation(snapshot),
    showBookshelf: (): void => host.libraryJourney().returnToBookshelf(),
  };
}

export function buildSourceNavigationPorts(host: AppRouteLibraryPortHost): ReaderSourceJourneyPorts {
  return {
    scope: (): ReaderSourceJourneyScope => ({
      owner: host.mountedOwner(),
      instance: host.rssInstanceIdentity(),
      mounting: host.mounting(),
      retired: host.retired(),
      inputAllowed: host.foreground() && !host.webCapturesInput(),
    }),
    ownsRuntime: (owner: ReaderRuntimeOwner): boolean => host.isCurrentRuntime(owner),
    runtime: (): ReaderRuntimeOwner | undefined => host.currentReadingRuntime(),
    presentation: (): SourceJourneyPresentation => host.sourceJourney(),
    reading: (): ReadingEntryPresentation => host.readingEntry(),
    search: (): LibrarySearchPresentation => host.librarySearch(),
    acquisition: (): ReaderLibraryAcquisitionBinding => host.libraryAcquisition(),
    settings: (): ReaderSettingsJourney => host.settingsNavigation(),
    advance: (): void => { host.advanceNavigation(); },
    publish: (snapshot: ReaderNavigationSnapshot): void => host.publishNavigation(snapshot),
    refreshMembership: (): void => host.refreshSearchShelfMembership(),
  };
}

export function buildDownloadNavigationPorts(host: AppRouteLibraryPortHost): ReaderDownloadJourneyPorts {
  return {
    scope: (): ReaderDownloadJourneyScope => ({
      instance: host.rssInstanceIdentity(),
      mounting: host.mounting(),
      inputAllowed: host.foreground() && !host.webCapturesInput(),
    }),
    runtime: (): ReaderRuntimeOwner | undefined => host.currentReadingRuntime(),
    downloads: (): SharedDownloadPresentation => host.downloadPresentation(),
    reading: (): ReadingEntryPresentation => host.readingEntry(),
    readingActions: (): ReaderReadingEntryActions => host.readingEntryActions(),
    exitActions: (): ReaderExitActions => host.readingExitActions(),
    shelfBooks: (): ShelfBook[] => host.shelfRead().snapshot.books,
    advance: (): void => { host.advanceNavigation(); },
    publish: (snapshot: ReaderNavigationSnapshot): void => host.publishNavigation(snapshot),
    showBookshelf: (): void => host.libraryJourney().returnToBookshelf(),
    showSettings: (): void => host.settingsNavigation().returnToSettings(),
    openDetailDirectory: (): void => host.openFullDirectory(),
    feedback: (message: string): void => host.showOfflineDownloadFeedback(message),
  };
}

export function buildBookshelfScenePorts(
  host: AppRouteLibraryPortHost,
  owner: ReaderRuntimeOwner | undefined,
  mounting: number,
): BookshelfScenePorts {
  return {
    isCurrent: (navigation: number): boolean => host.isCurrentBookshelfPresentation(navigation, owner, mounting),
    isInteractive: (navigation: number): boolean => host.isInteractiveBookshelfPresentation(navigation, owner, mounting),
    registerMore: (handler: (() => void) | undefined, identity: string, navigation: number): void => {
      if (handler === undefined || (owner === host.mountedOwner() && mounting === host.mounting() &&
        navigation === host.navigationGeneration())) host.librarySearch().bindShelfMore(identity, navigation, mounting, handler);
    },
    registerBack: (handler: (() => boolean) | undefined, identity: string, navigation: number): void => {
      host.registerTemporaryBackBridge('bookshelf', navigation, owner, handler, identity);
    },
    measureContinueCard: (rect: ReaderSurfaceRect | undefined, navigation: number, bookKey: string): void => {
      if (owner === undefined || owner !== host.mountedOwner() || !host.isCurrentRuntime(owner) ||
        host.retired() || mounting !== host.mounting() ||
        navigation !== host.navigationGeneration() || (host.route() !== 'bookshelf' && host.route() !== 'search')) return;
      host.librarySearch().measureContinueCard(rect, navigation, mounting, bookKey, host.shelfRead().snapshot.continueReading);
    },
    prepareVisibleBooks: (books: ShelfBook[]): void => host.prepareVisibleReadingBooks(books),
    openDestination: (destination: BookshelfSceneDestination): void => {
      switch (destination) {
        case 'search': host.libraryJourney().openSearch('empty-shelf'); break;
        case 'discover': host.openDiscover(); break;
        case 'rss': host.rssJourney().openRss(); break;
        case 'settings': host.settingsNavigation().openSettings(); break;
        case 'bookshelfSettings': host.settingsNavigation().openBookshelfSettings(); break;
        case 'bookshelfManagement': host.libraryJourney().openBookshelfManagement(); break;
        case 'downloads': host.downloadNavigation().open(); break;
      }
    },
    openBook: (selection: ShelfBook): void => host.openShelfBook(selection),
    openSelection: (book?: ShelfBook): void => host.libraryJourney().openBookshelfMultiSelect(book),
    openBookInfo: (book: ShelfBook, focus?: BookshelfDetailReturnFocus): void =>
      host.navigationOwner.openBookshelfDetail(focus, (): void => host.openShelfBookInfo(book)),
    takeDetailReturnFocus: (navigation: number): BookshelfDetailReturnFocus | undefined =>
      host.navigationOwner.takeReturnedBookshelfFocus(navigation),
    openGroup: (book: ShelfBook, focusTarget?: string): void => host.libraryJourney().openShelfGroup(book, focusTarget),
  };
}

export function buildDetailScenePorts(host: AppRouteLibraryPortHost): BookshelfDetailScenePorts {
  return {
    captureAction: (identity: string): (() => boolean) => {
      const owner = host.mountedOwner();
      return (): boolean => host.isCurrentDetailPresentation(identity, owner);
    },
    captureDocumentSave: (identity: string): (() => boolean) => {
      const owner = host.mountedOwner();
      return (): boolean => host.detailOwnsRoute() && owner !== undefined &&
        host.mountedOwner() === owner && host.isCurrentRuntime(owner) && host.detailShelf().isCurrent(identity);
    },
    retainedShareFile: async (bookId: string, current: () => boolean): Promise<string | undefined> => {
      const owner = host.currentReadingRuntime();
      return owner === undefined || !current() ? undefined : owner.retainedLocalBookSourcePath(bookId, current);
    },
    openReading: (chapterIndex?: number): void => host.openReading(chapterIndex),
    openDirectory: (): void => host.openFullDirectory(),
    retryCatalog: (): void => {
      const owner = host.currentReadingRuntime();
      if (owner !== undefined) host.readingEntry().retryDirectoryCatalog(owner);
    },
    openSourceSwitch: (focusId?: string): void => host.openDetailSourceSwitch(focusId),
    openDownloads: (): void => host.downloadNavigation().open(),
    openGroup: (identity: string, focusId?: string): void => { void host.openCurrentDetailGroup(identity, focusId); },
    projectCurrentChapter: (identity: string): void => {
      const owner = host.mountedOwner();
      const current = (): boolean => host.isCurrentDetailPresentation(identity, owner);
      if (current()) host.readingEntry().projectDetailDirectoryPosition(owner, host.shelfRead().snapshot.books, current);
    },
    registerMoreBack: (handler: (() => boolean) | undefined, identity: string): void => {
      host.registerDetailMoreBack(handler, identity);
    },
    back: (): void => { host.onBackPress(); },
  };
}

export function dispatchAppBackDestination(host: AppRouteLibraryPortHost, target: ReaderBackTarget): void {
  switch (target) {
    case 'bookshelf':
      host.libraryJourney().returnToBookshelf(undefined, !host.wideSettings() ? undefined : 'tab');
      break;
    case 'leaveSelection': host.libraryJourney().backFromSelection(); break;
    case 'bookshelfSettingsOrigin': host.settingsNavigation().returnFromBookshelfSettings(); break;
    case 'generalSettingsHome': host.setSettingsSection('home'); break;
    case 'settings': host.settingsNavigation().returnToSettings(); break;
    case 'searchMode': host.libraryJourney().back(); break;
    case 'sourceManagement': host.sourceNavigation().returnToManagement(); break;
    case 'sourceOrigin': host.sourceNavigation().returnFromManagement(); break;
    case 'downloadsOrigin': host.downloadNavigation().returnFromDownloads(); break;
    case 'rulesOrigin': host.settingsNavigation().returnFromRulesManagement(); break;
    case 'directoryOrigin': host.closeDirectory(); break;
    case 'readerExit': host.requestReadingExit(); break;
    case 'detailExit': host.handleDetailBack(); break;
    case 'rss': host.rssJourney().returnToRss(); break;
    case 'rssFeed': host.rssJourney().returnFromRssSourceFeed(); break;
    case 'rssEntry': host.rssJourney().returnFromRssEntryDetail(); break;
    case 'rssSubscriptionList': host.rssJourney().returnToRssSubscriptionManagement(); break;
  }
}

export function openAppSettingsDestination(host: AppRouteLibraryPortHost, destination: SettingsDestination): void {
  switch (destination) {
    case 'source': host.sourceNavigation().openManagement(); break;
    case 'rulesManagement': host.settingsNavigation().openRulesManagement(); break;
    case 'sync': host.openSync(); break;
    case 'bookshelfSettings': host.settingsNavigation().openBookshelfSettings(); break;
    case 'downloads': host.downloadNavigation().open(); break;
    case 'rss': host.rssJourney().openRss(); break;
    case 'discover': host.openDiscover(); break;
  }
}
