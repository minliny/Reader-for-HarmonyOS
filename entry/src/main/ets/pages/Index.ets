import { AppRouteJourneyBindings } from '../app/composition/AppRouteJourneyBindings';
import { AppOverlayHost, AppWindowOverlays } from './AppOverlayHost';
import { AppPrimaryRouteSurface, AppPrimarySearchResultsSlot, type AppPrimaryRouteInput,
  type AppPrimaryScope } from './AppPrimaryRouteSurface';
import { AppReadingDetailMotion, AppReadingRouteSurface } from './AppReadingRouteSurface';
import { AppSecondaryRouteStack, AppWideSettingsRoute, AppWideSettingsStackContent, type AppSecondaryScope,
  type AppWideSettingsRouteInput, type AppWideSettingsStackParams } from './AppSecondaryRouteStack';
import type { ReaderNativeAlertOptions } from '../ui/platform/ReaderNativeAlertOwner';
import { ReaderNativeAlertWindow } from '../ui/platform/ReaderNativeAlertWindow';
import { readerAppColor } from '../ui/foundation/ReaderAppColors';
import {
  BookRemovalDialogPresentation,
  BookshelfGroupPresentation,
  BookshelfDetailPresentation,
  BookshelfMutationPresentation,
  BookshelfManagementPresentation,
  BookshelfReadPresentation,
} from '../features/bookshelf/presentation/BookshelfPresentations';
import { LibrarySearchPresentation } from '../features/search/presentation/LibrarySearchPresentation';
import { ReaderRuntimeOwner } from '../app/ReaderRuntimeOwner';
import {
  readerRootPrimaryFooterVisible,
  readerSettingsPresentationPlan,
  type ReaderSettingsPresentationPlan,
} from '../app/navigation/ReaderSettingsPresentationPolicy';
import { AppRouteCoordinator, type RoutePublication, type RouteTransitionPlanContext } from '../app/AppRouteCoordinator';
import { ReaderWindowCoordinator } from '../app/ReaderWindowCoordinator';
import { readerInteractiveSafeRight, readerStableContentSafeTop, type ReaderRectVp } from '../ui/foundation/ReaderWindowMetrics';
import type { BookshelfDetailScenePorts, BookshelfScenePorts } from '../features/bookshelf/ui/BookshelfScene';
import { DiscoverScenePresentation } from '../features/discover/presentation/DiscoverScenePresentation';
import type { DiscoverBook } from '../features/discover/application/DiscoverGateway';
import type { RetainedReaderScenePorts } from '../app/composition/RetainedReaderScene';
import { ReaderReadingEntryActions } from '../app/composition/ReaderReadingEntryActions';
import { ReadingEntryPresentation } from '../features/reading/presentation/ReadingEntryPresentation';
import { ReadingCommitPresentation } from '../features/reading/presentation/ReadingCommitPresentation';
import { MangaSourceSwitchPresentation } from '../features/manga/presentation/MangaSourceSwitchPresentation';
import { SettingsPresentation, type SettingsRoute } from '../features/settings/presentation/SettingsPresentation';
import { settingsDestinationAllowedInSection, type SettingsDestination } from '../app/composition/SettingsScenes';
import type { SettingsPane } from '../features/settings/presentation/SettingsNavigationItems';
import { readerLegacySnapshotRecoveryView } from '../app/ReaderRecoveryProjection';
import {
  SharedDownloadPresentation,
  type DownloadReadingEntry,
} from '../features/downloads/presentation/SharedDownloadPresentation';
import { RulesManagementPresentation } from '../features/settings/presentation/RulesManagementPresentation';
import { SourceSwitchPresentation } from '../features/source/presentation/SourceSwitchPresentation';
import { SyncPresentation } from '../features/sync/presentation/SyncPresentation';
import { readerExpandedLayout } from '../ui/layout/ReaderLayoutCapability';
import type { ArkWebInteractiveBounds } from '../ui/platform/ArkWebExecutionHost';
import { readerPageAreaLength } from '../ui/layout/ReaderPageShell';
import { JsonImportPresentation, type JsonImportOpening } from '../app/composition/JsonImportPresentation';
import {
  ReaderNavigation,
  SourceBackPreviewState,
  buildBackGesturePreviewContext,
  classifyBackGesturePreview,
  retainedReaderRoute,
  type BackGesturePreviewDecision,
  type DirectoryReturnTarget,
  type ReaderNavigationSnapshot,
  type ReaderRoute,
  type SettingsSection,
  type ReaderRouteMotionKind,
  type SourceBackPreviewRoute,
  type TemporaryBackScope,
} from '../app/navigation/ReaderNavigation';
import {
  READER_ROUTE_PARENT_DIM,
  READER_ROUTE_PARENT_PARALLAX,
  type ReaderDetailSceneSnapshot,
} from '../app/navigation/ReaderRouteMotionModel';
import { motionAnimateParam } from '../ui/foundation/MotionSpec';
import { ReaderRouteStackSurface, type ReaderRouteSurfaceKey, type ReaderRootFooterState } from '../app/navigation/ReaderRouteStackSurface';
import { buildSurfaceTransitionPlan, type ReaderOverlayRoute, type ReaderTransitionPlan } from '../app/navigation/ReaderTransitionPlan';
import type { ReaderSecondaryChrome } from '../ui/chrome/ReaderSecondaryChrome';
import { resolveReaderRouteChromePolicy, type ReaderRouteChromeDecision } from '../app/navigation/ReaderRouteChromePolicy';
import {
  resolveReaderRootTitleBarActionOwnership,
  type ReaderRootTitleBarActionHost,
  type ReaderRootTitleBarActionKind,
  type ReaderRootTitleBarActionOwnership,
} from '../app/navigation/ReaderRootTitleBarActionPolicy';
import { ReaderBottomNavigation } from '../app/navigation/ReaderBottomNavigation';
import { readerDiscoverPageGeometryInput, readerMainNavigationMode, readerMainRailLeading } from '../app/navigation/MainNavigationSpec';
import { resolveReaderPageGeometry } from '../ui/layout/ReaderPageGeometry';
import { readerLayoutCarrierResponseRegion } from '../ui/layout/ReaderPageNativeAttributes';
import { READER_PRIMARY_ACTION_TOP_GAP_VP, readerPrimaryActionRightInset } from '../ui/layout/ReaderScrollLayout';
import { readerBeginTransition, readerTransitionsEnabled } from '../ui/foundation/ReaderTransitionSignals';
import { isReaderNativeChromeStyle, type ReaderNavigationPreferences } from '../common/HarmonyCapabilityPolicy';
import { isReaderMainTabEnabled } from '../app/ReaderProductScope';
import { readerHarmonyCapabilities } from '../common/HarmonyCapabilityProbe';
import { ReaderFloatingGlassButton } from '../ui/controls/ReaderFloatingGlassButton';
import { readerMoreSymbol, readerUiSymbol } from '../ui/foundation/ReaderActionIconResources';
import { readerMorePresentation } from '../ui/foundation/ReaderUiSymbolCatalog';
import { readerOwnedLayoutModals } from '../ui/foundation/ReaderLayoutInvariantSignals';
import { defaultNavigationPreferences } from '../ui/surfaces/ReaderSurfaceMaterial';

@Entry
@Component
struct Index {
  private readonly navigationOwner: ReaderNavigation = new ReaderNavigation();
  private readonly routeCoordinator: AppRouteCoordinator = new AppRouteCoordinator();
  private readonly journeys: AppRouteJourneyBindings = new AppRouteJourneyBindings(this.navigationOwner, this.routeCoordinator, {
    route: (): ReaderRoute => this.route,
    generation: (): number => this.navigationGeneration,
    mounting: (): number => this.detailShelfAdmissionMount,
    directoryTarget: (): DirectoryReturnTarget => this.directoryReturnTarget,
    foreground: (): boolean => this.searchAppForeground,
    webCapturesInput: (): boolean => this.arkWebCapturesInput,
    wideSettings: (): boolean => this.wideSettingsPane() !== undefined,
    detailPopping: (): boolean => this.readerDetailScene?.phase === 'pop',
    scheme: (): string => this.appThemeScheme,
    ui: (): UIContext => this.getUIContext(),
    publish: (snapshot: ReaderNavigationSnapshot): void => this.publishNavigation(snapshot),
    onDetailBackChanged: (): void => { this.detailBackRevision += 1; },
  });

  @StorageLink('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerSystemScheme') private systemScheme: string = 'day';
  @StorageProp('readerLayoutInvariantRevision') private layoutInvariantRevision: number = 0;
  @StorageProp('readerNavigationAppearancePreferences') private navigationPreferences: ReaderNavigationPreferences =
    defaultNavigationPreferences();
  @StorageLink('readerReduceMotion') @Watch('onReaderParentMotionPolicyChanged') private appReduceMotion: boolean = false;

  @StorageProp('readerWindowMetricsRevision') @Watch('onReaderParentWindowChanged') readerWindowMetricsRevision: number = 0;

  // Keep the original observed presentations subscribed to this root's render cycle.
  @State private shelfMutations: BookshelfMutationPresentation = this.journeys.shelfMutations;

  @State private shelfGroupPresentation: BookshelfGroupPresentation = this.journeys.shelfGroupPresentation;
  @State private shelfRead: BookshelfReadPresentation = this.journeys.shelfRead;
  @State private downloadPresentation: SharedDownloadPresentation = this.journeys.downloadPresentation;

  @State private shelfManagement: BookshelfManagementPresentation = this.journeys.shelfManagement;

  @State private sourcePaneBounds: ArkWebInteractiveBounds | undefined = undefined;
  private readonly arkWebInputCaptureTokens: Set<string> = new Set<string>();
  @State private arkWebCapturesInput: boolean = false;
  @State @Watch('onSearchVisibilityChanged') private route: ReaderRoute = this.navigationOwner.snapshot().route;
  @State private navigationGeneration: number = this.navigationOwner.snapshot().generation;
  @State private directoryReturnTarget: DirectoryReturnTarget = this.navigationOwner.snapshot().directoryReturnTarget;
  @State private settingsSection: SettingsSection = this.navigationOwner.snapshot().settingsSection;
  @State private settingsChildDestinationIdentity: string = '';
  @StorageProp('readerWideNavigationRail') private wideNavigationRail: boolean = false;
  @StorageProp('readerMainViewportRevision') private mainViewportRevision: number = 0;
  @State private primaryTabFooterHeight: number = 0;
  @State private settingsHomeScrollTopRequest: number = 0;
  @State private wideSettingsCollapsed: boolean = false;
  @State private wideSettingsLane: ReaderRouteSurfaceKey = 'settings-general';
  @State private wideSettingsMotion: ReaderRouteMotionKind = 'tab';
  @State private wideSettingsTransitionPlan: ReaderTransitionPlan | undefined = undefined;
  private wideSettingsTransitionId: number = 0;
  @State private visibleRouteMotion: ReaderRouteMotionKind | 'none' = 'none';
  @State private activeTransitionPlan: ReaderTransitionPlan | undefined = undefined;
  @State private overlaySceneRoute: ReaderOverlayRoute | undefined = undefined;
  private currentVisitId: number = this.navigationOwner.snapshot().visitId ?? 1;
  @State private readerParentProgress: number = 0;
  @State private readerParentAnimated: boolean = false;
  private readerParentAnimationGeneration: number = 0;
  private readerParentAnimationViewport: ReaderRectVp | undefined;
  @State private readerDetailScene: ReaderDetailSceneSnapshot | undefined = undefined;
  private readonly readingMotion: AppReadingDetailMotion = new AppReadingDetailMotion({
    current: (): ReaderDetailSceneSnapshot | undefined => this.readerDetailScene,
    publish: (snapshot: ReaderDetailSceneSnapshot | undefined): void => { this.readerDetailScene = snapshot; },
    ui: (): UIContext => this.getUIContext(),
    reduceMotion: (): boolean => this.appReduceMotion, foreground: (): boolean => this.searchAppForeground,
    viewportWidth: (): number => this.routeViewportWidth(), canPreview: (): boolean => this.readerDetailBackGestureEnabled(),
    bookKey: (): string | undefined => this.readingEntry.book === undefined ? undefined :
      JSON.stringify([this.readingEntry.book.sourceId, this.readingEntry.book.bookId]),
    back: (): boolean => this.onBackPress(),
  });
  @State private sourceOpeningGeneration: number = 0;
  private readonly sourceBackPreview: SourceBackPreviewState = new SourceBackPreviewState();
  @State private sourceBackPreviewRevision: number = 0;
  @State private detailBackRevision: number = 0;
  @State private sourceToolsOpeningGeneration: number = 0;
  @State private discoverOpeningGeneration: number = 0;
  @State private rulesOpeningGeneration: number = 0;
  @State private syncOpeningGeneration: number = 0;
  private publishNavigation(snapshot: ReaderNavigationSnapshot): void {
    const restoringDirectory = this.route === 'reading' && snapshot.route === 'directory' &&
      snapshot.directoryReturnTarget === 'detail';
    if (this.readerDetailScene !== undefined && !this.readingMotion.matchesBook()) this.readingMotion.clear();
    if (snapshot.generation !== this.navigationGeneration || snapshot.route !== this.route) {
      this.journeys.bookRemovalConfirmation.dismiss();
      this.jsonImportPresentation.dismiss();
      if (this.shelfGroupPresentation.groupIdentity.length > 0) this.shelfGroupPresentation.retire();
    }
    if (this.route === 'bookshelf' && snapshot.route !== 'bookshelf' && this.journeys.bookshelfModalVisible()) {
      if (this.shelfMutations.snapshot.importPresentation !== undefined) this.shelfMutations.closeImportOnRouteExit();
      if (this.shelfGroupPresentation.groupIdentity.length > 0) this.shelfGroupPresentation.retire();
    }
    if (this.route === 'detail' && snapshot.route !== 'detail') {
      this.shelfGroupPresentation.retire();
      this.journeys.retireDetailBack();
    } else if (this.shelfGroupPresentation.groupIdentity.length > 0 &&
      snapshot.route !== 'bookshelf' && snapshot.route !== 'bookshelfMultiSelect' &&
      snapshot.route !== 'detail' && snapshot.route !== 'reading') {
      this.shelfGroupPresentation.retire();
    }
    const routeChanged = snapshot.route !== this.route ||
      (snapshot.visitId !== undefined && snapshot.visitId !== this.currentVisitId);
    const transitionContext: RouteTransitionPlanContext = {
      routeMotion: snapshot.motion ?? 'push',
      foreground: this.searchAppForeground,
      hasReadingBook: this.readingEntry.book !== undefined,
      readingSessionActive: this.readingEntry.sessionActive,
      readingOrigin: this.navigationOwner.returns.snapshot().readingOrigin,
      currentLane: (): ReaderRoute => this.appRouteLane(),
      stackVisitIds: this.navigationOwner.preTransitionStackVisitIds(),
      rootRoute: this.navigationOwner.rootRoute(),
      targetVisitId: snapshot.visitId,
    };
    const plan = this.routeCoordinator.planTransition(this.route, this.directoryReturnTarget, this.currentVisitId, snapshot, transitionContext);
    const transition: RoutePublication = {
      fromReader: plan.fromReader,
      toReader: plan.toReader,
      incomingDetail: plan.incomingDetail,
      returningFromDetail: plan.returningFromDetail,
      incomingOverlay: plan.incomingOverlay,
      returningFromOverlay: plan.returningFromOverlay,
      previousLane: plan.previousLane,
      paintMotion: plan.motion,
    };
    const fromReader = plan.fromReader, toReader = plan.toReader;
    const incomingOverlay = plan.incomingOverlay, returningFromOverlay = plan.returningFromOverlay;
    this.activeTransitionPlan = plan;
    this.currentVisitId = plan.to.visitId;
    ReaderWindowCoordinator.setReaderChromeAllowed(toReader, this.mountedWindowId);
    if (routeChanged) {
      const to = snapshot.route;
      if (to === 'source') this.sourceOpeningGeneration = snapshot.generation;
      else if (to === 'sourceTools') this.sourceToolsOpeningGeneration = snapshot.generation;
      else if (to === 'discover') this.discoverOpeningGeneration = snapshot.generation;
      else if (to === 'rulesManagement') this.rulesOpeningGeneration = snapshot.generation;
      else if (to === 'sync') this.syncOpeningGeneration = snapshot.generation;
      if (fromReader && !toReader) {
        // Advance native policy with the same navigation decision, before the normal page mounts.
        ReaderWindowCoordinator.requestAppChrome();
        void ReaderWindowCoordinator.requestAppWindowPolicy().catch((_error: Error): void => {});
      }
      if (incomingOverlay) {
        this.overlaySceneRoute = plan.overlayRoute;
        this.readingMotion.open(plan.transitionId, plan.to.visitId);
      } else if (returningFromOverlay) {
        this.overlaySceneRoute = plan.overlayRoute ?? this.overlaySceneRoute;
        this.readingMotion.back(plan.transitionId, plan.to.visitId);
      } else if (this.presentedReaderDetail() !== undefined || this.overlaySceneRoute !== undefined) {
        this.overlaySceneRoute = undefined;
        this.readingMotion.clear();
      }
      if (plan.operation !== 'none') this.visibleRouteMotion = plan.motion;
    }
    if (!toReader && this.readerDetailScene?.phase === 'retired') {
      this.overlaySceneRoute = undefined;
      this.readingMotion.clear();
    }
    // Keep the last right-hand pane mounted while the whole Settings tab leaves.
    const lane = this.routeCoordinator.settingsLane(snapshot.route, this.navigationOwner.settingsPane());
    if (lane !== undefined && lane !== this.wideSettingsLane) {
      const fromLane = this.wideSettingsLane;
      const motion = snapshot.route === this.route || plan.motion === 'none' ? 'tab' : plan.motion;
      this.wideSettingsMotion = motion;
      this.wideSettingsTransitionPlan = buildSurfaceTransitionPlan({
        transitionId: ++this.wideSettingsTransitionId,
        generation: snapshot.generation,
        fromRoute: fromLane,
        fromVisitId: plan.from.visitId,
        toRoute: lane,
        toVisitId: plan.to.visitId,
        rootRoute: 'settings-general',
        motion,
        animated: this.searchAppForeground,
      });
      this.wideSettingsLane = lane;
    }
    this.navigationGeneration = snapshot.generation;
    this.directoryReturnTarget = snapshot.directoryReturnTarget;
    this.settingsSection = snapshot.settingsSection;
    this.route = snapshot.route;
    ReaderWindowCoordinator.setDetailChromeAllowed(snapshot.route === 'detail', this.mountedWindowId);
    if (routeChanged) {
      ReaderWindowCoordinator.pruneStaleAppOverlayChrome();
    }
    if (routeChanged && fromReader !== toReader) {
      const parentLane = returningFromOverlay ? this.navigationOwner.returns.snapshot().readingOrigin : this.appRouteLane();
      this.updateReaderParentMotion(toReader, this.routeCoordinator.recordReaderParentLane(transition, parentLane));
    }
    if (incomingOverlay || returningFromOverlay) this.readingMotion.animate();
    else if (routeChanged && fromReader !== toReader && readerTransitionsEnabled()) {
      const retainedReveal = fromReader && this.readingEntry.sessionActive;
      readerBeginTransition({ kind: 'route', action: toReader ? 'push' : 'pop', subject: 'reading', scope: 'retained-reader',
        nodes: ['reader-transition-retained-scene'], staticMotion: this.appReduceMotion || retainedReveal });
    }
    if (restoringDirectory) this.journeys.refreshDetailDirectoryPosition();
  }
  private updateReaderParentMotion(open: boolean, sameLane: boolean): void {
    const progress = open && sameLane ? 1 : 0;
    const animate = this.readerParentProgress !== progress && sameLane &&
      this.searchAppForeground && !this.appReduceMotion;
    this.readerParentAnimationGeneration += 1;
    this.readerParentAnimationViewport = animate ? this.routeViewport() : undefined;
    this.readerParentAnimated = animate;
    this.readerParentProgress = progress;
  }

  private onReaderParentWindowChanged(): void {
    if (this.readerParentAnimated && !this.readerParentViewportMatches()) {
      this.readerParentAnimated = false;
    }
    this.readingMotion.viewportChanged();
  }

  private onReaderParentMotionPolicyChanged(): void {
    if (this.appReduceMotion) this.readerParentAnimated = false;
    this.readingMotion.motionPolicyChanged();
  }

  private readerParentViewportMatches(): boolean {
    const start = this.readerParentAnimationViewport;
    if (start === undefined) return false;
    const current = this.routeViewport();
    return start.width === current.width && start.height === current.height;
  }

  private readerParentAnimation(): AnimateParam | null {
    if (!this.readerParentAnimated || !this.searchAppForeground || this.appReduceMotion ||
      !this.readerParentViewportMatches()) return null;
    const generation = this.readerParentAnimationGeneration;
    return motionAnimateParam(this.readerParentProgress === 1 ? 'app.navigation.push' : 'app.navigation.pop', (): void => {
      if (generation === this.readerParentAnimationGeneration) this.readerParentAnimated = false;
    });
  }

  private readerParentMotionProgress(): number {
    return this.searchAppForeground && !this.appReduceMotion ? this.readerParentProgress : 0;
  }

  private presentedReaderDetail(): ReaderDetailSceneSnapshot | undefined {
    return this.readerDetailScene?.phase === 'retired' ? undefined : this.readerDetailScene;
  }

  private detailAboveReader(): boolean {
    return this.presentedReaderDetail() !== undefined ||
      this.activeTransitionPlan?.incomingOverlay === true;
  }

  private activeSourceBackBlocked(): boolean {
    void this.sourceBackPreviewRevision;
    if (this.route === 'sourceTools') {
      const id = this.journeys.sourceNavigation.identity(
        this.sourceToolsOpeningGeneration, this.detailShelfAdmissionMount, 'sourceTools');
      return this.sourceBackPreview.isBlocked('sourceTools', id);
    }
    if (this.route === 'source' || (this.route === 'settings' && this.wideSettingsPane() === 'source')) {
      const id = this.journeys.sourceNavigation.identity(
        this.sourceOpeningGeneration, this.detailShelfAdmissionMount, 'source');
      return this.sourceBackPreview.isBlocked('source', id);
    }
    return false;
  }

  private mountedWindowId: number | undefined = undefined;

  private currentWindowId(): number | undefined {
    try {
      return this.getUIContext().getWindowId();
    } catch (_) {
      return undefined;
    }
  }

  private activeRouteModalPresented(): boolean {
    void this.layoutInvariantRevision;
    if (this.rootTitleBarOverlayPresented()) return true;
    const layoutModals = readerOwnedLayoutModals(this.mountedWindowId ?? this.currentWindowId());
    for (let index = 0; index < layoutModals.length; index += 1) {
      if (layoutModals[index].active || layoutModals[index].intercepts) return true;
    }
    if (!this.navigationOwner.canSwitchSettingsPane(this.journeys.currentReadingRuntime())) return true;
    if (this.activeSourceBackBlocked()) return true;
    if (this.route === 'detail' && this.journeys.hasDetailBack()) return true;
    if (this.rulesPresentation.snapshot.preview !== undefined) return true;
    return false;
  }

  private appRouteBackGestureDecision(): BackGesturePreviewDecision {
    void this.detailBackRevision;
    return classifyBackGesturePreview(buildBackGesturePreviewContext({
      route: this.route,
      parentVisit: this.navigationOwner.parentVisit(),
      detailPresented: this.presentedReaderDetail() !== undefined,
      hasDetailBack: this.journeys.hasDetailBack(),
      detailPopping: this.readerDetailScene?.phase === 'pop',
      recoveryInputAllowed: this.journeys.journeyRecoveryInputAllowed(),
      routeModalPresented: this.activeRouteModalPresented(),
      awaitingBookshelfPreparationExit: this.navigationOwner.returns.awaitingBookshelfPreparationExit(),
      libraryCurrent: this.journeys.currentReadingRuntime() !== undefined,
      readingSessionActive: this.readingEntry.sessionActive,
      sharedPresentationOverwritten: this.navigationOwner.underlyingVisitSharesPresentation(),
    }));
  }

  private appRouteBackGestureEnabled(): boolean {
    return this.appRouteBackGestureDecision().allowInteractivePreview;
  }

  private readerDetailBackGestureEnabled(): boolean {
    void this.detailBackRevision;
    const detail = this.presentedReaderDetail();
    return this.route === 'detail' && this.overlaySceneRoute !== 'downloads' && detail !== undefined && detail.phase !== 'pop' &&
      this.readingMotion.matchesBook() && !this.appReduceMotion && this.journeys.journeyRecoveryInputAllowed() && !this.journeys.hasDetailBack() &&
      this.shelfGroupPresentation.groupIdentity.length === 0;
  }

  @StorageProp('readerAppForeground') @Watch('onSearchVisibilityChanged') private searchAppForeground: boolean = true;
  @State private jsonImportPresentation: JsonImportPresentation = this.journeys.jsonImportPresentation;
  @State private readingEntryActions: ReaderReadingEntryActions = this.journeys.readingEntryActions;

  @State private rulesPresentation: RulesManagementPresentation = this.journeys.rulesPresentation;
  @State private discoverPresentation: DiscoverScenePresentation = this.journeys.discoverPresentation;
  @State private sourceSwitchPresentation: SourceSwitchPresentation = this.journeys.sourceSwitchPresentation;
  @State private readingCommits: ReadingCommitPresentation = this.journeys.readingCommits;

  @State private mangaSourceSwitch: MangaSourceSwitchPresentation = this.journeys.mangaSourceSwitch;

  @State private detailShelfAdmissionMount: number = 0;
  @State private detailShelf: BookshelfDetailPresentation = this.journeys.detailShelf;
  @State private readingEntry: ReadingEntryPresentation = this.journeys.readingEntry;
  @State private settingsPresentation: SettingsPresentation = this.journeys.settingsPresentation;

  @State private librarySearch: LibrarySearchPresentation = this.journeys.librarySearch;

  @State private syncPresentation: SyncPresentation = this.journeys.syncPresentation;
  @State private bookRemovalConfirmation: BookRemovalDialogPresentation = this.journeys.bookRemovalConfirmation;
  @State private nativeAlertPresented: boolean = ReaderNativeAlertWindow.isPresented();
  private unsubscribeNativeAlert: (() => void) | undefined = undefined;
  @State private rootFooterRoute: ReaderRouteSurfaceKey = this.appRouteLane();
  @State private rootFooterActive: boolean = this.appRouteLane() === this.route;
  @State private rootDestinationCovered: boolean = false;

  aboutToAppear(): void {
    this.mountedWindowId = this.currentWindowId();
    ReaderWindowCoordinator.setReaderChromeAllowed(
      retainedReaderRoute(this.route, this.directoryReturnTarget) !== undefined,
      this.mountedWindowId,
    );
    ReaderWindowCoordinator.setDetailChromeAllowed(this.route === 'detail', this.mountedWindowId);
    this.unsubscribeNativeAlert = ReaderNativeAlertWindow.subscribe((): void => {
      this.nativeAlertPresented = ReaderNativeAlertWindow.isPresented();
    });
    this.journeys.mount((): void => {
      this.arkWebInputCaptureTokens.clear();
      this.arkWebCapturesInput = false;
      this.sourceBackPreview.clearAll();
      this.sourceBackPreviewRevision += 1;
      this.detailShelfAdmissionMount += 1;
    });
  }

  aboutToDisappear(): void {
    this.unsubscribeNativeAlert?.();
    this.unsubscribeNativeAlert = undefined;
    this.arkWebInputCaptureTokens.clear();
    this.arkWebCapturesInput = false;
    this.sourceBackPreview.clearAll();
    this.sourceBackPreviewRevision += 1;
    if (this.mountedWindowId !== undefined) {
      ReaderWindowCoordinator.setReaderChromeAllowed(false, this.mountedWindowId);
      ReaderWindowCoordinator.setDetailChromeAllowed(false, this.mountedWindowId);
    }
    this.journeys.retireOpening();
    this.readerParentAnimated = false;
    this.readingMotion.clear();
    this.journeys.disposePresentations();
  }

  onBackPress(): boolean {
    return this.journeys.onBackPress();
  }

  private expandedLayout(): boolean {
    if (this.readerWindowMetricsRevision < 0) return false;
    return readerExpandedLayout(ReaderWindowCoordinator.metrics());
  }

  private usesBottomMainNavigation(): boolean {
    return readerMainNavigationMode(this.wideNavigationRail, this.mainViewportRevision,
      this.readerWindowMetricsRevision) === 'bottom';
  }

  private settingsViewportPlan(route: ReaderRoute = this.route,
    settingsOwned: boolean = this.navigationOwner.settingsPane() !== undefined): ReaderSettingsPresentationPlan {
    const settingsHome = this.settingsSection === 'home' && this.settingsChildDestinationIdentity.length === 0;
    return readerSettingsPresentationPlan(route, settingsOwned, this.expandedLayout(), settingsHome, this.usesBottomMainNavigation());
  }

  private primaryBottomNavigationInputAllowed(): boolean {
    if (!this.settingsViewportPlan().primaryFooter || !this.searchAppForeground || this.arkWebCapturesInput ||
      this.bookRemovalConfirmation.isOpen() || this.jsonImportPresentation.opening !== undefined ||
      this.nativeAlertPresented || ReaderNativeAlertWindow.isPresented()) return false;
    if (this.route === 'bookshelf') {
      return this.bookshelfContentAcceptsInput() && this.journeys.isInteractiveBookshelfPresentation(
        this.navigationGeneration, this.journeys.runtime(), this.detailShelfAdmissionMount);
    }
    if (this.route === 'discover') {
      return this.discoverPresentation.operations(this.routeCoordinator.extensionIdentity(
        this.journeys.instanceIdentity, this.detailShelfAdmissionMount, this.discoverOpeningGeneration, 'discover')) !== undefined;
    }
    if (this.expandedLayout()) return this.wideSettingsInputAllowed();
    return this.settingsPresentation.paintIdentity('settings') !== '';
  }

  private selectPrimaryBottomTab(key: string): void {
    if (!this.primaryBottomNavigationInputAllowed()) return;
    if (this.expandedLayout() && this.route !== 'bookshelf' && this.route !== 'discover') this.requestWideSettingsMainTab(key);
    else if (key === 'bookshelf' && (this.route === 'settings' || this.route === 'discover')) this.journeys.libraryJourney.returnToBookshelf();
    else if (key === 'settings' && (this.route === 'bookshelf' || this.route === 'discover')) this.journeys.settingsNavigation.openSettings();
    else if (key === 'discover' && this.route !== 'discover') this.journeys.openDiscover();
  }

  private retapPrimaryBottomTab(key: string): void {
    if (!this.primaryBottomNavigationInputAllowed()) return;
    if (key === 'settings' && this.expandedLayout() && this.wideSettingsPane() !== undefined && this.route !== 'settings') {
      this.requestWideSettingsMainTab('settings');
      return;
    }
    if (key !== this.route || !this.settingsPresentation.snapshot.tapBottomScrollTop) return;
    if (key === 'bookshelf') this.shelfRead.scrollTopToken += 1;
    else if (key === 'settings') this.settingsHomeScrollTopRequest += 1;
  }

  private recordPrimaryTabFooter(area: Area): void {
    const height = readerPageAreaLength(area.height);
    if (Number.isFinite(height) && height > 0 &&
      Math.abs(height - this.primaryTabFooterHeight) >= 0.1) this.primaryTabFooterHeight = height;
  }

  private mainTabOrderCache: ReaderRouteSurfaceKey[] = [];
  private mainTabOrderCacheKey: string = '';
  private mainTabOrder(): ReaderRouteSurfaceKey[] {
    const key = this.usesBottomMainNavigation() ? 'bottom' : 'other';
    if (this.mainTabOrderCacheKey !== key) {
      this.mainTabOrderCacheKey = key;
      const order: ReaderRouteSurfaceKey[] = [];
      if (key === 'bottom') {
        order.push('bookshelf');
        if (isReaderMainTabEnabled('discover')) order.push('discover');
        order.push('settings');
      }
      this.mainTabOrderCache = order;
    }
    return this.mainTabOrderCache;
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      this.pageSurfaces();
      AppWindowOverlays({
        bookRemoval: this.bookRemovalConfirmation,
        webBounds: this.wideSettingsPane() === 'source' && this.route === 'source' ? this.sourcePaneBounds : undefined,
        topInset: this.overlaySafeTop(),
        route: this.route,
        allocateWebToken: (): string => this.journeys.nextArkWebMountToken(),
        onWebBack: (handler: (() => boolean) | undefined, token: string): void => {
          this.journeys.bindWebBack(handler, token);
        },
        onWebInputCaptured: (captured: boolean, token: string): void => {
          if (this.journeys.retired() || token.length === 0) return;
          if (captured) this.arkWebInputCaptureTokens.add(token);
          else this.arkWebInputCaptureTokens.delete(token);
          const nextCaptured = this.arkWebInputCaptureTokens.size > 0;
          if (this.arkWebCapturesInput === nextCaptured) return;
          this.arkWebCapturesInput = nextCaptured;
          if (!nextCaptured) this.journeys.navigationSettled();
        },
      });
    }
      .width('100%')
      .height(LayoutPolicy.matchParent)
      .backgroundColor(readerAppColor('app.window.background', this.appThemeScheme))
      .expandSafeArea([SafeAreaType.SYSTEM, SafeAreaType.CUTOUT],
        [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM, SafeAreaEdge.START, SafeAreaEdge.END])
      .ignoreLayoutSafeArea([LayoutSafeAreaType.SYSTEM],
        this.mangaOwnsWindowEdges() ? [LayoutSafeAreaEdge.ALL] : [LayoutSafeAreaEdge.TOP, LayoutSafeAreaEdge.BOTTOM])
  }

  @Builder
  private pageSurfaces() {
    Stack({ alignContent: Alignment.TopStart }) {
      Stack({ alignContent: Alignment.TopStart }) {
        ReaderRouteStackSurface({
          route: this.appRouteLane(), routeMotion: this.searchAppForeground ? this.visibleRouteMotion : 'none',
          transitionPlan: this.activeTransitionPlan,
          rootVisitId: this.navigationOwner.rootLaneVisitId(),
          surfaceId: 'reader-app-route-stack',
          tabOrder: this.mainTabOrder(),
          wideSettingsLayout: this.expandedLayout(), settingsPresentationRoot: this.settingsViewportPlan().settingsRoot,
          extendsToWindowEdges: this.chromePolicy(this.appRouteLane()).nestedStackExtendsEdges,
          viewportWidth: this.routeViewportWidth(), reduceMotion: this.appReduceMotion,
          readerDetailActive: this.presentedReaderDetail() !== undefined && this.overlaySceneRoute !== 'downloads',
          readerDetailScene: this.readerDetailScene,
          backGestureDecision: this.appRouteBackGestureDecision(),
          rootTitleBarActions: this.rootTitleBarActionKind() !== 'none',
          rootTitleBarSafeTop: this.appContentTopInset(),
          secondaryHeaderAuditActive: retainedReaderRoute(this.route, this.directoryReturnTarget) === undefined,
          useHdsNavigation: readerHarmonyCapabilities().nativeNavigation,
          content: (route: ReaderRouteSurfaceKey, chrome?: ReaderSecondaryChrome, isActiveRootLane?: () => boolean,
            isActiveDestinationLane?: () => boolean): void => {
            this.appRouteContent(route as ReaderRoute, chrome, isActiveRootLane, isActiveDestinationLane);
          },
          rootFooter: (): void => {
            this.primaryBottomNavigation();
          },
          onRootFooterStateChange: (state: ReaderRootFooterState): void => {
            if (this.rootFooterRoute !== state.route) this.rootFooterRoute = state.route;
            if (this.rootFooterActive !== state.active) this.rootFooterActive = state.active;
            const covered = state.destinationCovered === true;
            if (this.rootDestinationCovered !== covered) this.rootDestinationCovered = covered;
          },
          titleBarMenus: (): void => { this.rootTitleBarMenus(); },
          onBack: (): boolean => this.onBackPress(),
        });
        Column().opacity(this.readerParentMotionProgress() * READER_ROUTE_PARENT_DIM)
          .animation(this.readerParentAnimation())
          .width('100%').height('100%').backgroundColor(Color.Black)
          .hitTestBehavior(HitTestMode.None).accessibilityLevel('no-hide-descendants');
      }.translate({ x: -this.routeViewportWidth() * READER_ROUTE_PARENT_PARALLAX * this.readerParentMotionProgress() })
        .animation(this.readerParentAnimation())
        .width('100%').height('100%')
        .zIndex(this.detailAboveReader() ? 1 : 0);
      AppReadingRouteSurface({
        reading: this.readingEntry, commits: this.readingCommits,
        source: this.sourceSwitchPresentation, manga: this.mangaSourceSwitch,
        route: this.route, directoryTarget: this.directoryReturnTarget,
        detail: this.presentedReaderDetail(),
        detailMatchesBook: (): boolean => this.readingMotion.matchesBook(),
        detailAboveReader: this.detailAboveReader(),
        foreground: this.searchAppForeground,
        covered: this.arkWebCapturesInput || this.shelfGroupPresentation.groupIdentity.length > 0,
        expanded: this.expandedLayout(),
        reduceMotion: this.appReduceMotion, viewportWidth: this.routeViewportWidth(),
        ports: (): RetainedReaderScenePorts => this.journeys.retainedReaderPorts(),
        backGestureEnabled: this.readerDetailBackGestureEnabled(), detailMotion: this.readingMotion,
        onBack: (): boolean => this.onBackPress(),
      });
      this.pageOverlays();
    }
    .width('100%').height('100%')
    .hitTestBehavior(this.arkWebCapturesInput ? HitTestMode.None : HitTestMode.Default)
    .accessibilityLevel(this.arkWebCapturesInput ? 'no-hide-descendants' : 'auto');
  }

  @Builder
  private primaryBottomNavigation() {
    if (readerRootPrimaryFooterVisible(
      this.rootFooterRoute as ReaderRoute,
      this.route,
      this.librarySearch.mode,
      this.expandedLayout(),
      this.settingsSection === 'home' && this.settingsChildDestinationIdentity.length === 0,
      this.usesBottomMainNavigation(),
    )) {
      Stack({ alignContent: Alignment.Bottom }) {
        Column() {
          ReaderBottomNavigation({ current: this.rootFooterRoute,
            inputEnabled: this.rootFooterActive && this.primaryBottomNavigationInputAllowed(),
            actionGeneration: this.navigationGeneration,
            onSelect: (key: string): void => this.selectPrimaryBottomTab(key),
            onCurrentTap: (key: string): void => this.retapPrimaryBottomTab(key),
          });
        }.width('100%').onAreaChange((_old: Area, next: Area): void => this.recordPrimaryTabFooter(next))
          .hitTestBehavior(HitTestMode.Default).responseRegion(readerLayoutCarrierResponseRegion());
      }.width('100%').height('100%')
        .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM])
        .accessibilityLevel(this.rootFooterActive && this.primaryBottomNavigationInputAllowed() ? 'auto' : 'no-hide-descendants')
        .hitTestBehavior(this.rootFooterActive && this.primaryBottomNavigationInputAllowed() ? HitTestMode.Default : HitTestMode.None)
        .responseRegion(readerLayoutCarrierResponseRegion());
    }
  }

  private routeViewport(): ReaderRectVp {
    this.readerWindowMetricsRevision;
    return ReaderWindowCoordinator.metrics().windowRect;
  }

  private routeViewportWidth(): number {
    return this.routeViewport().width;
  }

  private chromePolicy(route: ReaderRoute = this.route, embeddedWide: boolean = false,
    directoryTarget: DirectoryReturnTarget = 'detail'): ReaderRouteChromeDecision {
    return resolveReaderRouteChromePolicy({
      route,
      navigationAppearance: this.navigationPreferences,
      statusBarTopInset: this.appContentTopInset(),
      expandedLayout: this.expandedLayout(),
      embeddedWide,
      mangaOwnsEdges: this.mangaSourceSwitch.selectionVisible,
      readerSessionActive: this.readingEntry.sessionActive,
      directoryReturnTarget: directoryTarget,
    });
  }

  private overlaySafeTop(): number {
    void this.jsonImportPresentation.opening;
    void this.sourceSwitchPresentation.mangaRecovery;
    void this.sourceSwitchPresentation.mangaRecoveryActionLabel;
    void this.sourceSwitchPresentation.mangaRecoverySecondaryActionLabel;
    void this.sourceSwitchPresentation.mangaRecoveryBusy;
    void this.sourceSwitchPresentation.mangaRecoverySecondaryBusy;
    void this.librarySearch.mode;
    if (this.route === 'search') void this.librarySearch.publicationRevision;
    void this.readingEntry.detailDirectoryPresentationGeneration;
    void this.shelfMutations.selection;
    void this.shelfMutations.selectionVerifying;
    void this.shelfMutations.snapshot;
    return this.chromePolicy(this.route, false, this.directoryReturnTarget).overlaySafeTop;
  }

  private appRouteLane(): ReaderRoute {
    return this.routeCoordinator.appLane(this.route, this.directoryReturnTarget,
      this.readerDetailScene?.phase === 'pop', this.navigationOwner.returns.snapshot().readingOrigin,
      (): ReaderRoute => this.settingsViewportPlan().lane, this.overlaySceneRoute);
  }

  private appRouteSafeTop(route: ReaderRoute): number {
    return this.chromePolicy(route).indexTopSafeInset;
  }

  @Builder
  private appRouteContent(route: ReaderRoute, chrome?: ReaderSecondaryChrome, isActiveRootLane?: () => boolean,
    isActiveDestinationLane?: () => boolean) {
    Stack({ alignContent: Alignment.TopStart }) {
      if (route === 'bookshelf' || route === 'detail' || route === 'directory') {
        AppPrimaryRouteSurface({
          paint: route, scope: this.primaryScope(), secondaryChrome: chrome,
          isActiveDestinationLane,
          headerTopSafeInset: this.chromePolicy(route).headerTopSafeInset,
          presentations: { read: this.shelfRead, mutations: this.shelfMutations,
            search: this.librarySearch, entry: this.readingEntry, detail: this.detailShelf },
          actions: {
            current: (): AppPrimaryScope => this.primaryScope(),
            manageSourcesFromSearch: (): void => this.journeys.sourceNavigation.manageFromSearch(),
            openDetailSourceSwitch: (): void => this.journeys.openDetailSourceSwitch(),
            onBack: (): boolean => this.onBackPress(),
            shelfPreparing: this.readingEntryActions.shelfPreparing,
            bookshelfAcceptsInput: this.bookshelfContentAcceptsInput(),
            detailIsForeground: this.journeys.detailContentIsForeground(), detailDirectoryActive: this.journeys.isDetailDirectoryRoute(),
            bookshelfPorts: (owner: ReaderRuntimeOwner | undefined, mounting: number): BookshelfScenePorts =>
              this.journeys.bookshelfScenePorts(owner, mounting),
            detailPorts: (): BookshelfDetailScenePorts => this.journeys.detailScenePorts(),
          },
          navigationOwner: this.navigationOwner, libraryJourney: this.journeys.libraryJourney,
          acquisition: this.journeys.libraryAcquisition, directory: this.journeys.directoryJourney,
          bottomNavigationHeight: this.primaryTabFooterHeight, tapBottomScrollTop: this.settingsPresentation.snapshot.tapBottomScrollTop,
          floatingActionsHost: this.bookshelfFloatingActionsHost(),
          renderSearchResults: (): void => this.renderSearchResults(),
        });
      } else if (route === 'settings' && this.expandedLayout()) {
        this.wideSettingsRoute();
      } else {
        this.secondaryRouteSurface(route, false, undefined, chrome, isActiveRootLane);
      }
    }.width('100%').height('100%').padding({ top: this.secondaryRouteTopPadding(route) });
  }

  private secondaryRouteTopPadding(route: ReaderRoute): number {
    return this.appRouteSafeTop(route);
  }

  private primaryScope(): AppPrimaryScope {
    return { route: this.route, navigation: this.navigationGeneration, mounting: this.detailShelfAdmissionMount,
      owner: this.journeys.runtime(), expanded: this.expandedLayout(), reduceMotion: this.appReduceMotion,
      foreground: this.searchAppForeground, covered: this.arkWebCapturesInput };
  }

  @Builder
  private renderSearchResults() {
    AppPrimarySearchResultsSlot({
      paint: this.route,
      scope: this.primaryScope(),
      headerTopSafeInset: this.chromePolicy(this.route).headerTopSafeInset,
      presentations: {
        read: this.shelfRead,
        mutations: this.shelfMutations,
        search: this.librarySearch,
        entry: this.readingEntry,
        detail: this.detailShelf,
      },
      actions: {
        current: (): AppPrimaryScope => this.primaryScope(),
        manageSourcesFromSearch: (): void => this.journeys.sourceNavigation.manageFromSearch(),
        openDetailSourceSwitch: (): void => this.journeys.openDetailSourceSwitch(),
        onBack: (): boolean => this.onBackPress(),
        shelfPreparing: this.readingEntryActions.shelfPreparing,
        bookshelfAcceptsInput: this.bookshelfContentAcceptsInput(),
        detailIsForeground: this.journeys.detailContentIsForeground(),
        detailDirectoryActive: this.journeys.isDetailDirectoryRoute(),
        bookshelfPorts: (owner: ReaderRuntimeOwner | undefined, mounting: number): BookshelfScenePorts =>
          this.journeys.bookshelfScenePorts(owner, mounting),
        detailPorts: (): BookshelfDetailScenePorts => this.journeys.detailScenePorts(),
      },
      navigationOwner: this.navigationOwner,
      libraryJourney: this.journeys.libraryJourney,
      acquisition: this.journeys.libraryAcquisition,
      directory: this.journeys.directoryJourney,
      bottomNavigationHeight: this.primaryTabFooterHeight,
      tapBottomScrollTop: this.settingsPresentation.snapshot.tapBottomScrollTop,
      floatingActionsHost: this.bookshelfFloatingActionsHost(),
      renderSearchResults: (): void => this.renderSearchResults(),
    });
  }

  @Builder
  private renderWideSettingsStack(params: AppWideSettingsStackParams) {
    AppWideSettingsStackContent({ input: params.input, width: params.width });
  }

  @Builder
  private wideSettingsRoute() {
    AppWideSettingsRoute({
      pane: this.wideSettingsSelection(), lane: this.wideSettingsLane, motion: this.wideSettingsMotion,
      transitionPlan: this.wideSettingsTransitionPlan,
      foreground: this.searchAppForeground, scheme: this.appThemeScheme, reduceMotion: this.appReduceMotion,
      collapsed: this.wideSettingsCollapsed, interactive: this.wideSettingsInputAllowed(),
      backGestureEnabled: this.appRouteBackGestureEnabled(),
      footerHeight: this.settingsViewportPlan().reserveSharedFooter ? this.primaryTabFooterHeight : -1,
      toggleCollapsed: (): void => {
        if (this.wideSettingsInputAllowed()) this.wideSettingsCollapsed = !this.wideSettingsCollapsed;
      },
      onPane: (pane: SettingsPane): void => this.requestWideSettingsPane(pane),
      routeContent: (route: ReaderRouteSurfaceKey, _chrome?: ReaderSecondaryChrome, isActiveRootLane?: () => boolean): void => {
        if (route === 'settings-general') this.secondaryRouteSurface('settings', true, 'general');
        else if (route === 'settings-backup') this.secondaryRouteSurface('settings', true, 'backup');
        else if (route === 'settings-about') this.secondaryRouteSurface('settings', true, 'about');
        else this.secondaryRouteSurface(route as ReaderRoute, true, undefined, undefined, isActiveRootLane);
      },
      renderStackContent: (params: AppWideSettingsStackParams): void => this.renderWideSettingsStack(params),
      onBack: (): boolean => this.onBackPress(),
    });
  }

  private bookshelfContentAcceptsInput(): boolean {
    // Read the root's observed presentations so both rendered input gates update on dismissal.
    void this.route;
    void this.arkWebCapturesInput;
    void this.readingEntryActions.shelfPreparing;
    void this.readingEntry.sessionActive;
    void this.bookRemovalConfirmation.isOpen();
    void this.jsonImportPresentation.opening;
    void this.sourceSwitchPresentation.isSurfacePresented();
    void this.mangaSourceSwitch.selectionVisible;
    const modalVisible = this.shelfMutations.snapshot.importPresentation !== undefined ||
      this.shelfGroupPresentation.groupIdentity.length > 0;
    return this.journeys.bookshelfContentAcceptsInput(modalVisible);
  }

  private nativeTitlePage(): boolean {
    return isReaderNativeChromeStyle(this.navigationPreferences) && (
      (this.route === 'bookshelf' && this.librarySearch.mode === 'idle') ||
      this.route === 'discover' ||
      (this.route === 'settings' && this.settingsSection === 'home' && !this.expandedLayout()));
  }

  private rootTitleBarOverlayPresented(): boolean {
    return this.bookRemovalConfirmation.isOpen() ||
      this.jsonImportPresentation.opening !== undefined ||
      this.shelfMutations.snapshot.importPresentation !== undefined ||
      this.shelfGroupPresentation.groupIdentity.length > 0 ||
      this.sourceSwitchPresentation.isSurfacePresented() ||
      this.mangaSourceSwitch.selectionVisible ||
      this.nativeAlertPresented ||
      ReaderNativeAlertWindow.isPresented();
  }

  private rootTitleBarRoute(): ReaderRoute {
    const lane = this.appRouteLane();
    if (lane !== this.rootFooterRoute && !this.rootDestinationCovered &&
      this.visibleRouteMotion === 'push' && this.searchAppForeground) {
      return this.rootFooterRoute as ReaderRoute;
    }
    return this.route;
  }

  private rootTitleBarOwnership(): ReaderRootTitleBarActionOwnership {
    const capabilities = readerHarmonyCapabilities();
    return resolveReaderRootTitleBarActionOwnership({
      route: this.rootTitleBarRoute(),
      bookshelfSearchMode: this.librarySearch.mode,
      preferences: this.navigationPreferences,
      appScheme: this.appThemeScheme,
      systemScheme: this.systemScheme,
      immersiveMaterialAvailable: capabilities.api26 && capabilities.immersiveSurfaceMaterial,
      foreground: this.searchAppForeground,
      covered: this.arkWebCapturesInput,
      modalPresented: this.rootTitleBarOverlayPresented(),
    });
  }

  private rootTitleBarActionKind(): ReaderRootTitleBarActionKind {
    const ownership = this.rootTitleBarOwnership();
    return ownership.host === 'nativeTitleBar' ? ownership.action : 'none';
  }

  private bookshelfFloatingActionsHost(): ReaderRootTitleBarActionHost {
    const ownership = this.rootTitleBarOwnership();
    return ownership.action === 'bookshelf' ? ownership.host : 'none';
  }

  private discoverFloatingActionsHost(): ReaderRootTitleBarActionHost {
    const ownership = this.rootTitleBarOwnership();
    return ownership.action === 'discover' ? ownership.host : 'none';
  }

  private rootTitleBarInteractive(): boolean {
    return this.searchAppForeground && !this.arkWebCapturesInput && this.journeys.journeyRecoveryInputAllowed();
  }

  private rootTitleBarMoreIdentity(): string {
    return this.librarySearch.shelfMoreIdentity(this.navigationGeneration, this.detailShelfAdmissionMount);
  }

  private primaryActionRightInset(): number {
    this.readerWindowMetricsRevision;
    const metrics = ReaderWindowCoordinator.metrics();
    const contentRight = this.route === 'discover' ? resolveReaderPageGeometry(
      readerDiscoverPageGeometryInput(metrics, this.usesBottomMainNavigation() ? 0 : readerMainRailLeading())).content.frame.right : 0;
    return readerPrimaryActionRightInset(readerInteractiveSafeRight(metrics), contentRight);
  }

  private discoverRouteIdentity(): string {
    return this.routeCoordinator.extensionIdentity(this.journeys.instanceIdentity, this.detailShelfAdmissionMount,
      this.discoverOpeningGeneration, 'discover');
  }

  @Builder
  private rootTitleBarMenus() {
    if (this.rootTitleBarActionKind() === 'bookshelf') {
      Row({ space: 2 }) {
        ReaderFloatingGlassButton({
          symbol: readerUiSymbol('search'),
          identity: 'reader-bookshelf-search-entry', label: '搜索书籍',
          actionEnabled: this.rootTitleBarInteractive() && this.bookshelfContentAcceptsInput(),
          scheme: this.appThemeScheme, systemScheme: this.systemScheme,
          navigationPreferences: this.navigationPreferences, inNativeTitleBar: true,
          onAction: (): void => {
            this.journeys.libraryJourney.headerActions(this.journeys.runtime(), this.librarySearch.host)
              .onOpen(this.librarySearch.identity, this.navigationGeneration, this.detailShelfAdmissionMount);
          },
        });
        ReaderFloatingGlassButton({
          symbol: readerMoreSymbol(true),
          presentation: readerMorePresentation(true),
          identity: this.rootTitleBarMoreIdentity(), label: '更多操作',
          actionEnabled: this.rootTitleBarInteractive() && this.bookshelfContentAcceptsInput() &&
            this.rootTitleBarMoreIdentity().length > 0,
          scheme: this.appThemeScheme, systemScheme: this.systemScheme,
          navigationPreferences: this.navigationPreferences, inNativeTitleBar: true,
          onAction: (): void => {
            this.journeys.libraryJourney.headerActions(this.journeys.runtime(), this.librarySearch.host)
              .onMore(this.librarySearch.identity, this.navigationGeneration, this.detailShelfAdmissionMount,
                this.rootTitleBarMoreIdentity());
          },
        });
      }.margin({ top: READER_PRIMARY_ACTION_TOP_GAP_VP, right: this.primaryActionRightInset() });
    } else if (this.rootTitleBarActionKind() === 'discover') {
      Row() {
        ReaderFloatingGlassButton({
          symbol: readerUiSymbol('refresh'),
          identity: 'reader-discover-refresh', label: '刷新',
          actionEnabled: this.rootTitleBarInteractive() && !this.discoverPresentation.snapshot.loading,
          scheme: this.appThemeScheme, systemScheme: this.systemScheme,
          navigationPreferences: this.navigationPreferences, inNativeTitleBar: true,
          onAction: (): void => { this.discoverPresentation.operations(this.discoverRouteIdentity())?.refresh(); },
        });
      }.margin({ top: READER_PRIMARY_ACTION_TOP_GAP_VP, right: this.primaryActionRightInset() });
    }
  }

  private requiredFloatingActions(): string[] {
    if (!this.nativeTitlePage()) return [];
    if (this.route === 'discover') return ['reader-discover-refresh'];
    if (this.route !== 'bookshelf') return [];
    const more = this.librarySearch.shelfMoreIdentity(this.navigationGeneration, this.detailShelfAdmissionMount);
    if (more.length > 0) return ['reader-bookshelf-search-entry', more];
    return ['reader-bookshelf-search-entry'];
  }

  @Builder
  private pageOverlays() {
    AppOverlayHost({
      route: this.route, generation: this.navigationGeneration,
      requiresHeader: this.route !== 'reading' && !this.nativeTitlePage(),
      requiredFloatingActions: this.requiredFloatingActions(),
      reduceMotion: this.appReduceMotion, topInset: this.overlaySafeTop(),
      sourceSwitch: {
        entry: this.readingEntry, source: this.sourceSwitchPresentation, manga: this.mangaSourceSwitch,
        entryPickerAllowed: this.route === 'detail' || this.route === 'bookshelf' || this.journeys.isDetailDirectoryRoute(),
        interactive: this.searchAppForeground && !this.arkWebCapturesInput,
        consumeTopInset: true, actions: this.journeys.sourceSwitchActions,
      },
      modals: {
        groups: this.shelfGroupPresentation, imports: this.shelfMutations, json: this.jsonImportPresentation,
        expandedLayout: this.expandedLayout(),
        groupInput: (): boolean => this.searchAppForeground && !this.arkWebCapturesInput &&
          (this.route === 'bookshelf' || this.route === 'bookshelfMultiSelect' || this.route === 'detail' || this.route === 'reading') &&
          !this.journeys.bookRemovalConfirmation.isOpen() && this.jsonImportPresentation.opening === undefined &&
          this.shelfMutations.snapshot.importPresentation === undefined &&
          !this.sourceSwitchPresentation.isSurfacePresented() && !this.mangaSourceSwitch.selectionVisible,
        canRestoreImportFocus: (): boolean => this.journeys.isInteractiveBookshelfPresentation(
          this.navigationGeneration, this.journeys.runtime(), this.detailShelfAdmissionMount) &&
          !this.bookRemovalConfirmation.isOpen() && this.jsonImportPresentation.opening === undefined &&
          this.shelfGroupPresentation.groupIdentity.length === 0 &&
          !this.sourceSwitchPresentation.isSurfacePresented() && !this.mangaSourceSwitch.selectionVisible,
        canUseJson: (): boolean => this.journeys.canUseJsonImport(),
        canRestoreJsonFocus: (opening: JsonImportOpening): boolean => this.journeys.canUseJsonImport() &&
          (opening.context === 'bookSource' && this.route === 'source' ||
            opening.context === 'ruleBundle' && this.route === 'rulesManagement'),
      },
      feedback: {
        detail: this.detailShelf, messageTopInset: this.messageSafeTop(),
        startupVisible: this.bookshelfContentAcceptsInput(),
        startup: readerLegacySnapshotRecoveryView(this.journeys.runtime()?.legacySnapshotRecovery),
        interactive: this.journeys.journeyRecoveryInputAllowed(), canInteract: (): boolean => this.journeys.journeyRecoveryInputAllowed(),
        mangaVisible: this.journeys.canPresentMangaRecovery(), canRetryManga: (): boolean => this.journeys.canPresentMangaRecovery(),
        firstContentRequired: (): boolean => this.route === 'bookshelf' &&
          this.shelfRead.snapshot.visualAdmitted && !this.shelfRead.headerScrolled,
        pageInputEnabled: !this.arkWebCapturesInput && (this.route === 'bookshelf' ? this.bookshelfContentAcceptsInput() :
          this.route === 'detail' ? this.journeys.detailContentIsForeground() :
          this.shelfGroupPresentation.groupIdentity.length === 0 &&
            !this.sourceSwitchPresentation.isSurfacePresented() && !this.mangaSourceSwitch.selectionVisible),
      },
    });
  }

  private wideSettingsPane(): SettingsPane | undefined {
    if (!this.expandedLayout()) return undefined;
    if (this.route === 'settings') return this.settingsSection === 'home' ? 'general' : this.settingsSection;
    return this.navigationOwner.settingsPane();
  }

  private wideSettingsSelection(): SettingsPane {
    if (this.wideSettingsLane === 'settings-general') return 'general';
    if (this.wideSettingsLane === 'settings-backup') return 'backup';
    if (this.wideSettingsLane === 'settings-about') return 'about';
    if (this.wideSettingsLane === 'sourceTools') return 'source';
    return this.wideSettingsLane as SettingsPane;
  }

  private wideSettingsInputAllowed(): boolean {
    return this.wideSettingsPane() !== undefined && this.journeys.rulesManagementInputAllowed() &&
      !this.bookRemovalConfirmation.isOpen() && !this.nativeAlertPresented && !ReaderNativeAlertWindow.isPresented() &&
      this.navigationOwner.canSwitchSettingsPane(this.journeys.currentReadingRuntime());
  }

  private requestWideSettingsPane(pane: SettingsPane): void {
    if (!this.wideSettingsInputAllowed()) return;
    if (pane === 'source' && this.route === 'sourceTools') {
      this.journeys.sourceNavigation.returnToManagement();
      return;
    }
    if (this.wideSettingsPane() === pane) return;
    if (pane === 'general' || pane === 'backup' || pane === 'about') {
      this.journeys.settingsNavigation.returnToSettings(pane);
    } else {
      this.journeys.settingsNavigation.returnToSettings('home', false);
      this.journeys.openSettingsDestination(pane);
    }
    if (this.wideSettingsPane() === pane) this.wideSettingsMotion = 'tab';
  }

  private requestWideSettingsMainTab(tab: string): void {
    if (!this.wideSettingsInputAllowed()) return;
    if (tab === 'bookshelf') this.journeys.libraryJourney.returnToBookshelf(undefined, 'tab');
    else if (tab === 'discover') this.journeys.openDiscover(false, 'tab');
    else if (tab === 'settings') {
      if (this.route !== 'settings' || this.settingsChildDestinationIdentity.length > 0 ||
        (this.settingsSection !== 'general' && this.settingsSection !== 'home')) {
        this.journeys.settingsNavigation.returnToSettings('general');
      } else if (this.settingsPresentation.snapshot.tapBottomScrollTop) {
        this.settingsHomeScrollTopRequest += 1;
      }
    }
  }

  @Builder
  private secondaryRouteSurface(route: ReaderRoute, embeddedWide: boolean = false, paneSection?: 'general' | 'backup' | 'about',
    chrome?: ReaderSecondaryChrome, isActiveRootLane?: () => boolean) {
    AppSecondaryRouteStack({
      paint: route, embeddedWide, paneSection, secondaryChrome: chrome, isActiveRootLane,
      headerTopSafeInset: this.chromePolicy(route, embeddedWide).headerTopSafeInset,
      headerMode: this.chromePolicy(route, embeddedWide).headerMode,
      scope: this.secondaryScope(), coordinator: this.routeCoordinator,
      presentations: {
        selection: this.shelfMutations, groups: this.shelfGroupPresentation, shelfManagement: this.shelfManagement, discover: this.discoverPresentation,
        settings: this.settingsPresentation, downloads: this.downloadPresentation, rules: this.rulesPresentation,
        source: this.journeys.sourceJourney, sync: this.syncPresentation, json: this.jsonImportPresentation,
      },
      actions: {
        current: (): AppSecondaryScope => this.secondaryScope(),
        navigateBack: (): boolean => this.onBackPress(),
        showBookshelf: (): void => this.journeys.libraryJourney.returnToBookshelf(),
        showSettings: (): void => this.journeys.settingsNavigation.openSettings(),
        showDiscover: (): void => this.journeys.openDiscover(),
        openDiscoverBook: (generation: number, book: DiscoverBook): void => this.journeys.openDiscoveredBook(generation, book),
        returnToSettings: (): void => this.journeys.settingsNavigation.returnToSettings(),
        returnFromRules: (): void => this.journeys.settingsNavigation.returnFromRulesManagement(),
        settingsPaintCurrent: (route: SettingsRoute, section?: SettingsSection): boolean => this.settingsPaintCurrent(route, section),
        settingsInput: (route: SettingsRoute): boolean => this.searchAppForeground && !this.arkWebCapturesInput &&
          this.route === route && this.journeys.currentReadingRuntime() !== undefined,
        selectSettingsSection: (section: SettingsSection): void => {
          const next = this.navigationOwner.selectSettingsSection(section, (): void => { this.onBackPress(); });
          if (next !== undefined) this.publishNavigation(next);
        },
        openSettingsDestination: (destination: SettingsDestination): void => {
          if (this.route === 'settings' && settingsDestinationAllowedInSection(this.settingsSection, destination) &&
            this.journeys.currentReadingRuntime() !== undefined) {
            this.journeys.openSettingsDestination(destination);
          }
        },
        rulesIdentity: (generation: number, mounting: number): string => this.journeys.settingsNavigation.rulesIdentity(generation, mounting),
        sourceIdentity: (generation: number, mounting: number, route: 'source' | 'sourceTools'): string =>
          this.journeys.sourceNavigation.identity(generation, mounting, route),
        setSourceBackBlocked: (route: SourceBackPreviewRoute, identity: string, blocked: boolean,
          openingCurrent: boolean, identityCurrent: boolean): void => {
          if (this.sourceBackPreview.setBlocked(route, identity, blocked, openingCurrent, identityCurrent)) {
            this.sourceBackPreviewRevision += 1;
          }
        },
        sourceBounds: (bounds: ArkWebInteractiveBounds): void => { this.sourcePaneBounds = bounds; },
        captureSourceSearch: (): (() => void) | undefined => this.journeys.sourceNavigation.importSearchAction(),
        confirmSourceDelete: (options: ReaderNativeAlertOptions, current: () => boolean): void => {
          this.journeys.showIndexAlert('confirmation-cancelable', options, current);
        },
        registerTemporaryBack: (scope: TemporaryBackScope, generation: number, owner: ReaderRuntimeOwner | undefined,
          handler: (() => boolean) | undefined, identity: string, blocksSettingsSwitch?: () => boolean): void =>
          this.journeys.registerTemporaryBackBridge(scope, generation, owner, handler, identity, blocksSettingsSwitch),
        readDownload: (entry: DownloadReadingEntry): void => this.journeys.downloadNavigation.openChapter(entry),
        downloadFeedback: (message: string): void => this.journeys.showOfflineDownloadFeedback(message),
        bookshelfFeedback: (message: string, current: () => boolean): void => this.journeys.showBookshelfFeedback(message, current),
      },
      settingsDestinationPresenceChange: (identity: string, present: boolean): void => {
        if (this.settingsPresentation.paintIdentity('settings') === identity) {
          this.settingsChildDestinationIdentity = present ? identity : '';
        } else if (!present && this.settingsChildDestinationIdentity === identity) {
          this.settingsChildDestinationIdentity = '';
        }
      },
      floatingActionsHost: this.discoverFloatingActionsHost(),
    });
  }

  private secondaryScope(): AppSecondaryScope {
    return {
      route: this.route, generation: this.navigationGeneration, mounting: this.detailShelfAdmissionMount,
      instance: this.journeys.instanceIdentity, owner: this.journeys.runtime(), foreground: this.searchAppForeground,
      covered: this.arkWebCapturesInput, section: this.settingsSection, sourceOpening: this.sourceOpeningGeneration,
      sourceToolsOpening: this.sourceToolsOpeningGeneration, discoverOpening: this.discoverOpeningGeneration,
      rulesOpening: this.rulesOpeningGeneration, syncOpening: this.syncOpeningGeneration,
      expandedLayout: this.expandedLayout(), reduceMotion: this.appReduceMotion,
      footerHeight: this.primaryTabFooterHeight, settingsScrollTop: this.settingsHomeScrollTopRequest,
    };
  }

  private readerOwnsWindowEdges(): boolean {
    if (this.mangaSourceSwitch.selectionVisible) return true;
    // Detail and its standalone directory each own their safe-top inset.
    if (this.readingEntry.book !== undefined && (this.route === 'detail' || this.journeys.isDetailDirectoryRoute())) return true;
    return this.readingEntry.sessionActive && (this.route === 'reading' ||
      (this.route === 'directory' && this.directoryReturnTarget === 'readerControl'));
  }

  private mangaOwnsWindowEdges(): boolean {
    if (this.mangaSourceSwitch.selectionVisible) return true;
    return (this.readingEntry.sessionActive || this.presentedReaderDetail() !== undefined) && this.readingEntry.contentKind === 'manga' &&
      this.readerOwnsWindowEdges();
  }

  private appContentTopInset(): number {
    // Reading the revision makes Window callbacks observable to this root;
    // the metric values themselves remain owned by ReaderWindowCoordinator.
    if (this.readerWindowMetricsRevision < 0) {
      return 0;
    }
    return readerStableContentSafeTop(ReaderWindowCoordinator.metrics());
  }

  private settingsPaintCurrent(route: SettingsRoute, section: SettingsSection | undefined): boolean {
    return this.route === route && (section === undefined || this.wideSettingsPane() === section);
  }

  private onSearchVisibilityChanged(): void {
    if (!this.searchAppForeground) {
      this.readerParentAnimated = false;
      this.readingMotion.foregroundLost();
    }
    this.journeys.visibilityChanged();
  }

  private messageSafeTop(): number {
    return this.chromePolicy(this.route, false, this.directoryReturnTarget).messageSafeTop;
  }

}
