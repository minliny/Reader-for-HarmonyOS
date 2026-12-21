import type { ReaderRuntimeOwner } from '../app/ReaderRuntimeOwner';
import type { ReaderNavigation, ReaderRoute } from '../app/navigation/ReaderNavigation';
import type { ReaderRootTitleBarActionHost } from '../app/navigation/ReaderRootTitleBarActionPolicy';
import type { ReaderLibraryAcquisitionBinding } from '../app/composition/ReaderLibraryAcquisitionBinding';
import type { ReaderLibraryJourney } from '../app/composition/ReaderLibraryJourney';
import {
  BookshelfScene,
  type BookshelfScenePorts,
  BookshelfDetailScene,
  type BookshelfDetailScenePorts,
} from '../features/bookshelf/ui/BookshelfScene';
import type {
  BookshelfReadPresentation,
  BookshelfDetailPresentation,
  BookshelfMutationPresentation,
} from '../features/bookshelf/presentation/BookshelfPresentations';
import type { ReaderDirectoryJourney } from '../app/composition/ReaderDirectoryJourney';
import { LibrarySearchPresentation, type LibrarySearchMode } from '../features/search/presentation/LibrarySearchPresentation';
import { LibrarySearchResults } from '../features/search/ui/LibrarySearchResults';
import { ReaderLibrarySearchSurface } from '../features/search/ui/ReaderLibrarySearchSurface';
import type { SearchHost } from '../features/search/application/SearchHost';
import type { SearchBook } from '../features/search/application/SearchGateway';
import type { ReadingEntryPresentation } from '../features/reading/presentation/ReadingEntryPresentation';
import { DetailDirectoryScene } from '../features/reading/ui/DetailDirectoryScene';
import type { ReaderSecondaryChrome } from '../ui/chrome/ReaderSecondaryChrome';
import { READER_LAYOUT_DEBUG_BUILD } from '../ui/foundation/ReaderLayoutInvariantSignals';

export interface AppPrimaryScope {
  readonly route: ReaderRoute;
  readonly navigation: number;
  readonly mounting: number;
  readonly owner: ReaderRuntimeOwner | undefined;
  readonly expanded: boolean;
  readonly foreground: boolean;
  readonly covered: boolean;
  readonly reduceMotion: boolean;
}

export interface AppPrimaryPresentations {
  readonly read: BookshelfReadPresentation;
  readonly mutations: BookshelfMutationPresentation;
  readonly search: LibrarySearchPresentation;
  readonly entry: ReadingEntryPresentation;
  readonly detail: BookshelfDetailPresentation;
}

export interface AppPrimaryActions {
  readonly current: () => AppPrimaryScope;
  readonly manageSourcesFromSearch: () => void;
  readonly openDetailSourceSwitch: () => void;
  readonly onBack: () => boolean;
  readonly shelfPreparing: boolean;
  readonly bookshelfAcceptsInput: boolean;
  readonly detailIsForeground: boolean;
  readonly detailDirectoryActive: boolean;
  readonly bookshelfPorts: (owner: ReaderRuntimeOwner | undefined, mounting: number) => BookshelfScenePorts;
  readonly detailPorts: () => BookshelfDetailScenePorts;
}

export interface AppPrimaryRouteInput {
  readonly paint: ReaderRoute;
  readonly scope: AppPrimaryScope;
  readonly headerTopSafeInset?: number;
  readonly secondaryChrome?: ReaderSecondaryChrome;
  readonly isActiveDestinationLane?: () => boolean;
  readonly presentations: AppPrimaryPresentations;
  readonly actions: AppPrimaryActions;
  readonly navigationOwner: ReaderNavigation;
  readonly libraryJourney: ReaderLibraryJourney;
  readonly acquisition: ReaderLibraryAcquisitionBinding;
  readonly directory: ReaderDirectoryJourney;
  readonly bottomNavigationHeight: number;
  readonly tapBottomScrollTop: boolean;
  readonly floatingActionsHost: ReaderRootTitleBarActionHost;
  readonly renderSearchResults: () => void;
}

function resultsAttached(route: ReaderRoute, search: LibrarySearchPresentation, navigation: ReaderNavigation): boolean {
  return route === 'search' || (search.mode !== 'idle' &&
    (navigation.isSearchDetailJourney() ||
      ((route === 'source' || route === 'sourceTools') && navigation.returns.sourceOrigin().target === 'search')));
}

function resultIdentity(search: LibrarySearchPresentation, mounting: number): string {
  // The search host owns query revision; its publication triggers the paint.
  search.publicationRevision;
  return JSON.stringify([search.identity, search.host.viewState.revision, mounting]);
}

@Component
struct AppPrimarySearchResultsHost {
  @ObjectLink presentation: LibrarySearchPresentation;
  @Prop keyId: string = '';
  @Prop presented: boolean = false;
  @Prop reduceMotion: boolean = false;
  @Prop expandedLayout: boolean = false;
  owner: ReaderRuntimeOwner | undefined = undefined;
  mounting: number = 0;
  host?: SearchHost = undefined;
  actions?: AppPrimaryActions = undefined;
  navigationOwner?: ReaderNavigation = undefined;
  libraryJourney?: ReaderLibraryJourney = undefined;
  acquisition?: ReaderLibraryAcquisitionBinding = undefined;

  build() {
    LibrarySearchResults({
      presentation: this.presentation,
      coordinator: this.acquisition?.coordinator(),
      publicationRevision: this.presentation.publicationRevision,
      headerBottom: this.presentation.headerBottom,
      isCurrent: (): boolean => {
        if (this.actions === undefined || this.navigationOwner === undefined ||
          this.libraryJourney === undefined || this.host === undefined) return false;
        const current = this.actions.current();
        return resultsAttached(current.route, this.presentation, this.navigationOwner) &&
          this.keyId === resultIdentity(this.presentation, current.mounting) &&
          this.libraryJourney.ownsSearchPresentation(this.owner, this.mounting, this.host);
      },
      presented: this.presented,
      isVisible: (): boolean => {
        if (this.actions === undefined) return false;
        const current = this.actions.current();
        return current.route === 'search' && current.foreground && !current.covered;
      },
      reduceMotion: this.reduceMotion,
      expandedLayout: this.expandedLayout,
      onResult: (book: SearchBook, variants: SearchBook[], cover?: string, focusKey?: string): void =>
        this.libraryJourney?.selectResult(book, variants, cover, focusKey),
      onManageSources: (): void => this.actions?.manageSourcesFromSearch(),
    });
  }
}

@Builder
export function AppPrimarySearchResultsSlot($$: AppPrimaryRouteInput) {
  if (resultsAttached($$.scope.route, $$.presentations.search, $$.navigationOwner)) {
    ForEach([resultIdentity($$.presentations.search, $$.scope.mounting)], (key: string): void => {
      AppPrimarySearchResultsHost({
        presentation: $$.presentations.search,
        keyId: key,
        presented: $$.scope.route === 'search' && $$.scope.foreground && !$$.scope.covered,
        reduceMotion: $$.scope.reduceMotion,
        expandedLayout: $$.scope.expanded,
        owner: $$.scope.owner,
        mounting: $$.scope.mounting,
        host: $$.presentations.search.host,
        actions: $$.actions,
        navigationOwner: $$.navigationOwner,
        libraryJourney: $$.libraryJourney,
        acquisition: $$.acquisition,
      });
    }, (key: string): string => key);
  }
}

@Builder
function AppPrimarySearchHeader($$: AppPrimaryRouteInput) {
  ReaderLibrarySearchSurface({
    presentation: $$.presentations.search, mode: $$.presentations.search.mode, identity: $$.presentations.search.identity,
    navigationGeneration: $$.scope.navigation, mounting: $$.scope.mounting,
    moreIdentity: $$.presentations.search.shelfMoreIdentity($$.scope.navigation, $$.scope.mounting),
    animateOnAppear: $$.presentations.search.animateOnAppear, expandedLayout: $$.scope.expanded,
    floatingActionsHost: $$.floatingActionsHost,
    interactive: $$.scope.foreground && !$$.scope.covered,
    idleActionsInteractive: $$.scope.foreground && !$$.scope.covered && $$.actions.bookshelfAcceptsInput,
    headerTopSafeInset: $$.headerTopSafeInset ?? -1,
    continueReading: $$.presentations.read.snapshot.continueReading,
    onHistoryCoverageChanged: (suppressed: boolean, identity: number, generation: number, mounting: number): void =>
      $$.libraryJourney.headerActions($$.scope.owner, $$.presentations.search.host)
        .onHistoryCoverageChanged(suppressed, identity, generation, mounting),
    results: (): void => $$.renderSearchResults(),
    onOpen: (identity: number, generation: number, mounting: number): void =>
      $$.libraryJourney.headerActions($$.scope.owner, $$.presentations.search.host)
        .onOpen(identity, generation, mounting),
    onBack: (identity: number, generation: number, mounting: number): void =>
      $$.libraryJourney.headerActions($$.scope.owner, $$.presentations.search.host)
        .onBack(identity, generation, mounting),
    onInputRequested: (identity: number, generation: number, mounting: number): void =>
      $$.libraryJourney.headerActions($$.scope.owner, $$.presentations.search.host)
        .onInputRequested(identity, generation, mounting),
    onMore: (identity: number, generation: number, mounting: number, moreIdentity: string): void =>
      $$.libraryJourney.headerActions($$.scope.owner, $$.presentations.search.host)
        .onMore(identity, generation, mounting, moreIdentity),
    onHeaderBottom: (height: number, identity: number, measurement: number, generation: number, mounting: number): void =>
      $$.libraryJourney.headerActions($$.scope.owner, $$.presentations.search.host)
        .onHeaderBottom(height, identity, measurement, generation, mounting),
    onSettled: (mode: LibrarySearchMode, identity: number, generation: number, mounting: number): void =>
      $$.libraryJourney.headerActions($$.scope.owner, $$.presentations.search.host)
        .onSettled(mode, identity, generation, mounting),
    onQuery: (keyword: string): void => $$.libraryJourney.search(keyword),
    onManageSources: $$.actions.manageSourcesFromSearch,
    onStop: (): void => {
      const current = $$.actions.current();
      if (current.route === 'search' && current.foreground && !current.covered) {
        $$.presentations.search.host.stop();
        $$.acquisition.coordinator()?.endSearch();
      }
    },
  })
    .customProperty('readerLayoutDebugExcluded', typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD &&
      $$.scope.route !== 'bookshelf' && $$.scope.route !== 'search')
    .hitTestBehavior($$.scope.route === 'search' || $$.actions.bookshelfAcceptsInput ? HitTestMode.Transparent : HitTestMode.None)
    .accessibilityLevel($$.scope.route === 'search' || $$.actions.bookshelfAcceptsInput ? 'auto' : 'no-hide-descendants');
}

/** Paints the app routes that share bookshelf, detail, and library search presentations. */
@Builder
export function AppPrimaryRouteSurface($$: AppPrimaryRouteInput) {
  if ($$.paint === 'bookshelf') {
    ForEach([$$.scope.mounting], (mounting: number): void => {
      BookshelfScene({
        read: $$.presentations.read, mutations: $$.presentations.mutations,
        navigation: $$.scope.navigation,
        searchIdle: $$.presentations.search.mode === 'idle',
        headerTopSafeInset: $$.headerTopSafeInset ?? -1,
        feedbackEnabled: $$.scope.route === 'bookshelf' && !$$.presentations.entry.sessionActive && !$$.actions.shelfPreparing,
        continueCardSuppressed: $$.scope.route === 'search' &&
          $$.presentations.search.continueCardSuppressed($$.scope.navigation, $$.scope.mounting),
        reduceMotion: $$.scope.reduceMotion,
        tapBottomScrollTop: $$.tapBottomScrollTop,
        sharedBottomNavigationHeight: $$.bottomNavigationHeight,
        ports: $$.actions.bookshelfPorts($$.scope.owner, mounting),
      })
        .hitTestBehavior($$.actions.bookshelfAcceptsInput ? HitTestMode.Default : HitTestMode.None)
        .accessibilityLevel($$.actions.bookshelfAcceptsInput ? 'auto' : 'no-hide-descendants')
        .customProperty('readerLayoutDebugExcluded', $$.scope.route !== 'bookshelf');
    }, (mounting: number): string => mounting.toString());
    AppPrimarySearchHeader({
      paint: $$.paint,
      scope: $$.scope,
      headerTopSafeInset: $$.headerTopSafeInset,
      presentations: $$.presentations,
      actions: $$.actions,
      navigationOwner: $$.navigationOwner,
      libraryJourney: $$.libraryJourney,
      acquisition: $$.acquisition,
      directory: $$.directory,
      bottomNavigationHeight: $$.bottomNavigationHeight,
      tapBottomScrollTop: $$.tapBottomScrollTop,
      floatingActionsHost: $$.floatingActionsHost,
      renderSearchResults: $$.renderSearchResults,
    });
  } else if ($$.paint === 'detail') {
    BookshelfDetailScene({
      entry: $$.presentations.entry, detail: $$.presentations.detail,
      identity: $$.presentations.detail.identity(), foreground: $$.actions.detailIsForeground,
      secondaryChrome: $$.secondaryChrome,
      laneActive: $$.isActiveDestinationLane?.() ?? true,
      isActiveLane: $$.isActiveDestinationLane,
      auditDetailRoute: $$.scope.route === 'detail',
      directoryRetained: $$.actions.detailDirectoryActive || $$.navigationOwner.retainsDetailDirectory(),
      headerTopSafeInset: $$.headerTopSafeInset ?? -1,
      mutationEnabled: $$.presentations.entry.book !== undefined &&
        $$.presentations.detail.mutationEnabled($$.presentations.entry.book),
      ports: $$.actions.detailPorts(),
    });
  } else if ($$.paint === 'directory') {
    DetailDirectoryScene({
      reduceMotion: $$.scope.reduceMotion, reading: $$.presentations.entry, secondaryChrome: $$.secondaryChrome,
      laneActive: $$.isActiveDestinationLane?.() ?? true,
      isActiveLane: $$.isActiveDestinationLane,
      headerTopSafeInset: $$.headerTopSafeInset ?? -1,
      operations: $$.directory.operations,
      navigation: $$.directory.navigationPorts(),
      interactive: $$.directory.isOpeningCurrent($$.presentations.entry.detailDirectoryPresentationGeneration, 'detail'),
      mangaDownloadEnabled: $$.presentations.entry.book?.contentKind === 'manga' &&
        $$.scope.owner?.supportsCoreCapability('manga.offline.v1') === true,
      isOpeningCurrent: (opening: number): boolean => $$.directory.isOpeningCurrent(opening, 'detail'),
      onRetryCatalog: (): void => $$.directory.retryDetailCatalog(),
      onSwitchSource: $$.actions.openDetailSourceSwitch,
      onTemporaryBackBridge: (handler: (() => boolean) | undefined, identity: string, opening: number): void =>
        $$.directory.registerBack('detail', opening, handler, identity),
      onBack: (): void => $$.directory.close(),
    }).width('100%').height('100%')
      .hitTestBehavior($$.actions.detailDirectoryActive ? HitTestMode.Default : HitTestMode.None)
      .accessibilityLevel($$.actions.detailDirectoryActive ? 'auto' : 'no-hide-descendants');
  }
}
