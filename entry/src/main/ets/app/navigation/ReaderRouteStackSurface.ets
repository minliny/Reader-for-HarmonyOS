import { LengthMetrics } from '@kit.ArkUI';
import lazy { BlurStrategy, DividerShowType, HdsNavDestination, HdsNavDestinationTitleMode, HdsNavigation,
  HdsNavigationTitleMode, hdsMaterial } from '@kit.UIDesignKit';
import type { AnimatorResult } from '@ohos.animator';
import { isReaderNativeChromeStyle, isReaderRealtimeBlurEnabled, type ReaderNavigationPreferences } from '../../common/HarmonyCapabilityPolicy';
import { readerHarmonyCapabilities } from '../../common/HarmonyCapabilityProbe';
import { ReaderSecondaryChrome, ReaderSecondaryTitleBar } from '../../ui/chrome/ReaderSecondaryChrome';
import { defaultNavigationPreferences } from '../../ui/surfaces/ReaderSurfaceMaterial';
import { readerSecondaryChromeRoute } from './ReaderRouteChromePolicy';
import {
  resolveRootDestinationPopInitiationPresence,
  resolveRootDestinationPreviewPresence,
} from './ReaderRootTitleBarActionPolicy';
import { readerRebaseSettingsViewport } from './ReaderSettingsPresentationPolicy';
import {
  resolvePreviewTargetVisitId,
  type BackGesturePreviewDecision,
  type ReaderRoute,
  type ReaderRouteMotionKind,
} from './ReaderNavigation';
import {
  admitTransitionCallback,
  isRetainedReaderOverlayRoute,
  resolveNativeTransitionMotion,
  resolveOverlayPopStackAction,
  type ReaderRouteSurfaceKey,
  type ReaderTransitionPlan,
} from './ReaderTransitionPlan';
import { READER_RETAINED_DETAIL_LANE, READER_ROUTE_EDGE_BACK_COMMIT_FRACTION, READER_ROUTE_PARENT_DIM,
  readerDetailSceneOpacity, readerRouteMotionPose, type ReaderDetailSceneSnapshot } from './ReaderRouteMotionModel';
import { ReaderAppearanceFadeController, ReaderPostLayoutFrame } from '../../ui/layout/ReaderPostLayoutFrame';
import type { LayoutInvariantTag } from '../../ui/layout/LayoutInvariantEvaluator';
import { readerLayoutCarrierResponseRegion } from '../../ui/layout/ReaderPageNativeAttributes';
import { READER_TOP_BAR_HEIGHT_VP } from '../../ui/layout/ReaderScrollLayout';
import { READER_LAYOUT_DEBUG_BUILD, READER_LAYOUT_INVARIANT_PROPERTY } from '../../ui/foundation/ReaderLayoutInvariantSignals';
import { motionAnimateParam, motionSpecGet, readerMotionStandardCurve } from '../../ui/foundation/MotionSpec';
import { readerMotionReducedFadeParam } from '../../ui/foundation/ReaderMotionPolicy';
import { readerMotionNowMs } from '../../ui/foundation/ReaderMotionClock';
import { READER_DETAIL_TRANSITION_HEADER, readerBeginTransition, readerRouteTransitionLaneId, readerTransitionActorX,
  readerTransitionFrameSamplingEnabled, readerTransitionsEnabled } from '../../ui/foundation/ReaderTransitionSignals';
import { readerAppColor } from '../../ui/foundation/ReaderThemeRegistry';
export type { ReaderRouteSurfaceKey } from './ReaderTransitionPlan';

const ROOT_LANE = 'reader-route-root';
const EDGE_WIDTH_VP = 18;
const NATIVE_START_TIMEOUT_MS = 300;
const NATIVE_END_GRACE_MS = 100;
const PREVIEW_END_TIMEOUT_MS = 1000;

type ReaderRouteSurfaceMotion = ReaderRouteMotionKind | 'none';

export interface ReaderRootFooterState {
  readonly route: ReaderRouteSurfaceKey;
  readonly active: boolean;
  readonly destinationCovered?: boolean;
}

interface ReaderRoutePaint {
  from: string;
  to: string;
  motion: ReaderRouteSurfaceMotion;
  fade: boolean;
  fadeOutgoing: boolean;
}

interface ReaderRouteBackPreview {
  from: ReaderRouteSurfaceKey;
  fromChrome?: ReaderSecondaryChrome;
  to: ReaderRouteSurfaceKey;
  toVisitId: number;
  commitOnly: boolean;
  width: number;
  progress: number;
  requested: boolean;
  originX?: number;
  result?: 'commit' | 'cancel';
  animation?: ReaderRouteAnimation;
}

interface ReaderRouteAnimation {
  readonly transitionId: number;
  readonly fromVisitId: number;
  readonly toVisitId: number;
  proxy?: NavigationTransitionProxy;
  settled: boolean;
  interactiveReady?: boolean;
  deadline?: number;
  retiredDestination?: string;
}

interface ReaderRootClear {
  from: string;
  switchesTab: boolean;
}

/** Renders the admitted app route in a native stack. Index owns all Back decisions. */
@Component
export struct ReaderRouteStackSurface {
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerWindowMetricsRevision') private windowMetricsRevision: number = 0;
  @StorageProp('readerReduceMotion') private storedReduceMotion: boolean = false;
  @StorageProp('readerNavigationAppearancePreferences') @Watch('onNavigationPreferencesChanged')
  private navigationPreferences: ReaderNavigationPreferences = defaultNavigationPreferences();
  @Prop @Watch('onRouteChanged') route: ReaderRouteSurfaceKey = 'settings';
  @Prop surfaceId: string = '';
  // Horizontal primary tab order; empty for side-rail or nested settings stacks.
  @Prop tabOrder: ReaderRouteSurfaceKey[] = [];
  // The outer route owns its own insets. Nested settings stacks are already inside that content.
  @Prop extendsToWindowEdges: boolean = false;
  @Prop initialRoot: ReaderRouteSurfaceKey | undefined = undefined;
  @Prop @Watch('onRouteChanged') wideSettingsLayout: boolean = false;
  @Prop settingsPresentationRoot: ReaderRouteSurfaceKey | undefined = undefined;
  @Prop @Watch('onRouteChanged') routeMotion: ReaderRouteSurfaceMotion = 'none';
  @Prop @Watch('onTransitionPlanChanged') transitionPlan: ReaderTransitionPlan | undefined = undefined;
  @Prop @Watch('onEdgeAvailabilityChanged') reduceMotion: boolean = false;
  @Prop @Watch('onEdgeAvailabilityChanged') viewportWidth: number = 0;
  @Prop @Watch('onEdgeAvailabilityChanged') backGestureEnabled: boolean = false;
  @Prop @Watch('onEdgeAvailabilityChanged') backGestureCommitOnly: boolean = false;
  @Prop @Watch('onEdgeAvailabilityChanged') backGestureDecision: BackGesturePreviewDecision | undefined = undefined;
  @Prop rootVisitId: number = 0;
  @Prop rootTitleBarActions: boolean = false;
  @Prop rootTitleBarSafeTop: number = 0;
  @Prop secondaryChromeSafeTop: number = -1;
  @Prop secondaryHeaderAuditActive: boolean = true;
  @Prop useHdsNavigation: boolean = false;
  @BuilderParam titleBarMenus: () => void = this.emptyTitleBarMenus;
  // The detail cover is a single live destination above an external retained reader.
  @Prop @Watch('onRouteChanged') readerDetailActive: boolean = false;
  @Prop @Watch('onReaderDetailSceneChanged') readerDetailScene: ReaderDetailSceneSnapshot | undefined = undefined;
  @BuilderParam content: (route: ReaderRouteSurfaceKey, secondaryChrome?: ReaderSecondaryChrome,
    isActiveRootLane?: () => boolean, isActiveDestinationLane?: () => boolean) => void;
  @BuilderParam rootFooter?: () => void;
  onRootFooterStateChange: (state: ReaderRootFooterState) => void = (_state: ReaderRootFooterState): void => {};
  onBack: () => boolean = (): boolean => false;
  onDestinationPresenceChange: (present: boolean) => void = (_present: boolean): void => {};

  private readonly pathStack: NavPathStack = new NavPathStack();
  @State @Watch('syncRootFooterState') private rootRoute: ReaderRouteSurfaceKey = 'settings';
  @State private previousTab: ReaderRouteSurfaceKey | undefined = undefined;
  @State private tabProgress: number = 1;
  @State @Watch('syncRootFooterState') private hasDestination: boolean = false;
  @State private topDestinationChrome: ReaderSecondaryChrome | undefined = undefined;
  @State @Watch('syncRootFooterState') private paint: ReaderRoutePaint | undefined = undefined;
  @State @Watch('syncRootFooterState') private pendingPushLane: string | undefined = undefined;
  @State @Watch('syncRootFooterState') private pendingPushFromRoot: boolean = false;
  @State private progress: number = 1;
  @State private secondaryTitleAppearanceOpacity: number = 1;
  private mounted: boolean = false;
  private readonly titleAppearanceFade: ReaderAppearanceFadeController = new ReaderAppearanceFadeController();
  private lastRootFooterRoute: ReaderRouteSurfaceKey | undefined = undefined;
  private lastRootFooterActive: boolean | undefined = undefined;
  private lastRootDestinationCovered: boolean | undefined = undefined;
  private rootFooterSyncGeneration: number = 0;
  private animationGeneration: number = 0;
  private tabGeneration: number = 0;
  private lastReconciledTransitionId: number = -1;
  private reconcileScheduled: boolean = false;
  private destinationVisitIds: number[] = [];
  private trackedRootVisitId: number = 0;
  private activeOverlayRoute: ReaderRouteSurfaceKey | undefined = undefined;
  private pendingRootClear: ReaderRootClear | undefined = undefined;
  private activeRouteAnimation: ReaderRouteAnimation | undefined = undefined;
  private routeAnimator: AnimatorResult | undefined = undefined;
  private routeEndTimer: number = -1;
  private pendingPushTimer: number = -1;
  private preview: ReaderRouteBackPreview | undefined = undefined;
  private appliedWideSettingsLayout: boolean = false;

  aboutToAppear(): void {
    this.mounted = true;
    this.titleAppearanceFade.syncInitial(isReaderNativeChromeStyle(this.navigationPreferences));
    this.appliedWideSettingsLayout = this.wideSettingsLayout;
    this.rootRoute = this.initialRoot ?? this.settingsPresentationRoot ?? this.route;
    if (this.rootVisitId > 0) {
      this.trackedRootVisitId = this.rootVisitId;
    } else if (this.rootRoute === this.route && this.transitionPlan !== undefined && this.transitionPlan.to.visitId > 0) {
      this.trackedRootVisitId = this.transitionPlan.to.visitId;
    } else if (this.transitionPlan !== undefined && this.transitionPlan.from.route === this.rootRoute &&
      this.transitionPlan.from.visitId > 0) {
      this.trackedRootVisitId = this.transitionPlan.from.visitId;
    }
    if (this.rootRoute !== this.route) {
      this.pushDestination(this.route, this.transitionPlan?.to.visitId ?? 0, false);
    }
    this.publishDestinationPresence(this.pathStack.size() > 0);
    this.syncRootFooterState();
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.titleAppearanceFade.cancel();
    this.secondaryTitleAppearanceOpacity = 1;
    this.setPendingPushLane(undefined);
    this.resolvePreview('cancel');
    const preview = this.preview;
    if (preview?.animation !== undefined) this.settleAnimation(preview.animation, preview.result === 'commit');
    this.clearRouteDeadline();
    this.stopRouteAnimator();
    this.animationGeneration += 1;
    this.activeRouteAnimation = undefined;
    this.activeOverlayRoute = undefined;
    this.destinationVisitIds = [];
    this.pendingRootClear = undefined;
    this.preview = undefined;
    this.paint = undefined;
    this.finishTabTransition();
    this.publishDestinationPresence(false);
    this.syncRootFooterState();
  }

  private syncRootFooterState(): void {
    const route = this.rootRoute;
    const active = this.mounted && !this.hasDestination && this.laneAcceptsInput(this.rootRoute);
    const destinationCovered = this.mounted && this.hasDestination && !this.rootPushUncovered();
    if (this.lastRootFooterRoute === route && this.lastRootFooterActive === active &&
      this.lastRootDestinationCovered === destinationCovered) return;
    this.lastRootFooterRoute = route;
    this.lastRootFooterActive = active;
    this.lastRootDestinationCovered = destinationCovered;
    const generation = ++this.rootFooterSyncGeneration;
    // Defer parent @State updates past the current ArkUI render/@Watch pass.
    void Promise.resolve().then((): void => {
      if (generation !== this.rootFooterSyncGeneration) return;
      this.onRootFooterStateChange({ route, active, destinationCovered });
    });
  }

  private routePath(route: ReaderRouteSurfaceKey): NavPathInfo {
    return {
      name: route,
      param: readerSecondaryChromeRoute(route, this.extendsToWindowEdges)
        ? new ReaderSecondaryChrome(readerHarmonyCapabilities().nativeNavigation) : undefined,
    };
  }

  private effectiveRootVisitId(): number {
    return this.rootVisitId > 0 ? this.rootVisitId : this.trackedRootVisitId;
  }

  private matchesPreviewTarget(preview: ReaderRouteBackPreview): boolean {
    if (preview.toVisitId > 0 && this.transitionPlan !== undefined && this.transitionPlan.to.visitId > 0) {
      return this.transitionPlan.to.visitId === preview.toVisitId;
    }
    return this.route === preview.to;
  }

  private effectiveBackGestureEnabled(): boolean {
    if (this.backGestureDecision !== undefined) return this.backGestureDecision.allowInteractivePreview;
    return this.backGestureEnabled;
  }

  private effectiveBackGestureCommitOnly(): boolean {
    if (this.backGestureDecision !== undefined) {
      return !this.backGestureDecision.allowInteractivePreview && this.backGestureDecision.allowCommit;
    }
    return this.backGestureCommitOnly;
  }

  private onEdgeAvailabilityChanged(): void {
    const preview = this.preview;
    if (preview?.requested === true && this.matchesPreviewTarget(preview)) {
      this.resolvePreview('commit');
      return;
    }
    if (preview !== undefined) {
      const allowInteractive = this.effectiveBackGestureEnabled();
      const allowCommitOnly = this.effectiveBackGestureCommitOnly();
      const interactiveDowngraded = !preview.commitOnly && !allowInteractive;
      const unavailable = !allowInteractive && !allowCommitOnly;
      if (interactiveDowngraded || unavailable || this.reduceMotion || this.viewportWidth !== preview.width) {
        this.resolvePreview('cancel');
      }
    }
  }

  private scheduleReconcile(): void {
    if (!this.mounted || this.reconcileScheduled) return;
    this.reconcileScheduled = true;
    void Promise.resolve().then((): void => {
      this.reconcileScheduled = false;
      if (!this.mounted) return;
      this.syncRootFooterState();
      this.reconcile();
    });
  }

  private onTransitionPlanChanged(): void {
    this.scheduleReconcile();
  }

  private onReaderDetailSceneChanged(): void {
    this.syncRootFooterState();
    if (this.mounted && this.readerDetailScene?.phase === 'retired') {
      this.scheduleReconcile();
    }
  }

  private onRouteChanged(): void {
    this.scheduleReconcile();
  }

  private pushDestination(route: ReaderRouteSurfaceKey, visitId: number, animated: boolean): void {
    this.pathStack.pushPath(this.routePath(route), animated);
    this.destinationVisitIds.push(visitId);
  }

  private replaceDestination(route: ReaderRouteSurfaceKey, visitId: number, animated: boolean): void {
    this.pathStack.replacePath(this.routePath(route), animated);
    if (this.destinationVisitIds.length > 0) this.destinationVisitIds[this.destinationVisitIds.length - 1] = visitId;
    else this.destinationVisitIds.push(visitId);
  }

  private popToDestination(route: ReaderRouteSurfaceKey, targetVisitId: number | undefined, animated: boolean): void {
    const names = this.pathStack.getAllPathName();
    if (names.length === 0) {
      this.rootRoute = route;
      return;
    }
    if (route === this.rootRoute) {
      this.clearRootDestinations(names[names.length - 1], animated, false);
      return;
    }
    let targetIndex = -1;
    if (targetVisitId !== undefined && targetVisitId > 0) {
      targetIndex = this.destinationVisitIds.lastIndexOf(targetVisitId);
    }
    if (targetIndex >= 0 && targetIndex < names.length - 1) {
      const popCount = names.length - 1 - targetIndex;
      if (popCount === 1) {
        this.pathStack.pop(animated);
        this.destinationVisitIds.pop();
      } else {
        this.pathStack.popToIndex(targetIndex, animated);
        this.destinationVisitIds = this.destinationVisitIds.slice(0, targetIndex + 1);
      }
      return;
    }
    if (targetIndex < 0) {
      this.replaceDestination(route, targetVisitId ?? 0, animated);
    }
  }

  private activeOverlayKey(): ReaderRouteSurfaceKey | undefined {
    if (this.activeOverlayRoute !== undefined) return this.activeOverlayRoute;
    if (isRetainedReaderOverlayRoute(this.transitionPlan?.overlayRoute)) return this.transitionPlan?.overlayRoute;
    if (this.readerDetailActive || this.readerDetailScene !== undefined) return 'detail';
    return undefined;
  }

  private isOverlayRoute(route: ReaderRouteSurfaceKey): boolean {
    const overlay = this.activeOverlayKey();
    return overlay !== undefined && route === overlay;
  }

  private popOverlayByVisitId(overlayVisitId: number): void {
    const names = this.pathStack.getAllPathName();
    const topMatchesActiveOverlay = this.activeOverlayRoute !== undefined &&
      names.length > 0 && names[names.length - 1] === this.activeOverlayRoute;
    const action = resolveOverlayPopStackAction(this.destinationVisitIds, overlayVisitId, topMatchesActiveOverlay);
    if (action.kind === 'popTop') {
      this.pathStack.pop(false);
      this.destinationVisitIds.pop();
    } else if (action.kind === 'clear') {
      this.pathStack.clear(false);
      this.destinationVisitIds = [];
    } else if (action.kind === 'popToIndex') {
      this.pathStack.popToIndex(action.index, false);
      this.destinationVisitIds = this.destinationVisitIds.slice(0, action.index + 1);
    }
    this.activeOverlayRoute = undefined;
  }

  private reconcile(): void {
    const plan = this.transitionPlan !== undefined &&
      (this.transitionPlan.to.lane === this.route || this.transitionPlan.to.route === this.route)
      ? this.transitionPlan
      : undefined;
    if (plan !== undefined && plan.transitionId === this.lastReconciledTransitionId) return;
    const settingsRoot = this.settingsPresentationRoot;
    const rebaseSettings = readerRebaseSettingsViewport(this.appliedWideSettingsLayout, this.wideSettingsLayout,
      settingsRoot !== undefined);
    if (this.pendingPushLane !== undefined && (this.routeMotion === 'none' || this.route !== this.pendingPushLane)) {
      this.setPendingPushLane(undefined);
    }
    const preview = this.preview;
    if (preview !== undefined) {
      if (rebaseSettings) this.resolvePreview('cancel');
      else if (preview.requested && this.matchesPreviewTarget(preview)) this.resolvePreview('commit');
      else if (this.route !== preview.from) this.resolvePreview('cancel');
      return;
    }
    let names = this.pathStack.getAllPathName();
    let top = names.length > 0 ? names[names.length - 1] : this.rootRoute;
    const showsOverlay = (plan !== undefined && plan.incomingOverlay) ||
      (this.readerDetailActive && this.route === 'detail');
    // When a newer plan arrives while an animation is still active, settle the
    // superseded animation so rapid consecutive navigations never deadlock.
    if (this.activeRouteAnimation !== undefined) {
      const active = this.activeRouteAnimation;
      const superseded = plan !== undefined &&
        (plan.transitionId !== active.transitionId || plan.to.visitId !== active.toVisitId);
      if (superseded) {
        this.settleAnimation(active, true);
        this.clearRouteDeadline();
        this.stopRouteAnimator();
        this.activeRouteAnimation = undefined;
        this.paint = undefined;
        this.progress = 1;
        names = this.pathStack.getAllPathName();
        top = names.length > 0 ? names[names.length - 1] : this.rootRoute;
      } else {
        if (!showsOverlay && names.length > 0 && top !== this.route &&
          (this.route === this.rootRoute || this.routeMotion === 'pop' || this.routeMotion === 'tab')) {
          active.retiredDestination = top;
        }
        return;
      }
    }
    this.appliedWideSettingsLayout = this.wideSettingsLayout;
    if (rebaseSettings && settingsRoot !== undefined && (this.rootRoute !== settingsRoot || top !== this.route)) {
      // Width changes transfer the active pane to the outer stack without a
      // tab or Back intent. Keep Settings as the native ancestor.
      this.pendingRootClear = undefined;
      this.clearRouteDeadline();
      this.finishTabTransition();
      this.setPendingPushLane(undefined);
      this.rootRoute = settingsRoot;
      if (this.route === settingsRoot && plan !== undefined && plan.to.visitId > 0) {
        this.trackedRootVisitId = plan.to.visitId;
      }
      this.pathStack.clear(false);
      this.destinationVisitIds = [];
      if (this.route !== settingsRoot) this.pushDestination(this.route, plan?.to.visitId ?? 0, false);
      this.publishDestinationPresence(this.pathStack.size() > 0);
      return;
    }
    if (this.pendingRootClear !== undefined) {
      // ArkUI has not yet observed the clear. A newer tab can replace the
      // incoming root under the same outgoing destination.
      if (this.routeMotion === 'tab' && !rebaseSettings) this.rootRoute = this.route;
      return;
    }
    if (plan === undefined) return;
    const cmd = plan.stackCommand;
    if (cmd.kind === 'overlayPop') {
      if (this.readerDetailScene !== undefined && this.readerDetailScene.phase !== 'retired') return;
      this.lastReconciledTransitionId = plan.transitionId;
      this.popOverlayByVisitId(plan.from.visitId);
      this.publishDestinationPresence(this.pathStack.size() > 0);
      return;
    }
    this.lastReconciledTransitionId = plan.transitionId;
    if (cmd.kind === 'overlayPush') {
      this.activeOverlayRoute = cmd.route;
      this.pushDestination(cmd.route, cmd.visitId, false);
      this.publishDestinationPresence(this.pathStack.size() > 0);
      return;
    }
    this.activeOverlayRoute = undefined;
    if (cmd.kind === 'noop') {
      if (names.length === 0 && plan.to.visitId > 0) this.trackedRootVisitId = plan.to.visitId;
      return;
    }
    if (top === this.route && cmd.kind !== 'switchTab' && cmd.kind !== 'clearToRoot') return;
    if (cmd.kind !== 'switchTab') this.finishTabTransition();
    if (cmd.kind === 'switchTab') {
      this.trackedRootVisitId = cmd.rootVisitId;
      if (names.length === 0) {
        this.switchRootTab(cmd.rootRoute);
      } else {
        this.finishTabTransition();
        this.rootRoute = cmd.rootRoute;
        this.clearRootDestinations(top, true, true);
        return;
      }
    } else if (cmd.kind === 'clearToRoot') {
      this.trackedRootVisitId = cmd.rootVisitId;
      this.clearRootDestinations(top, cmd.animated, cmd.switchesTab);
      return;
    } else if (cmd.kind === 'pop') {
      this.popToDestination(cmd.targetRoute, cmd.targetVisitId, cmd.animated);
    } else if (cmd.kind === 'replace') {
      this.replaceDestination(cmd.route, cmd.visitId, cmd.animated);
    } else {
      if (cmd.animated) this.setPendingPushLane(cmd.route, names.length === 0 && !this.hasDestination);
      this.pushDestination(cmd.route, cmd.visitId, cmd.animated);
    }
    this.publishDestinationPresence(this.pathStack.size() > 0);
  }

  private destinationChromeAt(index: number): ReaderSecondaryChrome | undefined {
    const param = this.pathStack.getParamByIndex(index) as Object | undefined;
    return param instanceof ReaderSecondaryChrome ? param : undefined;
  }

  private publishDestinationPresence(present: boolean): void {
    this.topDestinationChrome = present ? this.destinationChromeAt(this.pathStack.size() - 1) : undefined;
    this.hasDestination = present;
    this.onDestinationPresenceChange(present);
  }

  private clearRootDestinations(from: string, animate: boolean, switchesTab: boolean = false): void {
    if (animate) {
      const clearing: ReaderRootClear = { from, switchesTab };
      this.pendingRootClear = clearing;
      // The logical stack empties before the destination stops painting.
      this.armRouteDeadline(NATIVE_START_TIMEOUT_MS, (): void => {
        if (this.pendingRootClear !== clearing) return;
        this.pendingRootClear = undefined;
        this.publishDestinationPresence(this.pathStack.size() > 0);
        this.onRouteChanged();
      });
    }
    this.pathStack.clear(animate);
    this.destinationVisitIds = [];
    if (!animate) {
      this.publishDestinationPresence(this.pathStack.size() > 0);
    } else if (resolveRootDestinationPopInitiationPresence(switchesTab, this.pathStack.size()) === false) {
      // Synchronize local hasDestination with parent presence at pop initiation so root title bar actions restore immediately.
      this.publishDestinationPresence(false);
    }
  }

  private finishTabTransition(): void {
    this.tabGeneration += 1;
    this.previousTab = undefined;
    this.tabProgress = 1;
  }

  private switchRootTab(route: ReaderRouteSurfaceKey): void {
    if (route === this.rootRoute) return;
    const previous = this.rootRoute;
    const generation = ++this.tabGeneration;
    this.previousTab = previous;
    this.tabProgress = 0;
    this.rootRoute = route;
    const isCurrent = (): boolean => this.mounted && generation === this.tabGeneration && this.rootRoute === route;
    const finish = (): void => { if (isCurrent()) this.finishTabTransition(); };
    const context = this.getUIContext();
    try {
      context.postFrameCallback(new ReaderPostLayoutFrame(context, (): void => {
        if (!isCurrent()) return;
        try {
          context.animateTo(this.reduceMotion ? readerMotionReducedFadeParam(finish) : motionAnimateParam('app.navigation.tab', finish),
            (): void => { this.tabProgress = 1; });
        } catch (_) { finish(); }
      }));
    } catch (_) { finish(); }
  }

  private rootTabs(): ReaderRouteSurfaceKey[] {
    return this.previousTab === undefined ? [this.rootRoute] : [this.previousTab, this.rootRoute];
  }

  private tabSlideDirection(): number {
    const previous = this.previousTab;
    if (this.reduceMotion || previous === undefined || previous === this.rootRoute) return 0;
    const fromIndex = this.tabOrder.indexOf(previous);
    const toIndex = this.tabOrder.indexOf(this.rootRoute);
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return 0;
    return toIndex > fromIndex ? 1 : -1;
  }

  private rootTabOpacity(route: ReaderRouteSurfaceKey): number {
    if (route !== this.rootRoute) return 1;
    // Horizontal tab slides keep full opacity; non-tab layouts fade the incoming root in.
    return this.tabSlideDirection() !== 0 ? 1 : this.tabProgress;
  }

  private rootTabTranslateX(route: ReaderRouteSurfaceKey): number {
    const direction = this.tabSlideDirection();
    if (direction === 0) return 0;
    const width = Math.max(0, this.viewportWidth);
    return route === this.rootRoute ?
      direction * width * (1 - this.tabProgress) : -direction * width * this.tabProgress;
  }

  private rootPushUncovered(): boolean {
    if (this.pendingPushLane !== undefined && this.pendingPushFromRoot) return true;
    if (this.paint !== undefined) return this.paint.motion === 'push' && this.paint.from === ROOT_LANE;
    return !this.hasDestination && this.route !== this.rootRoute && this.routeMotion === 'push';
  }

  private rootTitleBarActive(): boolean {
    return this.rootTitleBarActions && (!this.hasDestination || this.rootPushUncovered());
  }

  @Builder
  private emptyTitleBarMenus() {}

  private settleAnimation(animation: ReaderRouteAnimation, finish: boolean): void {
    const proxy = animation.proxy;
    if (animation.settled || proxy === undefined) return;
    // The platform can finish before delivering onTransitionEnd. After its
    // deadline only the native timeout path is allowed to settle this proxy.
    if (animation.deadline !== undefined && readerMotionNowMs() >= animation.deadline) return;
    animation.settled = true;
    try {
      if (finish) proxy.finishTransition();
      else proxy.cancelTransition?.();
    } catch (_) {
      // The local deadline still releases the route if the native proxy disappeared.
    }
  }

  private stopRouteAnimator(): void {
    const animator = this.routeAnimator;
    this.routeAnimator = undefined;
    try { animator?.cancel(); } catch (_) { /* Route animator may already be finished or its native proxy destroyed. */ }
  }

  private clearRouteDeadline(): void {
    if (this.routeEndTimer >= 0) clearTimeout(this.routeEndTimer);
    this.routeEndTimer = -1;
  }

  // ArkUI can mount the destination before it supplies the native transition proxy.
  private setPendingPushLane(lane: string | undefined, fromRoot: boolean = false): void {
    if (this.pendingPushTimer >= 0) clearTimeout(this.pendingPushTimer);
    this.pendingPushTimer = -1;
    this.pendingPushFromRoot = lane !== undefined && fromRoot;
    this.pendingPushLane = lane;
    if (lane !== undefined) {
      this.pendingPushTimer = setTimeout((): void => {
        this.pendingPushTimer = -1;
        this.pendingPushFromRoot = false;
        this.pendingPushLane = undefined;
      }, NATIVE_START_TIMEOUT_MS);
    }
  }

  private armRouteDeadline(delay: number, expire: () => void): void {
    this.clearRouteDeadline();
    this.routeEndTimer = setTimeout((): void => {
      this.routeEndTimer = -1;
      expire();
    }, delay);
  }

  private completeRouteAnimation(animation: ReaderRouteAnimation, preview?: ReaderRouteBackPreview): void {
    if (!this.mounted || this.activeRouteAnimation !== animation) return;
    this.setPendingPushLane(undefined);
    this.clearRouteDeadline();
    this.stopRouteAnimator();
    if (animation.retiredDestination === this.route &&
      this.pathStack.getAllPathName()[this.pathStack.size() - 1] === this.route) {
      // An exit and re-entry may be admitted while the previous native push is still settling.
      this.pathStack.replacePath(this.routePath(this.route), { animated: false, launchMode: LaunchMode.NEW_INSTANCE });
      const replacementVisitId = this.transitionPlan?.to.visitId ?? 0;
      if (this.destinationVisitIds.length > 0) this.destinationVisitIds[this.destinationVisitIds.length - 1] = replacementVisitId;
      else this.destinationVisitIds.push(replacementVisitId);
    }
    this.activeRouteAnimation = undefined;
    this.paint = undefined;
    this.progress = 1;
    if (preview !== undefined && this.preview === preview) {
      if (preview.result === 'commit') this.destinationVisitIds = this.destinationVisitIds.slice(0, this.pathStack.size());
      this.preview = undefined;
    }
    this.publishDestinationPresence(this.pathStack.size() > 0);
    this.onRouteChanged();
  }

  private nativeTransition(from: NavContentInfo, to: NavContentInfo, operation: NavigationOperation): NavigationAnimatedTransition {
    const isPopOp = operation === NavigationOperation.POP;
    const clearing = this.pendingRootClear;
    if (clearing !== undefined && (!isPopOp || from.name !== clearing.from || to.name !== undefined)) {
      // A late callback from the previous mutation must leave the root clear's deadline armed.
      return { timeout: NATIVE_START_TIMEOUT_MS, transition: (proxy: NavigationTransitionProxy): void => {
        this.settleAnimation({ transitionId: 0, fromVisitId: 0, toVisitId: 0, proxy, settled: false }, true);
      } };
    }
    const ticket = ++this.animationGeneration;
    const preview = isPopOp && from.name === this.preview?.from ? this.preview : undefined;
    const tabReset = clearing?.switchesTab === true;
    if (clearing !== undefined) {
      this.pendingRootClear = undefined;
      this.clearRouteDeadline();
    }
    const plan = this.transitionPlan;
    const transitionId = plan?.transitionId ?? ticket;
    const fromVisitId = plan?.from.visitId ?? 0;
    const toVisitId = plan?.to.visitId ?? ticket;
    const motion: ReaderRouteSurfaceMotion = preview !== undefined
      ? 'pop'
      : resolveNativeTransitionMotion(plan, this.routeMotion, tabReset);
    const id = motion === 'pop' ? 'app.navigation.pop' : motion === 'tab' ? 'app.navigation.tab' : 'app.navigation.push';
    const fade = this.reduceMotion || motion === 'tab';
    const duration = motion === 'none'
      ? 0
      : (this.reduceMotion ? motionSpecGet('app.motion.reduced.fade')?.durationMs : motionSpecGet(id)?.durationMs);
    const timeout = preview !== undefined ? undefined : duration === undefined ? 1000 : duration + 300;
    const animation: ReaderRouteAnimation = {
      transitionId,
      fromVisitId,
      toVisitId,
      settled: false,
      deadline: timeout === undefined ? undefined : readerMotionNowMs() + timeout,
    };
    const isCurrentCallback = (): boolean => {
      const active = this.activeRouteAnimation;
      if (!this.mounted || active !== animation || ticket !== this.animationGeneration) return false;
      return admitTransitionCallback(active, transitionId, toVisitId);
    };
    if (this.mounted) {
      this.activeRouteAnimation = animation;
      if (preview !== undefined) preview.animation = animation;
      if (timeout !== undefined) {
        this.armRouteDeadline(timeout + NATIVE_END_GRACE_MS, (): void => {
          if (isCurrentCallback()) this.completeRouteAnimation(animation);
        });
      }
    }
    return {
      isInteractive: preview !== undefined,
      timeout,
      transition: (proxy: NavigationTransitionProxy): void => {
        if (animation.settled || animation.proxy !== undefined) return;
        animation.proxy = proxy;
        if (!isCurrentCallback()) {
          this.settleAnimation(animation, preview !== undefined ? preview.result === 'commit' : true);
          return;
        }
        if (motion === 'none') {
          this.settleAnimation(animation, true);
          this.completeRouteAnimation(animation, preview);
          return;
        }
        this.stopRouteAnimator();
        this.paint = { from: from.name ?? ROOT_LANE, to: to.name ?? ROOT_LANE, motion, fade,
          fadeOutgoing: motion === 'pop' };
        if (motion === 'push' || motion === 'pop') {
          if (preview?.result === undefined) this.observeRouteMotion(preview === undefined ? motion : 'preview',
            motion === 'pop' ? from.name ?? ROOT_LANE : to.name ?? ROOT_LANE, preview?.originX);
        }
        this.setPendingPushLane(undefined);
        this.progress = 0;
        const finish = (): void => {
          if (preview === undefined && isCurrentCallback()) this.settleAnimation(animation, true);
        };
        const parameters = this.reduceMotion ? readerMotionReducedFadeParam(finish) : motionAnimateParam(id, finish);
        if (duration !== undefined) parameters.duration = duration;
        // Native interactive progress must map directly to pointer distance.
        if (preview !== undefined) parameters.curve = Curve.Linear;
        const context = this.getUIContext();
        const start = (): void => {
          if (!isCurrentCallback() || animation.settled) return;
          try {
            if (readerTransitionFrameSamplingEnabled() && preview === undefined && !fade && duration !== undefined && duration > 0) {
              this.stopRouteAnimator();
              const animator = context.createAnimator({
                duration, easing: 'linear', delay: 0, fill: 'forwards',
                direction: 'normal', iterations: 1, begin: 0, end: 1,
              });
              this.routeAnimator = animator;
              animator.onFrame = (fraction: number): void => {
                if (this.routeAnimator === animator && isCurrentCallback() && !animation.settled) {
                  this.progress = readerMotionStandardCurve().interpolate(fraction);
                }
              };
              animator.onFinish = (): void => {
                if (this.routeAnimator === animator) {
                  this.routeAnimator = undefined;
                  if (isCurrentCallback() && !animation.settled) {
                    this.progress = 1;
                    finish();
                  }
                }
              };
              animator.play();
            } else {
              context.animateTo(parameters, (): void => {
                if (isCurrentCallback()) this.progress = 1;
              });
              if (preview !== undefined) {
                animation.interactiveReady = true;
                proxy.updateTransition?.(preview.progress);
                this.applyPreviewResult(preview);
              }
            }
          } catch (_) {
            if (preview !== undefined) {
              animation.interactiveReady = true;
              this.resolvePreview('cancel');
              this.applyPreviewResult(preview);
            } else {
              finish();
            }
          }
        };
        try {
          context.postFrameCallback(new ReaderPostLayoutFrame(context, start));
        } catch (_) {
          start();
        }
      },
      onTransitionEnd: (_success: boolean): void => {
        if (!isCurrentCallback()) return;
        animation.settled = true;
        this.completeRouteAnimation(animation, preview);
      },
    };
  }

  private laneX(route: ReaderRouteSurfaceKey, lane: string): number {
    const width = Math.max(0, this.viewportWidth);
    const detail = this.readerDetailScene;
    if (detail !== undefined && this.isOverlayRoute(route)) {
      return readerRouteMotionPose('push', 'child', width, detail.coverage, this.reduceMotion);
    }
    if (detail !== undefined && detail.phase !== 'retired') return 0;
    const paint = this.paint;
    if (paint === undefined) return this.pendingPushLane === lane ? width : 0;
    if (paint.fade || paint.motion === 'tab' || paint.motion === 'none') return 0;
    if (lane === paint.from) return readerRouteMotionPose(paint.motion, paint.motion === 'pop' ? 'child' : 'parent',
      width, this.progress);
    if (lane === paint.to) return readerRouteMotionPose(paint.motion, paint.motion === 'pop' ? 'parent' : 'child',
      width, this.progress);
    return 0;
  }

  private laneDimOpacity(lane: string): number {
    const paint = this.paint;
    if (paint === undefined || paint.fade ||
      (this.readerDetailScene !== undefined && this.readerDetailScene.phase !== 'retired')) return 0;
    return paint.motion === 'pop' ?
      (lane === paint.to ? READER_ROUTE_PARENT_DIM * (1 - this.progress) : 0) :
      (lane === paint.from ? READER_ROUTE_PARENT_DIM * this.progress : 0);
  }

  private laneOpacity(route: ReaderRouteSurfaceKey, lane: string): number {
    const detail = this.readerDetailScene;
    if (detail !== undefined && detail.phase !== 'retired') {
      return !this.isOverlayRoute(route) ? 0 : readerDetailSceneOpacity(detail.coverage, this.reduceMotion);
    }
    const paint = this.paint;
    if (paint === undefined && this.pendingPushLane === lane && this.reduceMotion) return 0;
    if (paint?.fade !== true) return 1;
    if (paint.fadeOutgoing) return lane === paint.from ? 1 - this.progress : 1;
    return lane === paint.to ? this.progress : 1;
  }

  private laneAcceptsInput(route: ReaderRouteSurfaceKey): boolean {
    if (route !== this.route) return false;
    const detail = this.readerDetailScene;
    return detail === undefined || (detail.phase === 'retired' ? !this.isOverlayRoute(route) : detail.phase === 'covered');
  }

  private laneId(route: ReaderRouteSurfaceKey, lane: string): string | undefined {
    if (!readerTransitionsEnabled()) return undefined;
    return readerRouteTransitionLaneId(this.surfaceId,
      route === 'detail' && this.readerDetailScene !== undefined ? READER_RETAINED_DETAIL_LANE : lane);
  }

  private destinationBack(route: ReaderRouteSurfaceKey): boolean {
    // Consume the platform pop only on the active destination. No automatic
    // native pop may retire a route while Index handles a modal or an exit ACK.
    if (route === this.route) {
      if (this.preview !== undefined) {
        if (this.preview.commitOnly) {
          const shouldCommit = !this.preview.requested;
          this.preview.requested = true;
          this.preview = undefined;
          if (shouldCommit) this.onBack();
        } else {
          this.requestPreviewBack(this.preview);
        }
      } else {
        this.onBack();
      }
    }
    return true;
  }

  private beginPreview(offset: number): void {
    const allowInteractive = this.effectiveBackGestureEnabled();
    const allowCommitOnly = this.effectiveBackGestureCommitOnly();
    const commitOnly = allowCommitOnly || !allowInteractive;
    if (this.readerDetailActive || (!allowInteractive && !allowCommitOnly) ||
      this.reduceMotion || !this.hasDestination || this.viewportWidth <= 0 ||
      this.preview !== undefined || this.activeRouteAnimation !== undefined) return;
    const names = this.pathStack.getAllPathName();
    if (names[names.length - 1] !== this.route) return;
    this.setPendingPushLane(undefined);
    const target = names.length < 2 ? this.rootRoute : names[names.length - 2] as ReaderRouteSurfaceKey;
    const toVisitId = resolvePreviewTargetVisitId(names.length, this.destinationVisitIds, this.effectiveRootVisitId());
    const originX = readerTransitionsEnabled() ? readerTransitionActorX(this.getUIContext(),
      readerRouteTransitionLaneId(this.surfaceId, this.route)) : undefined;
    this.preview = { from: this.route, fromChrome: this.destinationChromeAt(names.length - 1),
      to: target, toVisitId, commitOnly, width: this.viewportWidth, progress: 0, requested: false, originX };
    this.updatePreview(offset);
    // For commit-only states (e.g. shared presentation overwritten), never expose the underlying frame interactively.
    if (!commitOnly) this.pathStack.pop(true);
  }

  private updatePreview(offset: number): void {
    const preview = this.preview;
    if (preview === undefined || preview.requested || preview.result !== undefined) return;
    preview.progress = Math.min(1, Math.max(0, offset / preview.width));
    if (preview.commitOnly) return;
    const animation = preview.animation;
    if (animation?.interactiveReady === true && !animation.settled) animation.proxy?.updateTransition?.(preview.progress);
  }

  private endPreview(offset: number): void {
    const preview = this.preview;
    if (preview === undefined) return;
    this.updatePreview(offset);
    if (preview.commitOnly) {
      const shouldCommit = !preview.requested && preview.progress >= READER_ROUTE_EDGE_BACK_COMMIT_FRACTION;
      preview.requested = true;
      this.preview = undefined;
      if (shouldCommit) this.onBack();
      return;
    }
    if (preview.progress >= READER_ROUTE_EDGE_BACK_COMMIT_FRACTION) this.requestPreviewBack(preview);
    else this.resolvePreview('cancel');
  }

  private requestPreviewBack(preview: ReaderRouteBackPreview): void {
    if (preview.requested || preview.result !== undefined) return;
    if (this.route !== preview.from) { this.resolvePreview('cancel'); return; }
    preview.requested = true;
    let consumed: boolean = false;
    try { consumed = this.onBack(); }
    catch (_error) { this.resolvePreview('cancel'); return; }
    if (!consumed) { this.resolvePreview('cancel'); return; }
    if (this.preview !== preview || !this.mounted) return;
    const resolve = (): void => {
      if (this.preview === preview && preview.result === undefined)
        this.resolvePreview(this.matchesPreviewTarget(preview) ? 'commit' : 'cancel');
    };
    if (preview.result === undefined) this.armRouteDeadline(PREVIEW_END_TIMEOUT_MS, resolve);
    try {
      const context = this.getUIContext();
      context.postFrameCallback(new ReaderPostLayoutFrame(context, resolve));
    }
    catch (_) { resolve(); }
  }

  private resolvePreview(result: 'commit' | 'cancel'): void {
    const preview = this.preview;
    if (preview === undefined || preview.result !== undefined) return;
    preview.result = result;
    if (preview.commitOnly) {
      this.preview = undefined;
      return;
    }
    const remaining = (result === 'cancel' ? preview.progress : 1 - preview.progress) * preview.width;
    this.observeRouteMotion(result === 'cancel' ? 'cancel' : 'pop', preview.from, preview.originX, remaining <= 2);
    if (resolveRootDestinationPreviewPresence(result, this.pathStack.size()) === false) {
      this.publishDestinationPresence(false);
    }
    if (this.mounted) {
      this.armRouteDeadline(PREVIEW_END_TIMEOUT_MS, (): void => {
        if (this.preview !== preview) return;
        if (preview.animation !== undefined) {
          this.settleAnimation(preview.animation, result === 'commit');
          this.completeRouteAnimation(preview.animation, preview);
        } else {
          if (result === 'commit') this.destinationVisitIds = this.destinationVisitIds.slice(0, this.pathStack.size());
          this.preview = undefined;
          this.publishDestinationPresence(this.pathStack.size() > 0);
          this.onRouteChanged();
        }
      });
    }
    this.applyPreviewResult(preview);
  }

  private applyPreviewResult(preview: ReaderRouteBackPreview): void {
    if (preview.animation?.interactiveReady === true && preview.result !== undefined) {
      this.settleAnimation(preview.animation, preview.result === 'commit');
    }
  }

  private observeRouteMotion(action: string, lane: string, routeOriginX?: number, stationary: boolean = false): void {
    if (!readerTransitionsEnabled()) return;
    readerBeginTransition({ kind: 'route', action, subject: lane, scope: `route:${this.surfaceId}`,
      nodes: [readerRouteTransitionLaneId(this.surfaceId, lane)], staticMotion: this.reduceMotion || stationary, routeOriginX });
  }

  private isActiveDestinationLane(route: ReaderRouteSurfaceKey, lane: string, chrome?: ReaderSecondaryChrome): boolean {
    // A completed or non-animated reconciliation can change the top without changing stack presence.
    void this.topDestinationChrome;
    if (route !== this.route) return false;
    const top = this.pathStack.size() - 1;
    if (lane === ROOT_LANE) return route === this.rootRoute && top < 0;
    if (chrome === undefined || this.activeRouteAnimation?.retiredDestination === route) return false;
    if (this.preview?.from === route && this.preview.fromChrome === chrome && this.preview.result !== 'commit') return true;
    return top >= 0 && this.destinationChromeAt(top) === chrome;
  }

  @Builder
  private lane(route: ReaderRouteSurfaceKey, lane: string, chrome?: ReaderSecondaryChrome) {
    Stack({ alignContent: Alignment.TopStart }) {
      this.content(route, chrome, (): boolean => lane === ROOT_LANE && route === this.rootRoute && route === this.route,
        (): boolean => this.isActiveDestinationLane(route, lane, chrome));
      Column().width('100%').height('100%').backgroundColor(Color.Black)
        .opacity(this.laneDimOpacity(lane)).hitTestBehavior(HitTestMode.None)
        .accessibilityLevel('no-hide-descendants');
    }
    .width('100%').height('100%')
    .id(this.laneId(route, lane))
    .backgroundColor(readerAppColor('app.window.background', this.scheme))
    .expandSafeArea(this.extendsToWindowEdges ? [SafeAreaType.SYSTEM, SafeAreaType.CUTOUT] : [],
      this.extendsToWindowEdges ? [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM] : [])
    .translate({ x: this.laneX(route, lane) })
    .opacity(this.laneOpacity(route, lane))
    .visibility(this.isOverlayRoute(route) && this.readerDetailScene?.phase === 'retired' ? Visibility.Hidden : Visibility.Visible)
    .enabled(!(this.isOverlayRoute(route) && this.readerDetailScene?.phase === 'retired'))
    .hitTestBehavior(this.laneAcceptsInput(route) ? HitTestMode.Default : HitTestMode.None)
    .accessibilityLevel(this.laneAcceptsInput(route) ? 'auto' : 'no-hide-descendants');
  }

  @Builder
  private destination(name: string, param?: Object) {
    if (param instanceof ReaderSecondaryChrome && param.hdsAvailable) {
      this.hdsDestination(name as ReaderRouteSurfaceKey, param);
    } else {
      NavDestination() {
        this.lane(name as ReaderRouteSurfaceKey, name, param as ReaderSecondaryChrome | undefined);
      }
      .backgroundColor(Color.Transparent)
      .hideTitleBar(true)
      .hideToolBar(true)
      .expandSafeArea(this.extendsToWindowEdges ? [SafeAreaType.SYSTEM, SafeAreaType.CUTOUT] : [],
        this.extendsToWindowEdges ? [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM] : [])
      .ignoreLayoutSafeArea([LayoutSafeAreaType.SYSTEM], this.extendsToWindowEdges ?
        [LayoutSafeAreaEdge.TOP, LayoutSafeAreaEdge.BOTTOM] : [])
      .onBackPressed((): boolean => this.destinationBack(name as ReaderRouteSurfaceKey));
    }
  }

  private onNavigationPreferencesChanged(): void {
    const nextNative = isReaderNativeChromeStyle(this.navigationPreferences);
    this.titleAppearanceFade.handleChromeChanged(
      nextNative,
      this.hasDestination && nextNative,
      (): UIContext => this.getUIContext(),
      this.reduceMotion || this.storedReduceMotion,
      (): boolean => this.mounted,
      (opacity: number): void => { this.secondaryTitleAppearanceOpacity = opacity; },
    );
  }

  private hideSecondaryTitle(chrome: ReaderSecondaryChrome): boolean {
    this.windowMetricsRevision;
    return !chrome.nativeTitle(this.navigationPreferences);
  }

  private destinationSafeTop(): number {
    return this.secondaryChromeSafeTop >= 0 ? this.secondaryChromeSafeTop : this.rootTitleBarSafeTop;
  }

  @Builder
  private secondaryTitleBar(route: ReaderRouteSurfaceKey, chrome: ReaderSecondaryChrome) {
    Stack({ alignContent: Alignment.Top }) {
      ReaderSecondaryTitleBar({ chrome, actionEnabled: this.laneAcceptsInput(route), viewportWidth: this.viewportWidth });
    }
    .id(route === 'detail' && !this.hideSecondaryTitle(chrome) && readerTransitionsEnabled() ? READER_DETAIL_TRANSITION_HEADER : undefined)
    .width('100%').height(READER_TOP_BAR_HEIGHT_VP).clip(false)
    .customProperty(READER_LAYOUT_INVARIANT_PROPERTY,
      READER_LAYOUT_DEBUG_BUILD && this.secondaryHeaderAuditActive && route === this.route && !this.hideSecondaryTitle(chrome) ?
        { role: 'fixed-header', id: 'reader-secondary-title-bar',
          expectedHeightVp: READER_TOP_BAR_HEIGHT_VP, expectedTopGapVp: 0 } as LayoutInvariantTag : undefined)
    .translate({ x: this.laneX(route, route) })
    .opacity(this.laneOpacity(route, route) * this.secondaryTitleAppearanceOpacity)
    .visibility(this.isOverlayRoute(route) && this.readerDetailScene?.phase === 'retired' ? Visibility.Hidden : Visibility.Visible)
    .hitTestBehavior(this.laneAcceptsInput(route) ? HitTestMode.Transparent : HitTestMode.None)
    .accessibilityLevel(this.laneAcceptsInput(route) ? 'auto' : 'no-hide-descendants');
  }

  @Builder
  private hdsDestination(route: ReaderRouteSurfaceKey, chrome: ReaderSecondaryChrome) {
    HdsNavDestination() {
      this.lane(route, route, chrome);
    }
    .backgroundColor(Color.Transparent)
    .hideTitleBar(this.hideSecondaryTitle(chrome))
    .hideBackButton(true)
    .hideToolBar(true)
    .titleMode(HdsNavDestinationTitleMode.MINI)
    .titleBar({
      avoidLayoutSafeArea: this.destinationSafeTop() > 0,
      enableComponentSafeArea: false,
      padding: { start: LengthMetrics.vp(0), end: LengthMetrics.vp(0) },
      style: {
        blurStrategy: BlurStrategy.DISABLE,
        scrollEffectOpts: { enableScrollEffect: false },
        originalStyle: { backgroundStyle: { backgroundColor: Color.Transparent } },
        systemMaterialEffect: {
          materialType: isReaderRealtimeBlurEnabled(this.navigationPreferences)
            ? hdsMaterial.MaterialType.IMMERSIVE : hdsMaterial.MaterialType.NONE,
          materialLevel: hdsMaterial.MaterialLevel.ADAPTIVE,
        },
      },
      content: {
        title: { mainTitle: '' },
        stackBuilder: (): void => this.secondaryTitleBar(route, chrome),
        divider: { showType: DividerShowType.OFF },
      },
    })
    .expandSafeArea([SafeAreaType.SYSTEM, SafeAreaType.CUTOUT], [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM])
    .ignoreLayoutSafeArea([LayoutSafeAreaType.SYSTEM], [LayoutSafeAreaEdge.TOP, LayoutSafeAreaEdge.BOTTOM])
    .onBackPressed((): boolean => this.destinationBack(route));
  }

  private paddedTitleBar(): boolean {
    return !this.useHdsNavigation && this.rootTitleBarActive();
  }

  @Builder
  private rootContent() {
    Stack() {
      ForEach(this.rootTabs(), (route: ReaderRouteSurfaceKey): void => {
        Stack() {
          this.lane(route, ROOT_LANE);
        }.width('100%').height('100%')
          .zIndex(route === this.rootRoute ? 1 : 0)
          .translate({ x: this.rootTabTranslateX(route) })
          .opacity(this.rootTabOpacity(route))
          .hitTestBehavior(route === this.rootRoute ? HitTestMode.Transparent : HitTestMode.None);
      }, (route: ReaderRouteSurfaceKey): string => route);
      if (this.rootFooter !== undefined) {
        Stack() {
          this.rootFooter();
        }.width('100%').height('100%').zIndex(2)
          .translate({ x: this.laneX(this.rootRoute, ROOT_LANE) })
          .opacity(this.laneOpacity(this.rootRoute, ROOT_LANE))
          .hitTestBehavior(!this.hasDestination && this.laneAcceptsInput(this.rootRoute) ? HitTestMode.Default : HitTestMode.None)
          .responseRegion(readerLayoutCarrierResponseRegion());
      }
    }
    .width('100%').height(this.paddedTitleBar() ? LayoutPolicy.matchParent : '100%')
    // The scroll layer owns the top bleed while the native title bar stays in the safe frame.
    .ignoreLayoutSafeArea([LayoutSafeAreaType.SYSTEM], this.paddedTitleBar() && this.extendsToWindowEdges ?
      [LayoutSafeAreaEdge.TOP] : [])
    .expandSafeArea(this.paddedTitleBar() && this.extendsToWindowEdges ? [SafeAreaType.SYSTEM, SafeAreaType.CUTOUT] : [],
      this.paddedTitleBar() && this.extendsToWindowEdges ? [SafeAreaEdge.TOP] : []);
  }

  @Builder
  private standardNavigation() {
    Navigation(this.pathStack) {
      this.rootContent();
    }
    .mode(NavigationMode.Stack)
    .hideTitleBar(!this.rootTitleBarActive())
    .hideBackButton(true)
    .titleMode(NavigationTitleMode.Mini)
    .title('', { barStyle: this.rootTitleBarActive() ? BarStyle.SAFE_AREA_PADDING : BarStyle.STACK,
      backgroundColor: Color.Transparent })
    .menus(this.titleBarMenus)
    .hideToolBar(true)
    // The page is already laid out edge to edge. Give only the system chrome a safe top.
    .safeAreaPadding({ top: this.rootTitleBarActive() ? this.rootTitleBarSafeTop : 0 })
    .expandSafeArea(this.extendsToWindowEdges ? [SafeAreaType.SYSTEM, SafeAreaType.CUTOUT] : [],
      this.extendsToWindowEdges ? [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM] : [])
    .ignoreLayoutSafeArea([LayoutSafeAreaType.SYSTEM], this.extendsToWindowEdges ?
      (this.rootTitleBarActive() ? [LayoutSafeAreaEdge.BOTTOM] : [LayoutSafeAreaEdge.TOP, LayoutSafeAreaEdge.BOTTOM]) : [])
    .navDestination(this.destination)
    .customNavContentTransition((from: NavContentInfo, to: NavContentInfo, operation: NavigationOperation): NavigationAnimatedTransition =>
      this.nativeTransition(from, to, operation))
    .backgroundColor(Color.Transparent)
    .width('100%').height('100%');
  }

  @Builder
  private hdsTitleBarStack() {
    Stack({ alignContent: Alignment.TopEnd }) {
      this.titleBarMenus();
    }
    // HDS centers custom content inside the mini bar below the status inset.
    .width('100%').height(READER_TOP_BAR_HEIGHT_VP)
    .hitTestBehavior(HitTestMode.Transparent);
  }

  @Builder
  private hdsNavigation() {
    HdsNavigation(this.pathStack) {
      this.rootContent();
    }
    .mode(NavigationMode.Stack)
    .hideTitleBar(!this.rootTitleBarActive())
    .hideBackButton(true)
    .hideToolBar(true)
    .titleMode(HdsNavigationTitleMode.MINI)
    .titleBar({
      avoidLayoutSafeArea: this.rootTitleBarSafeTop > 0,
      enableComponentSafeArea: false,
      padding: { start: LengthMetrics.vp(16), end: LengthMetrics.vp(16) },
      style: {
        blurStrategy: BlurStrategy.DISABLE,
        scrollEffectOpts: { enableScrollEffect: false },
        originalStyle: { backgroundStyle: { backgroundColor: Color.Transparent } },
        systemMaterialEffect: {
          materialType: hdsMaterial.MaterialType.IMMERSIVE,
          materialLevel: hdsMaterial.MaterialLevel.ADAPTIVE,
        },
      },
      content: {
        title: { mainTitle: '' },
        stackBuilder: (): void => this.hdsTitleBarStack(),
        divider: { showType: DividerShowType.OFF },
      },
    })
    .expandSafeArea([SafeAreaType.SYSTEM, SafeAreaType.CUTOUT], [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM])
    .ignoreLayoutSafeArea([LayoutSafeAreaType.SYSTEM], [LayoutSafeAreaEdge.TOP, LayoutSafeAreaEdge.BOTTOM])
    .navDestination(this.destination)
    .customNavContentTransition((from: NavContentInfo, to: NavContentInfo, operation: NavigationOperation): NavigationAnimatedTransition =>
      this.nativeTransition(from, to, operation))
    .backgroundColor(Color.Transparent)
    .width('100%').height('100%');
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      if (this.useHdsNavigation) {
        this.hdsNavigation();
      } else {
        this.standardNavigation();
      }
      if ((this.effectiveBackGestureEnabled() || this.effectiveBackGestureCommitOnly()) && !this.reduceMotion && this.hasDestination) {
        Row()
          .width(EDGE_WIDTH_VP).height('100%')
          .hitTestBehavior(HitTestMode.Transparent)
          .accessibilityLevel('no-hide-descendants')
          .gesture(PanGesture({ fingers: 1, direction: PanDirection.Right })
            .onActionStart((event: GestureEvent): void => this.beginPreview(event.offsetX))
            .onActionUpdate((event: GestureEvent): void => this.updatePreview(event.offsetX))
            .onActionEnd((event: GestureEvent): void => this.endPreview(event.offsetX))
            .onActionCancel((): void => this.resolvePreview('cancel')));
      }
    }
    .id(this.surfaceId)
    .width('100%').height('100%').clip(true)
    .expandSafeArea(this.extendsToWindowEdges ? [SafeAreaType.SYSTEM, SafeAreaType.CUTOUT] : [],
      this.extendsToWindowEdges ? [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM] : []);
  }
}
