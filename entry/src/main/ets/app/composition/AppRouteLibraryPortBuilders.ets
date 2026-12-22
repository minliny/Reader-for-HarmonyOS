import { FrameCallback } from '@kit.ArkUI';
import type { BookshelfDetailPresentation, BookshelfManagementPresentation, BookshelfMutationPresentation, BookshelfMutationScope, BookshelfProjectionScene, BookshelfReadPorts, BookshelfReadPresentation, BookshelfDetailReturnFocus } from '../../features/bookshelf/presentation/BookshelfPresentations';
import type { ReaderRuntimeOwner } from '../ReaderRuntimeOwner';
import { registerLibraryActivationCacheReset } from '../ReaderLibraryActivationRegistry';
import type { ShelfBook, BookshelfState } from '../ReaderCoreGatewayTypes';
import { LOCAL_IMPORT_PRESENTATION_KEY, type BookshelfDataState, type BookshelfFilter, type BookshelfProjectionSnapshot } from '../../features/bookshelf/application/BookshelfFlowGateway';
import type { BookshelfHost } from '../../features/bookshelf/application/BookshelfHost';
import type { BookshelfNamedSource } from '../../common/BookshelfSourceNameProjection';
import type { BookshelfDetailScenePorts, BookshelfSceneDestination, BookshelfScenePorts } from '../../features/bookshelf/ui/BookshelfScene';
import { CoverChangeGateway, type CoverCommitInput, type CoverCommitReceipt, type CoverDiscoveryQuery, type CoverDiscoveryResult, type CoverDiscoverySource, type CoverDiscoveryUpdate } from '../../features/reading/application/CoverChangeGateway';
import type { CoverCandidateResolveResult, CoverChangeScenePorts, CoverCommitTarget } from '../../features/reading/application/CoverChangeSession';
import type { CoverCandidateView } from '../../common/reading/CoverChangePolicy';
import { classifyReaderSource, readerSourceCategoryIsReadable } from '../../common/ReaderSourceCategory';
import { ReaderClipboardDraftPaste, readerClipboardPasteMessage, type ReaderClipboardPasteProblem } from '../../platform/clipboard/ReaderClipboardHost';
import type { SharedDownloadPresentation } from '../../features/downloads/presentation/SharedDownloadPresentation';
import type { RemoteReadingSession } from '../../common/reading/ReadingFlowTypes';
import type { ReadingBookDetail } from '../../common/reading/ReadingBookDetail';
import type { ReadingEntryPresentation } from '../../features/reading/presentation/ReadingEntryPresentation';
import type { LibrarySearchPresentation } from '../../features/search/presentation/LibrarySearchPresentation';
import type { RulesManagementPresentation } from '../../features/settings/presentation/RulesManagementPresentation';
import type { SettingsPresentation } from '../../features/settings/presentation/SettingsPresentation';
import type { SourceJourneyPresentation } from '../../features/source/presentation/SourceJourneyPresentation';
import type { SourceSwitchPresentation } from '../../features/source/presentation/SourceSwitchPresentation';
import type { DiscoverScenePresentation } from '../../features/discover/presentation/DiscoverScenePresentation';
import type { ReaderSurfaceRect } from '../../ui/layout/ReaderSurfaceRect';
import { ReaderTransientFeedback, READER_FEEDBACK_EXTENDED_MS } from '../../ui/feedback/ReaderTransientFeedback';
import type { ReaderNavigation, ReaderNavigationSnapshot, ReaderBackTarget, ReaderRoute, SettingsSection, TemporaryBackScope } from '../navigation/ReaderNavigation';
import type { SettingsDestination } from './SettingsScenes';
import type { ReaderDownloadJourney, ReaderDownloadJourneyPorts, ReaderDownloadJourneyScope } from './ReaderDownloadJourney';
import type { ReaderExitActions } from './ReaderExitActions';
import type { ReaderLibraryAcquisitionBinding } from './ReaderLibraryAcquisitionBinding';
import type { ReaderLibraryJourney, ReaderLibraryJourneyPorts, ReaderLibraryScope } from './ReaderLibraryJourney';
import type { ReaderReadingEntryActions } from './ReaderReadingEntryActions';
import type { ReaderSettingsJourney, ReaderSettingsJourneyPorts, ReaderSettingsJourneyScope } from './ReaderSettingsJourney';
import type { ReaderSourceJourney, ReaderSourceJourneyPorts, ReaderSourceJourneyScope } from './ReaderSourceJourney';

export class AppRouteFrameCallback extends FrameCallback {
  private readonly action: () => void;
  constructor(action: () => void) { super(); this.action = action; }
  onFrame(_time: number): void { this.action(); }
  onIdle(_remaining: number): void {}
}

export interface ShelfReadPortHost {
  readonly bookshelfProjectionScene: () => BookshelfProjectionScene | undefined;
  readonly librarySearch: LibrarySearchPresentation;
  readonly sourceJourney: SourceJourneyPresentation;
  readonly sourceSwitchPresentation?: SourceSwitchPresentation;
  readonly discoverPresentation?: DiscoverScenePresentation;
  readonly libraryJourney: () => ReaderLibraryJourney;
  readonly shelfRefreshed?: (readGeneration?: number) => void;
  readonly dispatchNativeLaunch: () => void;
  readonly traceStartupStage: (stage: string, status?: string) => void;
  readonly beginStartupStage: (stage: string) => number;
  readonly endStartupStage: (stage: string, startedAt: number, status: string) => void;
}

export interface ShelfMutationPortHost {
  readonly ui: () => UIContext;
  readonly route: () => ReaderRoute;
  readonly navigationGeneration: () => number;
  readonly mounting: () => number;
  readonly instanceIdentity: number;
  readonly mountedOwner: () => ReaderRuntimeOwner | undefined;
  readonly isCurrentRuntime: (owner: ReaderRuntimeOwner | undefined) => boolean;
  readonly retired: () => boolean;
  readonly foreground: () => boolean;
  readonly webCapturesInput: () => boolean;
  readonly transientFeedback: ReaderTransientFeedback;
  readonly bookshelfHost: BookshelfHost;
  readonly shelfRead: () => BookshelfReadPresentation;
  readonly readingEntry: ReadingEntryPresentation;
  readonly sourceSwitchPresentation: SourceSwitchPresentation;
  readonly invalidateBookshelfProjection: () => void;
  readonly refreshBookshelf: () => void;
  readonly applyBookshelfState: (shelf: BookshelfDataState) => void;
  readonly refreshSearchShelfMembership: () => void;
  readonly showReadingFailure: (title: string, message: string) => void;
  readonly openBookRemovalDialog: (message: string, action: () => void) => void;
  readonly libraryJourney: () => ReaderLibraryJourney;
}

export interface LibraryJourneyPortHost {
  readonly ui: () => UIContext;
  readonly mounting: () => number;
  readonly instanceIdentity: number;
  readonly mountedOwner: () => ReaderRuntimeOwner | undefined;
  readonly currentReadingRuntime: () => ReaderRuntimeOwner | undefined;
  readonly isCurrentRuntime: (owner: ReaderRuntimeOwner | undefined) => boolean;
  readonly retired: () => boolean;
  readonly foreground: () => boolean;
  readonly webCapturesInput: () => boolean;
  readonly bookshelfContentAcceptsInput: () => boolean;
  readonly transientFeedback: ReaderTransientFeedback;
  readonly bookshelfHost: BookshelfHost;
  readonly shelfManagement: BookshelfManagementPresentation;
  readonly shelfRead: BookshelfReadPresentation;
  readonly shelfMutations: BookshelfMutationPresentation;
  readonly librarySearch: LibrarySearchPresentation;
  readonly libraryAcquisition: ReaderLibraryAcquisitionBinding;
  readonly readingEntry: ReadingEntryPresentation;
  readonly readingEntryActions: ReaderReadingEntryActions;
  readonly checkBookshelfCatalog: (books: ShelfBook[], automatic: boolean) => void;
  readonly preparePersistedShelfBooks: () => void;
  readonly traceStartupStage: (stage: string, status?: string) => void;
  readonly sourceDisplayName: (sourceId: string) => string;
  readonly showReadingFailure: (title: string, message: string) => void;
  readonly advanceNavigation: (publish?: boolean) => number;
  readonly publishNavigation: (snapshot: ReaderNavigationSnapshot) => void;
  readonly refreshSearchShelfMembership: () => void;
  readonly refreshBookshelf: () => void;
  readonly openDiscover: (returningFromDetail?: boolean, motion?: 'tab') => void;
  readonly onBackPress: () => boolean;
}

export interface SettingsNavigationPortHost {
  readonly mounting: () => number;
  readonly instanceIdentity: number;
  readonly mountedOwner: () => ReaderRuntimeOwner | undefined;
  readonly isCurrentRuntime: (owner: ReaderRuntimeOwner | undefined) => boolean;
  readonly retired: () => boolean;
  readonly rulesManagementInputAllowed: () => boolean;
  readonly settingsPresentation: SettingsPresentation;
  readonly rulesPresentation: RulesManagementPresentation;
  readonly readingEntryActions: ReaderReadingEntryActions;
  readonly readingEntry: ReadingEntryPresentation;
  readonly libraryJourney: ReaderLibraryJourney;
  readonly advanceNavigation: (publish?: boolean, preserveActiveReading?: boolean) => number;
  readonly publishNavigation: (snapshot: ReaderNavigationSnapshot) => void;
}

export interface SourceNavigationPortHost {
  readonly mounting: () => number;
  readonly instanceIdentity: number;
  readonly mountedOwner: () => ReaderRuntimeOwner | undefined;
  readonly currentReadingRuntime: () => ReaderRuntimeOwner | undefined;
  readonly isCurrentRuntime: (owner: ReaderRuntimeOwner | undefined) => boolean;
  readonly retired: () => boolean;
  readonly foreground: () => boolean;
  readonly webCapturesInput: () => boolean;
  readonly sourceJourney: SourceJourneyPresentation;
  readonly readingEntry: ReadingEntryPresentation;
  readonly librarySearch: LibrarySearchPresentation;
  readonly libraryAcquisition: ReaderLibraryAcquisitionBinding;
  readonly settingsNavigation: ReaderSettingsJourney;
  readonly advanceNavigation: (publish?: boolean) => number;
  readonly publishNavigation: (snapshot: ReaderNavigationSnapshot) => void;
  readonly refreshSearchShelfMembership: () => void;
}

export interface DownloadNavigationPortHost {
  readonly mounting: () => number;
  readonly instanceIdentity: number;
  readonly currentReadingRuntime: () => ReaderRuntimeOwner | undefined;
  readonly foreground: () => boolean;
  readonly webCapturesInput: () => boolean;
  readonly downloadPresentation: SharedDownloadPresentation;
  readonly readingEntry: ReadingEntryPresentation;
  readonly readingEntryActions: ReaderReadingEntryActions;
  readonly readingExitActions: () => ReaderExitActions;
  readonly shelfRead: BookshelfReadPresentation;
  readonly libraryJourney: ReaderLibraryJourney;
  readonly settingsNavigation: ReaderSettingsJourney;
  readonly advanceNavigation: (publish?: boolean, preserveActiveReading?: boolean) => number;
  readonly publishNavigation: (snapshot: ReaderNavigationSnapshot) => void;
  readonly openFullDirectory: () => void;
  readonly openReaderControlDirectory?: () => void;
  readonly showOfflineDownloadFeedback: (message: string) => void;
}

export interface BookshelfScenePortHost {
  readonly route: () => ReaderRoute;
  readonly navigationGeneration: () => number;
  readonly mounting: () => number;
  readonly mountedOwner: () => ReaderRuntimeOwner | undefined;
  readonly isCurrentRuntime: (owner: ReaderRuntimeOwner | undefined) => boolean;
  readonly retired: () => boolean;
  readonly isCurrentBookshelfPresentation: (generation: number, owner: ReaderRuntimeOwner | undefined, mounting: number) => boolean;
  readonly isInteractiveBookshelfPresentation: (generation: number, owner: ReaderRuntimeOwner | undefined, mounting: number) => boolean;
  readonly navigationOwner: ReaderNavigation;
  readonly librarySearch: LibrarySearchPresentation;
  readonly shelfRead: BookshelfReadPresentation;
  readonly libraryJourney: ReaderLibraryJourney;
  readonly settingsNavigation: ReaderSettingsJourney;
  readonly downloadNavigation: ReaderDownloadJourney;
  readonly registerTemporaryBackBridge: (scope: TemporaryBackScope, generation: number, owner: ReaderRuntimeOwner | undefined,
    handler: (() => boolean) | undefined, identity: string, blocksSettingsSwitch?: () => boolean) => void;
  readonly prepareVisibleReadingBooks: (books: ShelfBook[]) => void;
  readonly openDiscover: (returningFromDetail?: boolean, motion?: 'tab') => void;
  readonly openShelfBook: (selection: ShelfBook) => void;
  readonly openShelfBookInfo: (selection: ShelfBook) => void;
  readonly checkBookshelfCatalog: (books: ShelfBook[], automatic: boolean) => void;
  readonly reconcileBookshelfCatalog: (generation: number) => void;
}

export interface DetailScenePortHost {
  readonly mounting: () => number;
  readonly mountedOwner: () => ReaderRuntimeOwner | undefined;
  readonly currentReadingRuntime: () => ReaderRuntimeOwner | undefined;
  readonly isCurrentRuntime: (owner: ReaderRuntimeOwner | undefined) => boolean;
  readonly detailOwnsRoute: () => boolean;
  readonly isCurrentDetailPresentation: (identity: string, owner: ReaderRuntimeOwner | undefined) => boolean;
  readonly detailShelf: BookshelfDetailPresentation;
  readonly readingEntry: ReadingEntryPresentation;
  readonly shelfRead: BookshelfReadPresentation;
  readonly downloadNavigation: ReaderDownloadJourney;
  readonly openReading: (chapterIndex?: number) => void;
  readonly openFullDirectory: () => void;
  readonly openDetailSourceSwitch: (focusId?: string) => void;
  readonly openCurrentDetailGroup: (identity: string, focusId?: string) => Promise<void>;
  readonly registerDetailMoreBack: (handler: (() => boolean) | undefined, identity: string) => void;
  readonly openSourceManagement: () => void;
  readonly refreshBookshelf: () => void;
  readonly onBackPress: () => boolean;
}

export interface AppBackDestinationHost {
  readonly wideSettings: () => boolean;
  readonly libraryJourney: ReaderLibraryJourney;
  readonly settingsNavigation: ReaderSettingsJourney;
  readonly sourceNavigation: ReaderSourceJourney;
  readonly downloadNavigation: ReaderDownloadJourney;
  readonly setSettingsSection: (section: SettingsSection) => void;
  readonly closeDirectory: () => void;
  readonly requestReadingExit: () => void;
  readonly handleDetailBack: () => void;
}

export interface AppSettingsDestinationHost {
  readonly sourceNavigation: ReaderSourceJourney;
  readonly settingsNavigation: ReaderSettingsJourney;
  readonly downloadNavigation: ReaderDownloadJourney;
  readonly openSync: () => void;
  readonly openDiscover: (returningFromDetail?: boolean, motion?: 'tab') => void;
}

function sourceSwitchNamedSources(presentation: SourceSwitchPresentation): BookshelfNamedSource[] {
  const rows: BookshelfNamedSource[] = [];
  const state = presentation.state;
  if (state.kind === 'candidates') {
    for (const candidate of state.candidates) {
      const name = candidate.sourceName?.trim() ?? '';
      if (name.length > 0) rows.push({ sourceId: candidate.sourceId, name });
    }
  }
  const named = presentation.namedCandidate;
  if (named !== undefined) {
    const name = named.sourceName?.trim() ?? '';
    if (name.length > 0) rows.push({ sourceId: named.sourceId, name });
  }
  return rows;
}

function discoverNamedSources(presentation: DiscoverScenePresentation): BookshelfNamedSource[] {
  const rows: BookshelfNamedSource[] = [];
  for (const source of presentation.snapshot.sources) {
    const name = source.name.trim();
    if (name.length > 0) rows.push({ sourceId: source.sourceId, name });
  }
  return rows;
}

export function buildShelfReadPorts(host: ShelfReadPortHost): BookshelfReadPorts {
  return {
    scene: (): BookshelfProjectionScene | undefined => host.bookshelfProjectionScene(),
    sources: (): BookshelfNamedSource[][] => {
      const groups: BookshelfNamedSource[][] = [
        host.librarySearch.host.sources(),
        host.sourceJourney.snapshot().sources,
        host.sourceJourney.snapshot().tools.sources,
        host.librarySearch.namedSources?.() ?? [],
      ];
      if (host.sourceSwitchPresentation !== undefined) groups.push(sourceSwitchNamedSources(host.sourceSwitchPresentation));
      if (host.discoverPresentation !== undefined) groups.push(discoverNamedSources(host.discoverPresentation));
      return groups;
    },
    membership: (books: ShelfBook[]): void => host.librarySearch.host.updateShelf(books),
    accepted: (state: BookshelfDataState, filterOnly?: boolean, readGeneration?: number): void => {
      host.shelfRefreshed?.(readGeneration);
      host.libraryJourney().acceptShelfState(state, filterOnly === true);
      host.dispatchNativeLaunch();
    },
    ready: (): void => host.traceStartupStage('shelf.model-ready', 'ready'),
    beginRead: (): number => host.beginStartupStage('shelf.query'),
    endRead: (startedAt: number, status: string): void => host.endStartupStage('shelf.query', startedAt, status),
  };
}

export function buildShelfMutationScope(host: ShelfMutationPortHost): BookshelfMutationScope {
  return {
    host: (): BookshelfHost => host.bookshelfHost,
    owner: (): ReaderRuntimeOwner | undefined => host.mountedOwner(),
    isCurrentOwner: (owner: ReaderRuntimeOwner | undefined): boolean => host.isCurrentRuntime(owner),
    route: (): string => host.route(),
    generation: (): number => host.navigationGeneration(),
    mounting: (): number => host.mounting(),
    instance: (): number => host.instanceIdentity,
    readRetainedImport: (): string => AppStorage.get<string>(LOCAL_IMPORT_PRESENTATION_KEY) ?? '',
    writeRetainedImport: (serialized: string): void => { AppStorage.setOrCreate<string>(LOCAL_IMPORT_PRESENTATION_KEY, serialized); },
    retired: (): boolean => host.retired(),
    filter: (): BookshelfFilter => host.shelfRead().filter(),
    pickerInputAllowed: (): boolean => host.foreground() && !host.webCapturesInput(),
    invalidate: (): void => host.invalidateBookshelfProjection(),
    refreshShelf: (): void => host.refreshBookshelf(),
    apply: (shelf: BookshelfDataState): void => host.applyBookshelfState(shelf),
    readSelection: (): Promise<BookshelfState | undefined> => host.shelfRead().selection(),
    shelfProjection: (): BookshelfProjectionSnapshot => host.shelfRead().snapshot,
    readingActive: (): boolean => host.readingEntry.sessionActive,
    detailBook: (): ReadingBookDetail | undefined => host.readingEntry.book,
    detailSession: (): RemoteReadingSession | undefined => host.readingEntry.session,
    inBookshelf: (): boolean => host.readingEntry.inBookshelf,
    detailBlocked: (book: ReadingBookDetail): boolean => host.readingEntry.sessionActive ||
      host.sourceSwitchPresentation.host()?.blocksExit(book) === true ||
      host.readingEntry.offlineOperationActive,
    detailRemovalSwitchPending: (book: ReadingBookDetail): boolean =>
      host.sourceSwitchPresentation.protectsPendingShelfEntry(book),
    setMembership: (membership: boolean): void => { host.readingEntry.inBookshelf = membership; },
    refreshSearchMembership: (): void => host.refreshSearchShelfMembership(),
    showFailure: (title: string, message: string): void => host.showReadingFailure(title, message),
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

export function buildLibraryJourneyPorts(host: LibraryJourneyPortHost): ReaderLibraryJourneyPorts {
  return {
    scope: (): ReaderLibraryScope => ({
      owner: host.mountedOwner(),
      instance: host.instanceIdentity,
      mounting: host.mounting(),
      retired: host.retired(),
      inputAllowed: host.foreground() && !host.webCapturesInput(),
    }),
    ownsRuntime: (owner: ReaderRuntimeOwner): boolean => host.isCurrentRuntime(owner),
    shelfHost: (): BookshelfHost => host.bookshelfHost,
    management: (): BookshelfManagementPresentation => host.shelfManagement,
    read: (): BookshelfReadPresentation => host.shelfRead,
    checkCatalog: host.checkBookshelfCatalog,
    preparePersistedShelf: (): void => host.preparePersistedShelfBooks(),
    emptyShelfReady: (): void => host.traceStartupStage('shelf.empty-model-ready', 'ready'),
    mutations: (): BookshelfMutationPresentation => host.shelfMutations,
    runtime: (): ReaderRuntimeOwner | undefined => host.currentReadingRuntime(),
    search: (): LibrarySearchPresentation => host.librarySearch,
    acquisition: (): ReaderLibraryAcquisitionBinding => host.libraryAcquisition,
    reading: (): ReadingEntryPresentation => host.readingEntry,
    readingActions: (): ReaderReadingEntryActions => host.readingEntryActions,
    shelfBooks: (): ShelfBook[] => host.shelfRead.snapshot.books,
    sourceName: (sourceId: string): string => host.sourceDisplayName(sourceId),
    failure: (title: string, message: string): void => host.showReadingFailure(title, message),
    advance: (publish?: boolean): number => host.advanceNavigation(publish),
    publish: (snapshot: ReaderNavigationSnapshot): void => host.publishNavigation(snapshot),
    refreshMembership: (): void => host.refreshSearchShelfMembership(),
    refreshShelf: (): void => host.refreshBookshelf(),
    showDiscover: (): void => host.openDiscover(true),
    feedback: (message: string, current: () => boolean): void => {
      host.transientFeedback.show(() => host.ui(), { message, duration: READER_FEEDBACK_EXTENDED_MS },
        (): boolean => host.foreground() && current());
    },
    bookshelfInputAllowed: (): boolean => host.foreground() && host.bookshelfContentAcceptsInput(),
    back: (): void => { host.onBackPress(); },
  };
}

export function buildSettingsNavigationPorts(host: SettingsNavigationPortHost): ReaderSettingsJourneyPorts {
  return {
    scope: (): ReaderSettingsJourneyScope => ({
      owner: host.mountedOwner(),
      instance: host.instanceIdentity,
      mounting: host.mounting(),
      retired: host.retired(),
      inputAllowed: host.rulesManagementInputAllowed(),
    }),
    ownsRuntime: (owner: ReaderRuntimeOwner): boolean => host.isCurrentRuntime(owner),
    settings: (): SettingsPresentation => host.settingsPresentation,
    rules: (): RulesManagementPresentation => host.rulesPresentation,
    readingActions: (): ReaderReadingEntryActions => host.readingEntryActions,
    reading: (): ReadingEntryPresentation => host.readingEntry,
    advance: (publish: boolean = true, preserveActiveReading: boolean = false): void => {
      host.advanceNavigation(publish, preserveActiveReading);
    },
    publish: (snapshot: ReaderNavigationSnapshot): void => host.publishNavigation(snapshot),
    showBookshelf: (): void => host.libraryJourney.returnToBookshelf(),
  };
}

export function buildSourceNavigationPorts(host: SourceNavigationPortHost): ReaderSourceJourneyPorts {
  return {
    scope: (): ReaderSourceJourneyScope => ({
      owner: host.mountedOwner(),
      instance: host.instanceIdentity,
      mounting: host.mounting(),
      retired: host.retired(),
      inputAllowed: host.foreground() && !host.webCapturesInput(),
    }),
    ownsRuntime: (owner: ReaderRuntimeOwner): boolean => host.isCurrentRuntime(owner),
    runtime: (): ReaderRuntimeOwner | undefined => host.currentReadingRuntime(),
    presentation: (): SourceJourneyPresentation => host.sourceJourney,
    reading: (): ReadingEntryPresentation => host.readingEntry,
    search: (): LibrarySearchPresentation => host.librarySearch,
    acquisition: (): ReaderLibraryAcquisitionBinding => host.libraryAcquisition,
    settings: (): ReaderSettingsJourney => host.settingsNavigation,
    advance: (): void => { host.advanceNavigation(); },
    publish: (snapshot: ReaderNavigationSnapshot): void => host.publishNavigation(snapshot),
    refreshMembership: (): void => host.refreshSearchShelfMembership(),
  };
}

export function buildDownloadNavigationPorts(host: DownloadNavigationPortHost): ReaderDownloadJourneyPorts {
  return {
    scope: (): ReaderDownloadJourneyScope => ({
      instance: host.instanceIdentity,
      mounting: host.mounting(),
      inputAllowed: host.foreground() && !host.webCapturesInput(),
    }),
    runtime: (): ReaderRuntimeOwner | undefined => host.currentReadingRuntime(),
    downloads: (): SharedDownloadPresentation => host.downloadPresentation,
    reading: (): ReadingEntryPresentation => host.readingEntry,
    readingActions: (): ReaderReadingEntryActions => host.readingEntryActions,
    exitActions: (): ReaderExitActions => host.readingExitActions(),
    shelfBooks: (): ShelfBook[] => host.shelfRead.snapshot.books,
    advance: (preserveActiveReading?: boolean): void => { host.advanceNavigation(true, preserveActiveReading); },
    publish: (snapshot: ReaderNavigationSnapshot): void => host.publishNavigation(snapshot),
    showBookshelf: (): void => host.libraryJourney.returnToBookshelf(),
    showSettings: (): void => host.settingsNavigation.returnToSettings(),
    openDetailDirectory: (): void => host.openFullDirectory(),
    openReaderControlDirectory: host.openReaderControlDirectory,
    feedback: (message: string): void => host.showOfflineDownloadFeedback(message),
  };
}

export function buildBookshelfScenePorts(
  host: BookshelfScenePortHost,
  owner: ReaderRuntimeOwner | undefined,
  mounting: number,
): BookshelfScenePorts {
  return {
    isCurrent: (navigation: number): boolean => host.isCurrentBookshelfPresentation(navigation, owner, mounting),
    isInteractive: (navigation: number): boolean => host.isInteractiveBookshelfPresentation(navigation, owner, mounting),
    registerMore: (handler: (() => void) | undefined, identity: string, navigation: number): void => {
      if (handler === undefined || (owner === host.mountedOwner() && mounting === host.mounting() &&
        navigation === host.navigationGeneration())) host.librarySearch.bindShelfMore(identity, navigation, mounting, handler);
    },
    registerBack: (handler: (() => boolean) | undefined, identity: string, navigation: number): void => {
      host.registerTemporaryBackBridge('bookshelf', navigation, owner, handler, identity);
    },
    measureContinueCard: (rect: ReaderSurfaceRect | undefined, navigation: number, bookKey: string): void => {
      if (owner === undefined || owner !== host.mountedOwner() || !host.isCurrentRuntime(owner) ||
        host.retired() || mounting !== host.mounting() ||
        navigation !== host.navigationGeneration() || (host.route() !== 'bookshelf' && host.route() !== 'search')) return;
      host.librarySearch.measureContinueCard(rect, navigation, mounting, bookKey, host.shelfRead.snapshot.continueReading);
    },
    prepareVisibleBooks: (books: ShelfBook[]): void => host.prepareVisibleReadingBooks(books),
    openDestination: (destination: BookshelfSceneDestination): void => {
      switch (destination) {
        case 'search': host.libraryJourney.openSearch('empty-shelf'); break;
        case 'discover': host.openDiscover(); break;
        case 'settings': host.settingsNavigation.openSettings(); break;
        case 'bookshelfSettings': host.settingsNavigation.openBookshelfSettings(); break;
        case 'bookshelfManagement': host.libraryJourney.openBookshelfManagement(); break;
        case 'downloads': host.downloadNavigation.open(); break;
      }
    },
    openBook: (selection: ShelfBook): void => host.openShelfBook(selection),
    openSelection: (book?: ShelfBook): void => host.libraryJourney.openBookshelfMultiSelect(book),
    openBookInfo: (book: ShelfBook, focus?: BookshelfDetailReturnFocus): void =>
      host.navigationOwner.openBookshelfDetail(focus, (): void => host.openShelfBookInfo(book)),
    takeDetailReturnFocus: (navigation: number): BookshelfDetailReturnFocus | undefined =>
      host.navigationOwner.takeReturnedBookshelfFocus(navigation),
    openGroup: (book: ShelfBook, focusTarget?: string): void => host.libraryJourney.openShelfGroup(book, focusTarget),
    checkCatalog: host.checkBookshelfCatalog,
    reconcileCatalog: host.reconcileBookshelfCatalog,
  };
}

export function buildDetailScenePorts(host: DetailScenePortHost): BookshelfDetailScenePorts {
  return {
    captureAction: (identity: string): (() => boolean) => {
      const owner = host.mountedOwner();
      return (): boolean => host.isCurrentDetailPresentation(identity, owner);
    },
    captureDocumentSave: (identity: string): (() => boolean) => {
      const owner = host.mountedOwner();
      return (): boolean => host.detailOwnsRoute() && owner !== undefined &&
        host.mountedOwner() === owner && host.isCurrentRuntime(owner) && host.detailShelf.isCurrent(identity);
    },
    retainedShareFile: async (bookId: string, current: () => boolean): Promise<string | undefined> => {
      const owner = host.currentReadingRuntime();
      return owner === undefined || !current() ? undefined : owner.localBooks.retainedLocalBookSourcePath(bookId, current);
    },
    openReading: (chapterIndex?: number): void => host.openReading(chapterIndex),
    openDirectory: (): void => host.openFullDirectory(),
    retryCatalog: (): void => {
      const owner = host.currentReadingRuntime();
      if (owner !== undefined) host.readingEntry.retryDirectoryCatalog(owner);
    },
    openSourceSwitch: (focusId?: string): void => host.openDetailSourceSwitch(focusId),
    openDownloads: (): void => host.downloadNavigation.open(),
    openGroup: (identity: string, focusId?: string): void => { void host.openCurrentDetailGroup(identity, focusId); },
    projectCurrentChapter: (identity: string): void => {
      const owner = host.mountedOwner();
      const current = (): boolean => host.isCurrentDetailPresentation(identity, owner);
      if (current()) host.readingEntry.projectDetailDirectoryPosition(owner, host.shelfRead.snapshot.books, current);
    },
    projectGroup: (identity: string): void => {
      const owner = host.mountedOwner(), mounting = host.mounting();
      if (owner === undefined || !host.detailShelf.isCurrent(identity)) return;
      host.readingEntry.projectDetailGroup(owner,
        (): boolean => host.mountedOwner() === owner && host.mounting() === mounting && host.isCurrentRuntime(owner));
    },
    registerMoreBack: (handler: (() => boolean) | undefined, identity: string): void => {
      host.registerDetailMoreBack(handler, identity);
    },
    coverChange: buildCoverChangeScenePorts(host),
    back: (): void => { host.onBackPress(); },
  };
}

function readEnabledSources(raw: Object | undefined, contentKind: string | undefined): CoverDiscoverySource[] {
  if (!Array.isArray(raw)) throw new Error('source.list returned invalid data');
  const wantComic = contentKind === 'manga';
  const sources: CoverDiscoverySource[] = [];
  const entries = raw as Array<Object | null | undefined>;
  for (let index = 0; index < entries.length; index += 1) {
    const item = entries[index];
    if (item === null || item === undefined || typeof item !== 'object' || Array.isArray(item)) continue;
    const record = item as Record<string, Object>;
    const id = record['sourceId'];
    if (record['enabled'] !== true || typeof id !== 'string' || id.trim().length === 0) continue;
    const sourceId = id.trim();
    const rawName = record['name'];
    const sourceName = typeof rawName === 'string' && rawName.trim().length > 0 ? rawName.trim() : sourceId;
    const rawBaseUrl = record['baseUrl'];
    const baseUrl = typeof rawBaseUrl === 'string' ? rawBaseUrl : undefined;
    const rawBookSource = record['bookSource'];
    const bookSource = rawBookSource !== null && rawBookSource !== undefined && typeof rawBookSource === 'object' &&
      !Array.isArray(rawBookSource) ? rawBookSource as Record<string, Object> : undefined;
    const rawTopGroup = record['bookSourceGroup'];
    const rawNestedGroup = bookSource !== undefined ? bookSource['bookSourceGroup'] : undefined;
    const group = typeof rawTopGroup === 'string' && rawTopGroup.trim().length > 0 ? rawTopGroup :
      (typeof rawNestedGroup === 'string' ? rawNestedGroup : undefined);
    let bookSourceType: Object | undefined = record['bookSourceType'];
    if ((bookSourceType === undefined || bookSourceType === null ||
      (typeof bookSourceType === 'string' && bookSourceType.trim().length === 0)) && bookSource !== undefined) {
      bookSourceType = bookSource['bookSourceType'];
    }
    const category = classifyReaderSource({ bookSourceType, name: sourceName, group, sourceId, baseUrl });
    if (!readerSourceCategoryIsReadable(category) || (category === 'comic') !== wantComic) continue;
    const decodeJs = bookSource !== undefined ? bookSource['coverDecodeJs'] : undefined;
    const needsDecode = typeof decodeJs === 'string' && decodeJs.trim().length > 0;
    sources.push({ sourceId, sourceName, needsDecode });
  }
  return sources;
}

interface ActivationGenerationState {
  generation: number;
}

interface TrackedOwnerActivation {
  readonly owner: ReaderRuntimeOwner;
  readonly state: ActivationGenerationState;
  readonly dispose: () => void;
}

interface CoverCommitOrigin {
  readonly owner: ReaderRuntimeOwner;
  readonly activation: TrackedOwnerActivation;
  readonly activationGeneration: number;
  readonly sourceId: string;
  readonly bookId: string;
}

function buildCoverChangeScenePorts(host: DetailScenePortHost): CoverChangeScenePorts {
  const draftPaste = new ReaderClipboardDraftPaste();
  let trackedActivation: TrackedOwnerActivation | undefined = undefined;
  const receiptOrigins = new WeakMap<CoverCommitReceipt, CoverCommitOrigin>();
  const ensureActivation = (owner: ReaderRuntimeOwner): TrackedOwnerActivation => {
    if (trackedActivation !== undefined && trackedActivation.owner === owner) {
      return trackedActivation;
    }
    trackedActivation?.dispose();
    const state: ActivationGenerationState = { generation: 0 };
    const dispose = registerLibraryActivationCacheReset((): void => {
      state.generation += 1;
    }, owner);
    const tracked: TrackedOwnerActivation = { owner, state, dispose };
    trackedActivation = tracked;
    return tracked;
  };
  const resolveSameLibraryOrigin = (
    receipt: CoverCommitReceipt | undefined,
    target: CoverCommitTarget | undefined,
  ): CoverCommitOrigin | undefined => {
    const origin = receipt !== undefined ? receiptOrigins.get(receipt) : undefined;
    if (origin === undefined) return undefined;
    if (target !== undefined && (origin.sourceId !== target.sourceId || origin.bookId !== target.bookId)) {
      return undefined;
    }
    if (host.currentReadingRuntime() !== origin.owner) return undefined;
    if (trackedActivation !== origin.activation || origin.activation.state.generation !== origin.activationGeneration) {
      return undefined;
    }
    return origin;
  };
  const gatewayFor = (): CoverChangeGateway | undefined => {
    const owner = host.currentReadingRuntime();
    if (owner === undefined) return undefined;
    return new CoverChangeGateway({
      request: (method, params, options) => owner.request(method, params, options),
    });
  };
  return {
    discover: async (
      query: CoverDiscoveryQuery,
      sources: CoverDiscoverySource[],
      onProgress: (update: CoverDiscoveryUpdate) => void,
      shouldCancel: () => boolean,
    ): Promise<CoverDiscoveryResult> => {
      const gateway = gatewayFor();
      if (gateway === undefined) throw new Error('COVER_CHANGE_RUNTIME_UNAVAILABLE');
      return gateway.discover(query, sources, onProgress, shouldCancel);
    },
    commit: async (input: CoverCommitInput): Promise<CoverCommitReceipt> => {
      const owner = host.currentReadingRuntime();
      if (owner === undefined) throw new Error('COVER_CHANGE_RUNTIME_UNAVAILABLE');
      const activation = ensureActivation(owner);
      const activationGeneration = activation.state.generation;
      const gateway = new CoverChangeGateway({
        request: (method, params, options) => owner.request(method, params, options),
      });
      const receipt = await gateway.commit(input);
      receiptOrigins.set(receipt, {
        owner,
        activation,
        activationGeneration,
        sourceId: input.sourceId,
        bookId: input.bookId,
      });
      return receipt;
    },
    listEnabledSources: async (contentKind: string | undefined, shouldCancel: () => boolean): Promise<CoverDiscoverySource[]> => {
      const owner = host.currentReadingRuntime();
      if (owner === undefined) throw new Error('COVER_CHANGE_RUNTIME_UNAVAILABLE');
      const result = await owner.request('source.list', { enabledOnly: true, includeBookSource: true }, { shouldCancel });
      return readEnabledSources(result.data['sources'] as Object | undefined, contentKind);
    },
    resolveCandidateCover: async (
      candidate: CoverCandidateView,
      isCurrent: () => boolean,
    ): Promise<CoverCandidateResolveResult> => {
      const owner = host.currentReadingRuntime();
      if (owner === undefined || !candidate.needsDecode) return { url: candidate.coverUrl };
      if (owner.supportsCoreCapability?.('cover.decode.transfer.v1') !== true) {
        return { url: candidate.coverUrl };
      }
      const resolved = await owner.coverDecodeGateway.resolveCover(
        { sourceId: candidate.sourceId, imageUrl: candidate.coverUrl },
        isCurrent,
      );
      if (resolved.kind === 'decoded') {
        return { url: resolved.fileUri, transferId: resolved.transferId };
      }
      const directRequest = resolved.request as Record<string, Object>;
      const directUrl = directRequest['url'];
      return {
        url: typeof directUrl === 'string' && directUrl.trim().length > 0 ? directUrl.trim() : candidate.coverUrl,
      };
    },
    releaseDecodedCover: (transferId: string): void => {
      const owner = host.currentReadingRuntime();
      if (owner !== undefined) {
        void owner.coverDecodeGateway.release(transferId).catch((): void => {});
      }
    },
    onCoverUpdated: (receipt: CoverCommitReceipt, target?: CoverCommitTarget): void => {
      const origin = resolveSameLibraryOrigin(receipt, target);
      if (origin === undefined) return;
      host.readingEntry.applyCoverReceipt(origin.owner, receipt, {
        sourceId: origin.sourceId,
        bookId: origin.bookId,
      });
      host.refreshBookshelf();
    },
    onCommittedShelfRefresh: (target: CoverCommitTarget, receipt?: CoverCommitReceipt): void => {
      const origin = resolveSameLibraryOrigin(receipt, target);
      if (origin === undefined) return;
      host.refreshBookshelf();
    },
    openSourceManagement: (): void => host.openSourceManagement(),
    pasteClipboard: (
      authorized: boolean,
      isCurrent: () => boolean,
      onText: (text: string) => void,
      onProblem: (message: string) => void,
    ): Promise<void> => draftPaste.paste(
      authorized,
      isCurrent,
      onText,
      (problem: ReaderClipboardPasteProblem): void => onProblem(readerClipboardPasteMessage(problem)),
    ),
    retireClipboardPaste: (): void => draftPaste.retire(),
    dispose: (): void => {
      trackedActivation?.dispose();
      trackedActivation = undefined;
    },
  };
}

export function dispatchAppBackDestination(host: AppBackDestinationHost, target: ReaderBackTarget): void {
  switch (target) {
    case 'bookshelf':
      host.libraryJourney.returnToBookshelf(undefined, !host.wideSettings() ? undefined : 'tab');
      break;
    case 'leaveSelection': host.libraryJourney.backFromSelection(); break;
    case 'bookshelfSettingsOrigin': host.settingsNavigation.returnFromBookshelfSettings(); break;
    case 'generalSettingsHome': host.setSettingsSection('home'); break;
    case 'settings': host.settingsNavigation.returnToSettings(); break;
    case 'searchMode': host.libraryJourney.back(); break;
    case 'sourceManagement': host.sourceNavigation.returnToManagement(); break;
    case 'sourceOrigin': host.sourceNavigation.returnFromManagement(); break;
    case 'downloadsOrigin': host.downloadNavigation.returnFromDownloads(); break;
    case 'rulesOrigin': host.settingsNavigation.returnFromRulesManagement(); break;
    case 'directoryOrigin': host.closeDirectory(); break;
    case 'readerExit': host.requestReadingExit(); break;
    case 'detailExit': host.handleDetailBack(); break;
  }
}

export function openAppSettingsDestination(host: AppSettingsDestinationHost, destination: SettingsDestination): void {
  switch (destination) {
    case 'source': host.sourceNavigation.openManagement(); break;
    case 'rulesManagement': host.settingsNavigation.openRulesManagement(); break;
    case 'sync': host.openSync(); break;
    case 'bookshelfSettings': host.settingsNavigation.openBookshelfSettings(); break;
    case 'downloads': host.downloadNavigation.open(); break;
    case 'discover': host.openDiscover(); break;
  }
}
