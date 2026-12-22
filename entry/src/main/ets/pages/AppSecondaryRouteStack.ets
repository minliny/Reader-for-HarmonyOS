import type { ReaderRuntimeOwner } from '../app/ReaderRuntimeOwner';
import { isReaderProductSurfaceEnabled } from '../app/ReaderProductScope';
import { SettingsScenes, type SettingsDestination } from '../app/composition/SettingsScenes';
import { rulesManagementImportFocus, RulesManagementSurface } from '../features/settings/ui/RulesManagementPage';
import { SharedDownloadScene } from '../features/downloads/ui/SharedDownloadScene';
import { SourceJourneySurface } from '../features/source/ui/SourceJourneySurface';
import { ReaderWideSettingsShell } from '../features/settings/ui/ReaderWideSettingsShell';
import { DiscoverSurface } from '../features/discover/ui/DiscoverSurface';
import { BookshelfMultiSelectSurface, BookshelfManagementSurface } from '../features/bookshelf/ui/BookshelfSecondary';
import { SyncSurface } from '../features/sync/ui/SyncSurface';
import { ReaderRouteStackSurface, type ReaderRouteSurfaceKey } from '../app/navigation/ReaderRouteStackSurface';
import type { ReaderTransitionPlan } from '../app/navigation/ReaderTransitionPlan';
import type { ReaderRoute, ReaderRouteMotionKind, SettingsSection, TemporaryBackScope } from '../app/navigation/ReaderNavigation';
import type { ReaderRootTitleBarActionHost } from '../app/navigation/ReaderRootTitleBarActionPolicy';
import type { ReaderRouteHeaderMode } from '../app/navigation/ReaderRouteChromePolicy';
import type { ReaderSecondaryChrome } from '../ui/chrome/ReaderSecondaryChrome';
import type { AppRouteCoordinator } from '../app/AppRouteCoordinator';
import type { ReaderNativeAlertOptions } from '../ui/platform/ReaderNativeAlertOwner';
import { readerAppColor } from '../ui/foundation/ReaderAppColors';
import { readerPageAreaLength } from '../ui/layout/ReaderPageShell';
import type { ArkWebInteractiveBounds } from '../ui/platform/ArkWebExecutionHost';
import type { SettingsPane } from '../features/settings/presentation/SettingsNavigationItems';
import type { SettingsPresentation, SettingsRoute } from '../features/settings/presentation/SettingsPresentation';
import type { RulesManagementPresentation } from '../features/settings/presentation/RulesManagementPresentation';
import type { DiscoverBook } from '../features/discover/application/DiscoverGateway';
import type { DiscoverScenePresentation } from '../features/discover/presentation/DiscoverScenePresentation';
import type { SyncPresentation } from '../features/sync/presentation/SyncPresentation';
import type { SourceJourneyPresentation } from '../features/source/presentation/SourceJourneyPresentation';
import type { DownloadReadingEntry, SharedDownloadPresentation } from '../features/downloads/presentation/SharedDownloadPresentation';
import type {
  BookshelfManagementPresentation,
  BookshelfMutationPresentation,
  BookshelfGroupPresentation,
} from '../features/bookshelf/presentation/BookshelfPresentations';
import type { JsonImportPresentation } from '../app/composition/JsonImportPresentation';

export interface AppSecondaryScope {
  readonly route: ReaderRoute;
  readonly generation: number;
  readonly instance: number;
  readonly mounting: number;
  readonly owner: ReaderRuntimeOwner | undefined;
  readonly foreground: boolean;
  readonly covered: boolean;
  readonly section: SettingsSection;
  readonly sourceOpening: number;
  readonly sourceToolsOpening: number;
  readonly discoverOpening: number;
  readonly rulesOpening: number;
  readonly syncOpening: number;
  readonly expandedLayout: boolean;
  readonly reduceMotion: boolean;
  readonly footerHeight: number;
  readonly settingsScrollTop: number;
}

export interface AppSecondaryPresentations {
  readonly selection: BookshelfMutationPresentation;
  readonly groups: BookshelfGroupPresentation;
  readonly shelfManagement: BookshelfManagementPresentation;
  readonly discover: DiscoverScenePresentation;
  readonly settings: SettingsPresentation;
  readonly downloads: SharedDownloadPresentation;
  readonly rules: RulesManagementPresentation;
  readonly source: SourceJourneyPresentation;
  readonly sync: SyncPresentation;
  readonly json: JsonImportPresentation;
}

export interface AppSecondaryActions {
  readonly current: () => AppSecondaryScope;
  readonly navigateBack: () => boolean;
  readonly showBookshelf: () => void;
  readonly showSettings: () => void;
  readonly showDiscover: () => void;
  readonly openDiscoverBook: (generation: number, book: DiscoverBook) => void;
  readonly returnToSettings: () => void;
  readonly returnFromRules: () => void;
  readonly settingsPaintCurrent: (route: SettingsRoute, section?: SettingsSection) => boolean;
  readonly settingsInput: (route: SettingsRoute) => boolean;
  readonly selectSettingsSection: (section: SettingsSection) => void;
  readonly openSettingsDestination: (destination: SettingsDestination) => void;
  readonly rulesIdentity: (generation: number, mounting: number) => string;
  readonly sourceIdentity: (generation: number, mounting: number, route: 'source' | 'sourceTools') => string;
  readonly setSourceBackBlocked: (route: 'source' | 'sourceTools', identity: string, blocked: boolean,
    openingCurrent: boolean, identityCurrent: boolean) => void;
  readonly sourceBounds: (bounds: ArkWebInteractiveBounds) => void;
  readonly captureSourceSearch: () => (() => void) | undefined;
  readonly confirmSourceDelete: (options: ReaderNativeAlertOptions, current: () => boolean) => void;
  readonly registerTemporaryBack: (scope: TemporaryBackScope, generation: number,
    owner: ReaderRuntimeOwner | undefined, handler: (() => boolean) | undefined, identity: string,
    blocksSettingsSwitch?: () => boolean) => void;
  readonly readDownload: (entry: DownloadReadingEntry) => void;
  readonly downloadFeedback: (message: string) => void;
  readonly bookshelfFeedback: (message: string, current: () => boolean) => void;
}

export interface AppSecondaryRouteInput {
  readonly paint: ReaderRoute;
  readonly embeddedWide: boolean;
  readonly headerTopSafeInset: number;
  readonly headerMode?: ReaderRouteHeaderMode;
  readonly secondaryChrome?: ReaderSecondaryChrome;
  readonly paneSection?: 'general' | 'backup' | 'about';
  readonly scope: AppSecondaryScope;
  readonly presentations: AppSecondaryPresentations;
  readonly actions: AppSecondaryActions;
  readonly coordinator: AppRouteCoordinator;
  readonly settingsDestinationPresenceChange: (identity: string, present: boolean) => void;
  readonly floatingActionsHost: ReaderRootTitleBarActionHost;
  readonly isActiveRootLane?: () => boolean;
}

export interface AppWideSettingsRouteInput {
  readonly pane: SettingsPane;
  readonly lane: ReaderRouteSurfaceKey;
  readonly motion: ReaderRouteMotionKind | 'none';
  readonly transitionPlan?: ReaderTransitionPlan;
  readonly foreground: boolean;
  readonly scheme: string;
  readonly reduceMotion: boolean;
  readonly collapsed: boolean;
  readonly interactive: boolean;
  readonly backGestureEnabled: boolean;
  readonly footerHeight: number;
  readonly toggleCollapsed: () => void;
  readonly onPane: (pane: SettingsPane) => void;
  readonly routeContent: (route: ReaderRouteSurfaceKey, chrome?: ReaderSecondaryChrome, isActiveRootLane?: () => boolean) => void;
  readonly renderStackContent: (params: AppWideSettingsStackParams) => void;
  readonly onBack: () => boolean;
}

export interface AppWideSettingsStackParams {
  readonly input: AppWideSettingsRouteInput;
  readonly width: number;
}

@Builder
function AppWideSettingsStackInner($$: AppWideSettingsStackParams) {
  ReaderRouteStackSurface({
    route: $$.input.lane, surfaceId: 'reader-wide-settings-route-stack',
    routeMotion: $$.input.foreground ? $$.input.motion : 'none',
    transitionPlan: $$.input.transitionPlan,
    reduceMotion: $$.input.reduceMotion,
    viewportWidth: $$.width, backGestureEnabled: $$.input.backGestureEnabled,
    content: $$.input.routeContent,
    onBack: $$.input.onBack,
  }).width('100%').height('100%')
    .backgroundColor(readerAppColor('app.window.background', $$.input.scheme));
}

@Builder
export function AppWideSettingsStackContent($$: AppWideSettingsStackParams) {
  AppWideSettingsStackInner({ input: $$.input, width: $$.width });
}

@Builder
export function AppWideSettingsRoute($$: AppWideSettingsRouteInput) {
  ReaderWideSettingsShell({
    pane: $$.pane, collapsed: $$.collapsed, interactive: $$.interactive,
    sharedBottomNavigationHeight: $$.footerHeight,
    onToggle: $$.toggleCollapsed, onPane: $$.onPane,
    content: (width: number): void => $$.renderStackContent({ input: $$, width }),
  });
}

/** Paint the selected route using its owning presentation and its original opening key. */
@Builder
export function AppSecondaryRouteStack($$: AppSecondaryRouteInput) {
  if ($$.paint === 'bookshelfSettings' || $$.paint === 'settings') {
    SecondarySettingsScene($$);
  } else if ($$.paint === 'bookshelfMultiSelect') {
    BookshelfMultiSelectSurface({
      presentation: $$.presentations.selection,
      headerTopSafeInset: $$.headerTopSafeInset,
      secondaryChrome: $$.secondaryChrome,
      chromeMode: $$.headerMode === 'floatingPill' ? 'floatingPill' : $$.headerMode === 'nativeEdge' ? 'nativeEdge' : 'auto',
      isInputAllowed: (identity: number): boolean => {
        const current = $$.actions.current();
        return current.foreground && !current.covered &&
          $$.presentations.selection.selectionActionEnabled(identity);
      },
      onCancel: (identity: number): void => {
        if ($$.presentations.selection.selectionActionEnabled(identity)) $$.actions.showBookshelf();
      },
      onRemoveSelected: (identity: number, keys: string[]): void =>
        $$.presentations.selection.requestSelectionRemoval(identity, keys),
      onGroupSelected: (identity: number, keys: string[]): void => {
        const scope = $$.actions.current();
        const owner = scope.owner;
        if (owner === undefined || scope.covered || !scope.foreground ||
          $$.presentations.json.opening !== undefined ||
          $$.presentations.selection.snapshot.importPresentation !== undefined ||
          !$$.presentations.selection.isSelectionCurrent(identity)) return;
        const selected = $$.presentations.selection.selection.books.filter((book): boolean =>
          keys.includes(`${book.sourceId}\u0000${book.bookId}`));
        const routeIdentity = `bookshelf-multi-select:${identity}`;
        const current = (): boolean => {
          const active = $$.actions.current();
          return active.route === 'bookshelfMultiSelect' && active.foreground && !active.covered &&
            $$.presentations.json.opening === undefined &&
            $$.presentations.selection.snapshot.importPresentation === undefined &&
            active.owner === owner && active.instance === scope.instance &&
            $$.presentations.selection.isSelectionCurrent(identity);
        };
        $$.presentations.groups.openMany(owner, selected, routeIdentity, current, (): void => {
          $$.actions.showBookshelf();
        }, (message: string, admitted: () => boolean): void => {
          if (admitted()) $$.actions.bookshelfFeedback(message, admitted);
        }, 'reader-bookshelf-multiselect-group', current);
      },
    });
  } else if ($$.paint === 'bookshelfManagement') {
    BookshelfManagementSurface({ presentation: $$.presentations.shelfManagement, headerTopSafeInset: $$.headerTopSafeInset,
      secondaryChrome: $$.secondaryChrome, onBack: $$.actions.showBookshelf });
  } else if (isReaderProductSurfaceEnabled('discover') && $$.paint === 'discover') {
    DiscoverSurface({
      presentation: $$.presentations.discover,
      identity: $$.coordinator.extensionIdentity($$.scope.instance, $$.scope.mounting, $$.scope.discoverOpening, 'discover'),
      expandedLayout: $$.scope.expandedLayout, headerTopSafeInset: $$.headerTopSafeInset,
      sharedBottomNavigationHeight: $$.scope.footerHeight,
      floatingActionsHost: $$.floatingActionsHost,
      onBack: $$.actions.showBookshelf,
      onSettings: $$.actions.showSettings,
      onOpenBook: (book: DiscoverBook): void => $$.actions.openDiscoverBook($$.actions.current().generation, book),
    });
  } else if ($$.paint === 'downloads') {
    SharedDownloadScene({
      presentation: $$.presentations.downloads, reduceMotion: $$.scope.reduceMotion, headerTopSafeInset: $$.headerTopSafeInset,
      active: $$.scope.route === 'downloads', isPaintCurrent: (): boolean => $$.actions.current().route === 'downloads',
      covered: $$.scope.covered, embeddedWide: $$.embeddedWide,
      secondaryChrome: $$.secondaryChrome,
      onTemporaryBackBridge: (handler: (() => boolean) | undefined, identity: string,
        blocksSettingsSwitch?: () => boolean): void => {
        const current = $$.actions.current();
        $$.actions.registerTemporaryBack('downloads', $$.scope.generation, current.owner, handler, identity, blocksSettingsSwitch);
      },
      onBack: (): void => { $$.actions.navigateBack(); },
      onRead: $$.actions.readDownload,
      onFeedback: $$.actions.downloadFeedback,
    });
  } else if ($$.paint === 'rulesManagement') {
    SecondaryRulesScene($$);
  } else if ($$.paint === 'source' || $$.paint === 'sourceTools') {
    // Advancing the navigation generation retires business actions before the
    // route changes. Preserve the covered lane's viewport until a real return.
    SecondarySourceScene($$);
  } else if (isReaderProductSurfaceEnabled('sync') && $$.paint === 'sync') {
    SyncSurface({
      presentation: $$.presentations.sync,
      secondaryChrome: $$.secondaryChrome,
      headerTopSafeInset: $$.headerTopSafeInset,
      identity: $$.coordinator.extensionIdentity($$.scope.instance, $$.scope.mounting, $$.scope.syncOpening, 'sync'),
      activeRootLane: $$.isActiveRootLane?.() === true,
      expandedLayout: $$.scope.expandedLayout, embeddedWide: $$.embeddedWide,
      onBack: $$.actions.returnToSettings,
    });
  }
}

@Builder
function SecondarySettingsScene($$: AppSecondaryRouteInput) {
  SettingsScenes({
    presentation: $$.presentations.settings, route: $$.paint as SettingsRoute,
    section: $$.paneSection ?? $$.scope.section,
    active: $$.actions.settingsPaintCurrent($$.paint as SettingsRoute, $$.paneSection),
    isPaintCurrent: (): boolean => $$.actions.settingsPaintCurrent($$.paint as SettingsRoute, $$.paneSection),
    expandedLayout: $$.scope.expandedLayout, embeddedWide: $$.embeddedWide, generation: $$.scope.generation,
    sharedBottomNavigationHeight: $$.scope.footerHeight, homeScrollTopRequest: $$.scope.settingsScrollTop,
    headerTopSafeInset: $$.headerTopSafeInset,
    secondaryChrome: $$.secondaryChrome,
    onDestinationPresenceChange: $$.settingsDestinationPresenceChange,
    isInputAllowed: (): boolean => $$.actions.settingsInput($$.paint as SettingsRoute),
    onTemporaryBackBridge: (handler: (() => boolean) | undefined, identity: string,
      blocksSettingsSwitch?: () => boolean): void => {
      const current = $$.actions.current();
      $$.actions.registerTemporaryBack('settings', $$.scope.generation, current.owner, handler, identity, blocksSettingsSwitch);
    },
    onSectionChange: $$.actions.selectSettingsSection,
    onBack: (): void => {
      if ($$.paint === 'bookshelfSettings') $$.actions.navigateBack();
      else $$.actions.showBookshelf();
    },
    onOpen: $$.actions.openSettingsDestination,
  });
}

@Builder
function SecondaryRulesScene($$: AppSecondaryRouteInput) {
  RulesManagementSurface({
    presentation: $$.presentations.rules,
    identity: $$.actions.rulesIdentity($$.scope.rulesOpening, $$.scope.mounting),
    activeRootLane: $$.isActiveRootLane?.() === true,
    inputEnabled: $$.scope.foreground && !$$.scope.covered && $$.presentations.json.opening === undefined,
    embeddedWide: $$.embeddedWide,
    headerTopSafeInset: $$.headerTopSafeInset,
    secondaryChrome: $$.secondaryChrome,
    onTemporaryBackBridge: (handler: (() => boolean) | undefined, bridgeIdentity: string,
      blocksSettingsSwitch?: () => boolean): void => {
      const current = $$.actions.current();
      $$.actions.registerTemporaryBack('rulesManagement', $$.scope.generation, current.owner, handler,
        bridgeIdentity, blocksSettingsSwitch);
    },
    onBack: $$.actions.returnFromRules,
    onImport: (identity: string): void => {
      $$.presentations.json.openRuleBundle($$.presentations.rules, identity,
        rulesManagementImportFocus(identity, $$.embeddedWide));
    },
  }).enabled($$.presentations.json.opening === undefined)
    .accessibilityLevel($$.presentations.json.opening === undefined ? 'auto' : 'no-hide-descendants');
}

@Builder
function SecondarySourceScene(input: AppSecondaryRouteInput) {
  ForEach([input.paint === 'sourceTools' ? input.scope.sourceToolsOpening : input.scope.sourceOpening],
    (generation: number): void => {
      SourceJourneySurface({
        presentation: input.presentations.source,
        identity: input.actions.sourceIdentity(generation, input.scope.mounting,
          input.paint === 'sourceTools' ? 'sourceTools' : 'source'),
        showingTools: input.paint === 'sourceTools',
        expandedLayout: input.scope.expandedLayout, embeddedWide: input.embeddedWide,
        headerTopSafeInset: input.headerTopSafeInset,
        secondaryChrome: input.secondaryChrome,
        reduceMotion: input.scope.reduceMotion,
        inputEnabled: input.scope.foreground && !input.scope.covered && input.presentations.json.opening === undefined,
        isInputAllowed: (): boolean => {
          const current = input.actions.current();
          return current.foreground && !current.covered && input.presentations.json.opening === undefined;
        },
        onBack: (): void => { input.actions.navigateBack(); },
        captureImportSearchAction: input.actions.captureSourceSearch,
        onBackPreviewBlocked: (blocked: boolean): void => {
          const targetRoute: 'source' | 'sourceTools' = input.paint === 'sourceTools' ? 'sourceTools' : 'source';
          const identity = input.actions.sourceIdentity(generation, input.scope.mounting, targetRoute);
          const current = input.actions.current();
          const openingCurrent = generation === (targetRoute === 'sourceTools' ? current.sourceToolsOpening : current.sourceOpening);
          const identityCurrent = targetRoute === 'sourceTools'
            ? input.presentations.source.tools(identity) !== undefined
            : input.presentations.source.isManagementCurrent(identity);
          input.actions.setSourceBackBlocked(targetRoute, identity, blocked, openingCurrent, identityCurrent);
        },
        onTemporaryBackBridge: (handler: (() => boolean) | undefined, bridgeIdentity: string): void => {
          input.actions.registerTemporaryBack('source', generation, input.scope.owner, handler, bridgeIdentity);
        },
        onToolsTemporaryBackBridge: (handler: (() => boolean) | undefined, bridgeIdentity: string): void => {
          input.actions.registerTemporaryBack('sourceTools', generation, input.scope.owner, handler, bridgeIdentity);
        },
        onShowDeleteAlert: input.actions.confirmSourceDelete,
      })
        .hitTestBehavior(input.presentations.json.opening === undefined ? HitTestMode.Default : HitTestMode.None)
        .accessibilityLevel(input.presentations.json.opening === undefined ? 'auto' : 'no-hide-descendants')
        .onAreaChange((_old: Area, area: Area): void => {
          const showingTools = input.paint === 'sourceTools';
          const identity = input.actions.sourceIdentity(generation, input.scope.mounting,
            showingTools ? 'sourceTools' : 'source');
          if (!showingTools && input.embeddedWide && input.presentations.source.isManagementCurrent(identity)) {
            const width = readerPageAreaLength(area.width);
            const height = readerPageAreaLength(area.height);
            if (width > 0 && height > 0) input.actions.sourceBounds({
              left: readerPageAreaLength(area.globalPosition.x), top: readerPageAreaLength(area.globalPosition.y), width, height,
            });
          }
        });
    }, (generation: number): string =>
      input.actions.sourceIdentity(generation, input.scope.mounting, input.paint === 'sourceTools' ? 'sourceTools' : 'source'));
}
