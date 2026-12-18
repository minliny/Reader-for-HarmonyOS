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
import type { ReaderRoute, ReaderRouteMotionKind } from './ReaderNavigation';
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

const ROOT_LANE = 'reader-route-root';
const EDGE_WIDTH_VP = 18;
const NATIVE_START_TIMEOUT_MS = 300;
const NATIVE_END_GRACE_MS = 100;
const PREVIEW_END_TIMEOUT_MS = 1000;

type ReaderRouteSurfaceMotion = ReaderRouteMotionKind | 'none';
export type ReaderRouteSurfaceKey = ReaderRoute |
  'settings-home' | 'settings-general' | 'settings-backup' | 'settings-webdav-config' |
  'settings-about' | 'settings-licenses' | 'settings-license';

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
  width: number;
  progress: number;
  requested: boolean;
  originX?: number;
  result?: 'commit' | 'cancel';
  animation?: ReaderRouteAnimation;
}

interface ReaderRouteAnimation {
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
  @Prop @Watch('onEdgeAvailabilityChanged') reduceMotion: boolean = false;
  @Prop @Watch('onEdgeAvailabilityChanged') viewportWidth: number = 0;
  @Prop @Watch('onEdgeAvailabilityChanged') backGestureEnabled: boolean = false;
  @Prop rootTitleBarActions: boolean = false;
  @Prop rootTitleBarSafeTop: number = 0;
  @Prop secondaryChromeSafeTop: number = -1;
  @Prop secondaryHeaderAuditActive: boolean = true;
  @Prop useHdsNavigation: boolean = false;
  @BuilderParam titleBarMenus: () => void = this.emptyTitleBarMenus;
  // The detail cover is a single live destination above an external retained reader.
  @Prop @Watch('onRouteChanged') readerDetailActive: boolean = false;
  @Prop @Watch('syncRootFooterState') readerDetailScene: ReaderDetailSceneSnapshot | undefined = undefined;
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
  private routeUpdate: number = 0;
  private animationGeneration: number = 0;
  private tabGeneration: number = 0;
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
    if (this.rootRoute !== this.route) {
      this.pathStack.pushPath(this.routePath(this.route), false);
    }
    this.publishDestinationPresence(this.pathStack.size() > 0);
    this.syncRootFooterState();
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.titleAppearanceFade.cancel();
    this.secondaryTitleAppearanceOpacity = 1;
    this.setPendingPushLane(undefined);
    this.routeUpdate += 1;
    this.resolvePreview('cancel');
    const preview = this.preview;
    if (preview?.animation !== undefined) this.settleAnimation(preview.animation, preview.result === 'commit');
    this.clearRouteDeadline();
    this.stopRouteAnimator();
    this.animationGeneration += 1;
    this.activeRouteAnimation = undefined;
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

  private onEdgeAvailabilityChanged(): void {
    if (this.preview?.requested === true && this.route === this.preview.to) {
      this.resolvePreview('commit');
      return;
    }
    if (this.preview !== undefined && (!this.backGestureEnabled || this.reduceMotion ||
      this.viewportWidth !== this.preview.width)) this.resolvePreview('cancel');
  }

  private onRouteChanged(): void {
    if (!this.mounted) return;
    this.syncRootFooterState();
    const update = ++this.routeUpdate;
    // Let the other props from the same Index publication reach the host first.
    void Promise.resolve().then((): void => {
      if (this.mounted && update === this.routeUpdate) this.reconcile();
    });
  }

  private reconcile(): void {
    const settingsRoot = this.settingsPresentationRoot;
    const rebaseSettings = readerRebaseSettingsViewport(this.appliedWideSettingsLayout, this.wideSettingsLayout,
      settingsRoot !== undefined);
    if (this.pendingPushLane !== undefined && (this.routeMotion === 'none' || this.route !== this.pendingPushLane)) {
      this.setPendingPushLane(undefined);
    }
    const preview = this.preview;
    if (preview !== undefined) {
      if (rebaseSettings) this.resolvePreview('cancel');
      else if (preview.requested && this.route === preview.to) this.resolvePreview('commit');
      else if (this.route !== preview.from) this.resolvePreview('cancel');
      return;
    }
    const names = this.pathStack.getAllPathName();
    const top = names.length > 0 ? names[names.length - 1] : this.rootRoute;
    const showsReaderDetail = this.readerDetailActive && this.route === 'detail';
    // Reconcile the latest destination after the native end acknowledgement.
    if (this.activeRouteAnimation !== undefined) {
      if (!showsReaderDetail && names.length > 0 && top !== this.route &&
        (this.route === this.rootRoute || names.includes(this.route) || this.routeMotion === 'pop' || this.routeMotion === 'tab')) {
        this.activeRouteAnimation.retiredDestination = top;
      }
      return;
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
      this.pathStack.clear(false);
      if (this.route !== settingsRoot) this.pathStack.pushPath(this.routePath(this.route), false);
      this.publishDestinationPresence(this.pathStack.size() > 0);
      return;
    }
    if (this.pendingRootClear !== undefined) {
      // ArkUI has not yet observed the clear. A newer tab can replace the
      // incoming root under the same outgoing destination.
      if (this.routeMotion === 'tab' && !rebaseSettings) this.rootRoute = this.route;
      return;
    }
    if (top === this.route) return;
    if (this.routeMotion !== 'tab') this.finishTabTransition();
    const animate = this.routeMotion !== 'none';
    if (showsReaderDetail) {
      // Treat detail as the foreground even when a detail ancestor exists below a directory.
      // Index samples this lane's actual coverage, so there is no concurrent native push.
      this.pathStack.pushPath(this.routePath(this.route), false);
    } else if (this.routeMotion === 'tab') {
      if (names.length === 0) {
        this.switchRootTab(this.route);
      } else {
        // Reveal the new root under the actual outgoing destination. Clearing
        // without a native transition would show the previous tab's root first.
        this.finishTabTransition();
        this.rootRoute = this.route;
        this.clearRootDestinations(top, true, true);
        return;
      }
    } else if (this.route === this.rootRoute) {
      this.clearRootDestinations(top, animate);
      return;
    } else if (this.routeMotion === 'pop') {
      if (names.includes(this.route)) this.pathStack.popToName(this.route, animate);
      else if (names.length > 0) this.pathStack.replacePath(this.routePath(this.route), animate);
      else this.rootRoute = this.route;
    } else if (names.includes(this.route)) {
      this.pathStack.popToName(this.route, animate);
    } else {
      if (animate) this.setPendingPushLane(this.route, names.length === 0 && !this.hasDestination);
      this.pathStack.pushPath(this.routePath(this.route), animate);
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
    }
    this.activeRouteAnimation = undefined;
    this.paint = undefined;
    this.progress = 1;
    if (preview !== undefined && this.preview === preview) this.preview = undefined;
    this.publishDestinationPresence(this.pathStack.size() > 0);
    this.onRouteChanged();
  }

  private nativeTransition(from: NavContentInfo, to: NavContentInfo, operation: NavigationOperation): NavigationAnimatedTransition {
    const nativePop = operation === NavigationOperation.POP;
    const clearing = this.pendingRootClear;
    if (clearing !== undefined && (!nativePop || from.name !== clearing.from || to.name !== undefined)) {
      // A late callback from the previous mutation must leave the root clear's deadline armed.
      return { timeout: NATIVE_START_TIMEOUT_MS, transition: (proxy: NavigationTransitionProxy): void => {
        this.settleAnimation({ proxy, settled: false }, true);
      } };
    }
    const ticket = ++this.animationGeneration;
    const preview = nativePop && from.name === this.preview?.from ? this.preview : undefined;
    const tabReset = clearing?.switchesTab === true;
    if (clearing !== undefined) {
      this.pendingRootClear = undefined;
      this.clearRouteDeadline();
    }
    const motion: ReaderRouteSurfaceMotion = tabReset ? 'tab' : nativePop || this.routeMotion === 'pop' ?
      'pop' : this.routeMotion === 'tab' ? 'tab' : 'push';
    const id = motion === 'pop' ? 'app.navigation.pop' : motion === 'tab' ? 'app.navigation.tab' : 'app.navigation.push';
    const fade = this.reduceMotion || motion === 'tab';
    const duration = this.reduceMotion ? motionSpecGet('app.motion.reduced.fade')?.durationMs : motionSpecGet(id)?.durationMs;
    const timeout = preview !== undefined ? undefined : duration === undefined ? 1000 : duration + 300;
    const animation: ReaderRouteAnimation = {
      settled: false, deadline: timeout === undefined ? undefined : readerMotionNowMs() + timeout,
    };
    if (this.mounted) {
      this.activeRouteAnimation = animation;
      if (preview !== undefined) preview.animation = animation;
      if (timeout !== undefined) {
        this.armRouteDeadline(timeout + NATIVE_END_GRACE_MS, (): void => this.completeRouteAnimation(animation));
      }
    }
    return {
      isInteractive: preview !== undefined,
      timeout,
      transition: (proxy: NavigationTransitionProxy): void => {
        if (animation.settled || animation.proxy !== undefined) return;
        animation.proxy = proxy;
        if (!this.mounted || ticket !== this.animationGeneration || this.activeRouteAnimation !== animation) {
          if (preview !== undefined) this.settleAnimation(animation, preview.result === 'commit');
          return;
        }
        this.stopRouteAnimator();
        this.paint = { from: from.name ?? ROOT_LANE, to: to.name ?? ROOT_LANE, motion, fade,
          fadeOutgoing: nativePop || motion === 'pop' };
        if (motion === 'push' || motion === 'pop') {
          if (preview?.result === undefined) this.observeRouteMotion(preview === undefined ? motion : 'preview',
            motion === 'pop' ? from.name ?? ROOT_LANE : to.name ?? ROOT_LANE, preview?.originX);
        }
        this.setPendingPushLane(undefined);
        this.progress = 0;
        const finish = (): void => {
          if (preview === undefined && this.activeRouteAnimation === animation) this.settleAnimation(animation, true);
        };
        const parameters = this.reduceMotion ? readerMotionReducedFadeParam(finish) : motionAnimateParam(id, finish);
        if (duration !== undefined) parameters.duration = duration;
        // Native interactive progress must map directly to pointer distance.
        if (preview !== undefined) parameters.curve = Curve.Linear;
        const context = this.getUIContext();
        const start = (): void => {
          if (!this.mounted || this.activeRouteAnimation !== animation || animation.settled) return;
          try {
            if (readerTransitionFrameSamplingEnabled() && preview === undefined && !fade && duration !== undefined && duration > 0) {
              this.stopRouteAnimator();
              const animator = context.createAnimator({
                duration, easing: 'linear', delay: 0, fill: 'forwards',
                direction: 'normal', iterations: 1, begin: 0, end: 1,
              });
              this.routeAnimator = animator;
              animator.onFrame = (fraction: number): void => {
                if (this.routeAnimator === animator && this.mounted && this.activeRouteAnimation === animation && !animation.settled) {
                  this.progress = readerMotionStandardCurve().interpolate(fraction);
                }
              };
              animator.onFinish = (): void => {
                if (this.routeAnimator === animator) {
                  this.routeAnimator = undefined;
                  if (this.mounted && this.activeRouteAnimation === animation && !animation.settled) {
                    this.progress = 1;
                    finish();
                  }
                }
              };
              animator.play();
            } else {
              context.animateTo(parameters, (): void => {
                if (this.activeRouteAnimation === animation) this.progress = 1;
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
        animation.settled = true;
        this.completeRouteAnimation(animation, preview);
      },
    };
  }

  private laneX(route: ReaderRouteSurfaceKey, lane: string): number {
    const width = Math.max(0, this.viewportWidth);
    const detail = this.readerDetailScene;
    if (detail !== undefined && route === 'detail') {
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
      return route !== 'detail' ? 0 : readerDetailSceneOpacity(detail.coverage, this.reduceMotion);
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
    return detail === undefined || (detail.phase === 'retired' ? route !== 'detail' : detail.phase === 'covered');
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
      if (this.preview !== undefined) this.requestPreviewBack(this.preview);
      else this.onBack();
    }
    return true;
  }

  private beginPreview(offset: number): void {
    if (this.readerDetailActive || !this.backGestureEnabled || this.reduceMotion || !this.hasDestination || this.viewportWidth <= 0 ||
      this.preview !== undefined || this.activeRouteAnimation !== undefined) return;
    const names = this.pathStack.getAllPathName();
    if (names[names.length - 1] !== this.route) return;
    this.setPendingPushLane(undefined);
    const target = names.length < 2 ? this.rootRoute : names[names.length - 2] as ReaderRouteSurfaceKey;
    const originX = readerTransitionsEnabled() ? readerTransitionActorX(this.getUIContext(),
      readerRouteTransitionLaneId(this.surfaceId, this.route)) : undefined;
    this.preview = { from: this.route, fromChrome: this.destinationChromeAt(names.length - 1),
      to: target, width: this.viewportWidth, progress: 0, requested: false, originX };
    this.updatePreview(offset);
    this.pathStack.pop(true);
  }

  private updatePreview(offset: number): void {
    const preview = this.preview;
    if (preview === undefined || preview.requested || preview.result !== undefined) return;
    preview.progress = Math.min(1, Math.max(0, offset / preview.width));
    const animation = preview.animation;
    if (animation?.interactiveReady === true && !animation.settled) animation.proxy?.updateTransition?.(preview.progress);
  }

  private endPreview(offset: number): void {
    const preview = this.preview;
    if (preview === undefined) return;
    this.updatePreview(offset);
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
        this.resolvePreview(this.route === preview.to ? 'commit' : 'cancel');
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
    .visibility(route === 'detail' && this.readerDetailScene?.phase === 'retired' ? Visibility.Hidden : Visibility.Visible)
    .enabled(!(route === 'detail' && this.readerDetailScene?.phase === 'retired'))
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
    .visibility(route === 'detail' && this.readerDetailScene?.phase === 'retired' ? Visibility.Hidden : Visibility.Visible)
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
      if (this.backGestureEnabled && !this.reduceMotion && this.hasDestination) {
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
