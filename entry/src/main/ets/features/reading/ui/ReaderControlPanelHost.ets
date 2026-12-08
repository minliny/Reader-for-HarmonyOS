import type { UIContext } from '@ohos.arkui.UIContext';
import curves from '@ohos.curves';
import type { ReaderCustomSurfacePaint, ReaderNavigationPreferences, ReaderSurfaceMaterialRole } from '../../../common/HarmonyCapabilityPolicy';
import { type ReaderHoldingHand } from '../../../common/ReaderHoldingHand';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import {
  ReaderControlPlacement,
  readerControlAlignment,
  type ReaderControlAlignment,
} from '../../../common/reading/ReaderControlPlacement';
import {
  READER_CONTROL_DISMISS_MS,
  READER_CONTROL_EXPAND_MS,
  READER_CONTROL_OPEN_MS,
} from '../../../ui/foundation/ProductMotionTiming';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { readerControlKeyboardVisible } from '../../../ui/foundation/ReaderKeyboardBack';
import { READER_LAYOUT_DEBUG_BUILD } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import { readerMotionValueDurationMs } from '../../../ui/foundation/ReaderMotionDurationPolicy';
import { readerMotionAnimateParam, readerMotionReducedFadeParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { readerAnimatePress, readerPressPointer } from '../../../ui/foundation/ReaderPressMotion';
import { TOK_RADIUS_XL } from '../../../ui/foundation/ReaderTokens';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { ReaderRectVp } from '../../../ui/foundation/ReaderWindowMetrics';
import type { LayoutInvariantTag } from '../../../ui/layout/LayoutInvariantEvaluator';
import { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import { ReaderActionMenuSurface } from '../../../ui/surfaces/ReaderActionMenuSurface';
import { ReaderBottomSheet } from '../../../ui/surfaces/ReaderBottomSheet';
import { ReaderBoundedSurface } from '../../../ui/surfaces/ReaderBoundedSurface';
import { ReaderBoundedSurfaceHeader } from '../../../ui/surfaces/ReaderBoundedSurfaceHeader';
import { ReaderPanelFrame } from '../../../ui/surfaces/ReaderPanelFrame';
import { defaultNavigationPreferences, ReaderModalScrimModifier, readerCustomSurfacePaint } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { readerFloatingHudShadow, readerFrostedPanelMaterial, resolveSheetSpec } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { subscribeReaderHoldingHand } from '../application/ReadingPlatformBridge';
import { ReaderControlChapterProgressCard } from './ReaderControlChapterProgressCard';
import { ReaderControlHeaderAction, ReaderControlHeaderChrome, ReaderControlHeaderScene } from './ReaderControlHeaderChrome';
import {
  READER_CONTROL_HOME_SECTION_GAP,
  READER_CONTROL_MR1_DOCK_TRANSLATE_Y,
  READER_CONTROL_MR1_TOP_BAR_TRANSLATE_Y,
  READER_CONTROL_REGULAR_DOCK_HEIGHT,
  ReaderControlGeometry,
  ReaderControlMotionFrameCache,
  ReaderControlPanelLayoutGeometry,
  readerControlHasFullContentSurface,
  readerControlHasQuickContentSurface,
  readerControlMotionBounds,
  sampleReaderControlMotionComposition,
  type ReaderControlBackdropRect,
  type ReaderControlHeaderPaintProfile,
  type ReaderControlMotionBounds,
  type ReaderControlMotionFrame,
  type ReaderControlPanelLayoutEnvironment,
} from './ReaderControlLayout';
import { ReaderControlModuleNavigation, type ReaderControlNavigationModule } from './ReaderControlModuleNavigation';
import { ReaderControlPanelModuleContent, ReaderControlPanelModuleScene } from './ReaderControlPanelModuleContent';
import {
  ReaderControlBrightnessRail,
  ReaderControlQuickHomeActions,
  ReaderControlQuickHomeOwner,
  ReaderControlQuickHomePaint,
} from './ReaderControlQuickHome';
import {
  ReaderControlFactDelivery,
  copyReaderControlSessionState,
  createReaderControlFactDelivery,
  createReaderControlSessionState,
  defaultReaderControlIntent,
  expandReaderControlSession,
  openReaderControlMoreSheet,
  readerControlContentLocation,
  readerControlHostPage,
  readerControlIsDirectSheet,
  readerControlNativeMotionMode,
  readerControlSessionStateEquals,
  readerControlTargetLocation,
  readerMoreDismissTarget,
  sampleReaderControlSession,
  setReaderControlDirectoryTab,
  setReaderControlHostPage,
  type ReaderControlDocumentSnapshot,
  type ReaderControlFactWatch,
  type ReaderControlGeometrySnapshot,
  type ReaderControlHostTiming,
  type ReaderControlIntent,
  type ReaderControlIntentHandler,
  type ReaderControlIntentResult,
  type ReaderControlLaunchSnapshot,
  type ReaderControlLaunchSource,
  type ReaderControlLocation,
  type ReaderControlModule,
  type ReaderControlMoreSheetMode,
  type ReaderControlNativeFactDelivery,
  type ReaderControlNativeMotionMode,
  type ReaderControlPage,
  type ReaderControlPanelFacts,
  type ReaderControlPlaybackSnapshot,
  type ReaderControlPreferencesSnapshot,
  type ReaderControlSessionState,
  type ReaderControlSpeechSnapshot,
  type ReaderControlTemporaryInputKind,
} from './ReaderControlState';
import {
  ReaderControlTopBar,
  ReaderControlTopBarActions,
  ReaderControlTopBarBack,
  ReaderControlTopBarOwner,
  ReaderControlTopBarPaint,
  ReaderControlShortWindowActions,
  type ReaderControlTopBarView,
} from './ReaderControlTopBar';
import { readerControlExtentFits, type ReaderControlLayoutSnapshot } from './ReaderLayoutGeometry';
import { readerSessionMorphActorId, ReaderSessionMorphSourceMeasurement, type ReaderSessionMorphSourceKind } from './ReaderSessionMorphState';

export {
  ReaderControlFactDelivery,
  createReaderControlFactDelivery,
  defaultReaderControlIntent,
  type ReaderControlDocumentSnapshot,
  type ReaderControlFactWatch,
  type ReaderControlGeometrySnapshot,
  type ReaderControlIntent,
  type ReaderControlIntentHandler,
  type ReaderControlIntentResult,
  type ReaderControlLaunchSnapshot,
  type ReaderControlLaunchSource,
  type ReaderControlMoreSheetMode,
  type ReaderControlNativeFactDelivery,
  type ReaderControlPage,
  type ReaderControlPanelFacts,
  type ReaderControlPlaybackSnapshot,
  type ReaderControlPreferencesSnapshot,
  type ReaderControlSpeechSnapshot,
};

@Observed
export class ReaderControlPanelFrame implements ReaderControlPanelFacts {
  @Track readonly geometry: ReaderControlGeometrySnapshot;
  @Track readonly launch: ReaderControlLaunchSnapshot;
  @Track readonly document: ReaderControlDocumentSnapshot;
  @Track readonly preferences: ReaderControlPreferencesSnapshot;
  @Track readonly playback: ReaderControlPlaybackSnapshot;

  constructor(facts: ReaderControlPanelFacts) {
    this.geometry = facts.geometry;
    this.launch = facts.launch;
    this.document = facts.document;
    this.preferences = facts.preferences;
    this.playback = facts.playback;
  }
}

interface ReaderPanelFrameProps { frame: ReaderControlMotionFrame; }
interface ReaderPanelSurfaceProps extends ReaderPanelFrameProps { direct: boolean; }
interface ReaderContentFillProps extends ReaderPanelFrameProps { full: boolean; }

export interface ReaderControlPanelRuntimeEnvironment {
  readonly facts: () => ReaderControlPanelFacts;
  readonly paint: () => ReaderControlPanelMotionPaint;
  readonly context: () => UIContext;
  readonly linkedSession: () => ReaderControlSessionState;
  readonly publishSession: (session: ReaderControlSessionState) => void;
  readonly intent: (intent: ReaderControlIntent) => ReaderControlIntentResult;
  readonly hasIntent: () => boolean;
  readonly editingOffset: () => number;
  readonly setEditingOffset: (offset: number) => void;
  readonly alignmentPreference: () => string;
  readonly foreground: () => boolean;
  readonly holdsPlacement: () => boolean;
  readonly syncProgress: () => void;
  readonly invalidateProgress: () => void;
  readonly cancelBrightness: () => void;
  readonly retirePress: () => void;
  readonly admitInitialBookmark: () => void;
  readonly canStepChapter: (direction: number) => boolean;
  readonly topBarMenuVisible: () => boolean;
  readonly dismissTopBarMenu: () => void;
  readonly topBarRectangle: () => ReaderControlBackdropRect;
  readonly retireTopBarTrace: () => void;
}

@Observed
export class ReaderControlPanelMotionPaint {
  @Track visualSession: ReaderControlSessionState = createReaderControlSessionState();
  @Track dockAlignment: ReaderControlAlignment = 'center';
  @Track visualExpansionProgress: number = 0;
  @Track visualVisibilityProgress: number = 0;
  @Track controlActorsRetained: boolean = false;
  @Track visualHeldPointerId: number = -1;
  @Track visualTransitionKind: string = '';
  @Track motionOffsetY: number = 0;
  @Track contentMotionProgress: number = 0;
  @Track contentMotionWidth: number = 286;
  @Track contentMotionHeight: number = 190;
  @Track moduleMotionX: number = 0;
  @Track moduleMotionY: number = 0;
  @Track moduleMotionOpacity: number = 1;
  @Track visualDirectSheet: boolean = false;
  @Track directSheetClosing: boolean = false;
  @Track controlPresented: boolean = false;
  @Track visibilityAnimating: boolean = false;
  @Track topBarTranslateY: number = READER_CONTROL_MR1_TOP_BAR_TRANSLATE_Y;
  @Track topBarOpacity: number = 0;
  @Track dockTranslateY: number = READER_CONTROL_MR1_DOCK_TRANSLATE_Y;
  @Track dockOpacity: number = 0;
  @Track directSheetTranslateX: number = 0;
  @Track directSheetTranslateY: number = 0;
  @Track directSheetScrimOpacity: number = 0;
  @Track directSheetOpacity: number = 0;
  @Track lastVisibleContentLocation: ReaderControlLocation = {
    level: 'home', module: 'directory', directoryTab: 'directory', form: 'quick',
  };
  @Track lastBaseContentLocation: ReaderControlLocation = {
    level: 'home', module: 'directory', directoryTab: 'directory', form: 'quick',
  };
}

export class ReaderControlPanelRuntimeHost {
  readonly host: ReaderControlPanelRuntimeEnvironment;
  private readonly placement: ReaderControlPlacement = new ReaderControlPlacement();
  private readonly placementPointers: Set<number> = new Set();
  private gripRequested: boolean = false;
  private holdingHand: ReaderHoldingHand = undefined;
  private unbindHoldingHand: (() => void) | undefined = undefined;
  private placementTimer: number = -1;
  private readonly editingHost: ReaderEditingVisibility = new ReaderEditingVisibility();
  private temporaryInputScope: string = '';
  private temporaryInputKind: ReaderControlTemporaryInputKind = '';
  private endInlineEditing: (() => void | Promise<void>) | undefined = undefined;
  private runtimeMounted: boolean = false;
  private runtimeLifecycle: number = 0;
  private rootScreenX: number = 0;
  private rootScreenY: number = 0;
  private modulePaintKey: string = '';
  private appearanceFontReorderActive: boolean = false;
  private geo: ReaderControlGeometry = new ReaderControlGeometry(false);
  private dockRect: ReaderControlBackdropRect = { x: 0, y: 0, width: 0, height: 0, borderRadius: 24 };
  private dockMeasured: boolean = false;
  private readonly backdropRegions: ReaderControlBackdropRect[] = [
    this.dockRect,
    { x: 0, y: 0, width: 0, height: 0, borderRadius: 24 },
  ];
  private readonly controlMotionCurve = curves.cubicBezierCurve(0.2, 0, 0, 1);
  private nativeMotionGeneration: number = 0;
  private nativeMotionMode: ReaderControlNativeMotionMode | '' = '';
  private nativeMotionTicket: number = 0;
  private nativeMotionTimer: number = -1;
  private launchFrameCache: ReaderControlMotionFrameCache = new ReaderControlMotionFrameCache();
  private capturedLaunchGeneration: number = 0;
  private launchSourceVisibleGeneration: number = 0;
  private launchSourceVisibleKind: ReaderSessionMorphSourceKind | undefined = undefined;
  private launchSourceReadyGeneration: number = 0;
  private sessionMorphMeasurementRevision: number = 0;
  private lastBackdropSentAtMs: number = 0;
  private lastBackdropVisible: boolean = false;

  readonly layoutGeometry: ReaderControlPanelLayoutGeometry;

  constructor(host: ReaderControlPanelRuntimeEnvironment) {
    this.host = host;
    const layoutEnv: ReaderControlPanelLayoutEnvironment = {
      layout: (): ReaderControlLayoutSnapshot => this.host.facts().geometry.layout,
      visualVisibilityProgress: (): number => this.host.paint().visualVisibilityProgress,
      visualExpansionProgress: (): number => this.host.paint().visualExpansionProgress,
      visualDirectSheet: (): boolean => this.host.paint().visualDirectSheet,
      controlPresented: (): boolean => this.host.paint().controlPresented,
      directSheetEnabled: (): boolean => this.host.facts().geometry.directSheet,
      reduceMotion: (): boolean => this.host.facts().geometry.reduceMotion,
      dockAlignment: (): ReaderControlAlignment => this.host.paint().dockAlignment,
      motionOffsetY: (): number => this.host.paint().motionOffsetY,
      directSheetTranslateY: (): number => this.host.paint().directSheetTranslateY,
      dockTranslateY: (): number => this.host.paint().dockTranslateY,
      editingOffset: (): number => this.host.editingOffset(),
      contentLocation: (): ReaderControlLocation => this.contentLocation(),
      baseContentLocation: (): ReaderControlLocation => this.baseContentLocation(),
      rootScreenX: (): number => this.rootScreenX,
      rootScreenY: (): number => this.rootScreenY,
      nativeMotionActive: (): boolean => this.nativeMotionMode !== '',
      launchActive: (): boolean => this.launchActive(),
      launchFrame: (): ReaderControlMotionFrame => this.sampleLaunchFrame(),
    };
    this.layoutGeometry = new ReaderControlPanelLayoutGeometry(layoutEnv);
  }

  private launchActive(): boolean {
    const launch = this.host.facts().launch;
    return launch.sample !== undefined && (launch.ownsControls || launch.recovering);
  }

  private sampleLaunchFrame(): ReaderControlMotionFrame {
    const layout = this.host.facts().geometry.layout;
    const bounds: ReaderControlMotionBounds = readerControlMotionBounds(
      layout.fullPanelWidth,
      this.layoutGeometry.controlPanelHeight(),
      layout.dockBottomGap,
      this.layoutGeometry.controlQuickHeight(),
      layout.contentBudget,
    );
    const island = this.host.facts().geometry.fixedIsland ? 'module' : 'legacy';
    const frame = this.launchFrameCache.sample(
      1,
      this.host.paint().contentMotionProgress,
      bounds.width,
      bounds.fullHeight,
      bounds.bottomGap,
      bounds.quickHeight,
      0,
      bounds.contentBudget,
      island,
      this.host.facts().geometry.reduceMotion,
    );
    const remainder = this.host.facts().launch.recovering ? 1 - this.host.paint().visualVisibilityProgress : 1;
    frame.topBar.translateY = this.host.facts().geometry.reduceMotion ? 0 : this.host.facts().launch.topBarOffsetY * remainder;
    frame.dock.translateY = this.host.facts().geometry.reduceMotion ? 0 : this.host.facts().launch.dockOffsetY * remainder;
    return frame;
  }

  mounted(): boolean { return this.runtimeMounted; }
  mountGeneration(): number { return this.runtimeLifecycle; }
  inputTicket(): number { return this.host.paint().visualSession.epoch; }
  visualState(): ReaderControlSessionState { return this.host.paint().visualSession; }
  editingVisibility(): ReaderEditingVisibility { return this.editingHost; }
  nativeGeometry(): ReaderControlGeometry { return this.geo; }

  mount(): void {
    this.runtimeMounted = true;
    this.runtimeLifecycle += 1;
    this.geo = new ReaderControlGeometry(this.host.facts().geometry.layout.isExpanded());
    this.host.paint().visualSession = copyReaderControlSessionState(this.host.linkedSession());
    this.host.admitInitialBookmark();
    this.mountEditingHost();
    this.onControlSessionChanged();
    this.refreshDockPlacement();
  }

  unmount(): void {
    this.retireTemporaryInput();
    this.runtimeMounted = false;
    this.cancelNativeMotion();
    this.unbindHoldingGrip();
    this.clearPlacementTimer();
    this.editingHost.unmount();
    this.placementPointers.clear();
    this.temporaryInputKind = '';
    this.temporaryInputScope = '';
    this.endInlineEditing = undefined;
  }

  private hostTiming(): ReaderControlHostTiming {
    const reduce = this.host.facts().geometry.reduceMotion;
    const direct = this.host.facts().geometry.directSheet;
    return {
      showDurationMs: readerMotionValueDurationMs(READER_CONTROL_OPEN_MS, reduce),
      dismissDurationMs: readerMotionValueDurationMs(READER_CONTROL_DISMISS_MS, reduce),
      morphDurationMs: readerMotionValueDurationMs(READER_CONTROL_EXPAND_MS, reduce),
      navigateDurationMs: readerMotionValueDurationMs(READER_CONTROL_EXPAND_MS, reduce),
      directSheetDurationMs: direct ? readerMotionValueDurationMs(READER_CONTROL_OPEN_MS, reduce) : undefined,
      directSheetCloseDurationMs: direct ? readerMotionValueDurationMs(READER_CONTROL_DISMISS_MS, reduce) : undefined,
      fixedIsland: this.host.facts().geometry.fixedIsland,
    };
  }

  onControlSessionChanged(): void {
    if (!this.runtimeMounted) return;
    const linked = this.host.linkedSession();
    if (readerControlSessionStateEquals(this.host.paint().visualSession, linked)) return;
    this.applySessionTransition(copyReaderControlSessionState(linked));
  }

  private applySessionTransition(next: ReaderControlSessionState): void {
    this.rememberVisibleContentLocation(next);
    this.host.paint().visualSession = next;
    const transition = next.transition;
    const visual = sampleReaderControlSession(next);
    const targetVisibility = transition?.to.visibilityProgress ?? visual.visibilityProgress;
    const paint = this.host.paint();
    if (visual.visibilityProgress > 0 || targetVisibility > 0) {
      paint.controlActorsRetained = true;
    }
    if (this.host.topBarMenuVisible() && targetVisibility <= 0) {
      this.host.dismissTopBarMenu();
    }

    if (transition === undefined) {
      this.cancelNativeMotion();
      paint.visualExpansionProgress = visual.expansionProgress;
      paint.visualVisibilityProgress = visual.visibilityProgress;
      paint.visualHeldPointerId = next.heldPointerId;
      paint.visualTransitionKind = '';
      paint.motionOffsetY = 0;
      paint.controlPresented = visual.visibilityProgress > 0 || this.launchActive();
      paint.visibilityAnimating = false;
      this.updateModuleMotion(next);
      this.paintChrome(visual.visibilityProgress > 0, this.host.facts().geometry.reduceMotion);
      this.syncDirectSheetPose();
      this.publishContentFrame(this.frame());
      this.publishDockBounds(paint.dockTranslateY);
      this.reportBackdropRegions(true);
      this.confirmLaunchSourceReady();
      return;
    }

    const mode = readerControlNativeMotionMode(
      transition.kind,
      this.host.facts().geometry.fixedIsland,
      this.host.facts().geometry.directSheet && readerControlTargetLocation(next).level === 'secondary' &&
        readerControlIsDirectSheet(readerControlTargetLocation(next).module),
      this.host.facts().geometry.directSheet && (
        (transition.fromLocation.level === 'secondary' && readerControlIsDirectSheet(transition.fromLocation.module)) ||
        (readerControlTargetLocation(next).level === 'secondary' && readerControlIsDirectSheet(readerControlTargetLocation(next).module))
      ),
      next.heldPointerId,
      false,
    );
    this.runNativeMotion(mode, next);
  }

  private cancelNativeMotion(): void {
    this.nativeMotionGeneration += 1;
    this.nativeMotionMode = '';
    if (this.nativeMotionTimer >= 0) {
      clearTimeout(this.nativeMotionTimer);
      this.nativeMotionTimer = -1;
    }
    if (this.host.paint().visibilityAnimating) this.host.paint().visibilityAnimating = false;
  }

  private runNativeMotion(mode: ReaderControlNativeMotionMode, session: ReaderControlSessionState): void {
    this.cancelNativeMotion();
    this.nativeMotionMode = mode;
    this.nativeMotionTicket += 1;
    const ticket = this.nativeMotionTicket;
    const generation = this.nativeMotionGeneration;
    const paint = this.host.paint();
    const transition = session.transition;
    if (transition === undefined) return;
    const duration = Math.max(0, transition.durationMs);
    const reduce = this.host.facts().geometry.reduceMotion;
    const target = readerControlTargetLocation(session);
    const wasRetained = paint.controlActorsRetained;

    paint.visualHeldPointerId = session.heldPointerId;
    paint.visualTransitionKind = transition.kind;
    paint.motionOffsetY = 0;
    paint.controlPresented = true;
    paint.visibilityAnimating = mode === 'visibility';

    if (mode === 'visibility') {
      const opening = transition.to.visibilityProgress > 0;
      const location = opening ? target : readerControlContentLocation(session);
      const direct = this.host.facts().geometry.directSheet && location.level === 'secondary' &&
        readerControlIsDirectSheet(location.module);
      const enter = !wasRetained && opening;
      paint.visualDirectSheet = direct;
      paint.directSheetClosing = false;
      paint.visualExpansionProgress = transition.to.expansionProgress;
      paint.visualVisibilityProgress = opening ? 1 : 0;
      this.clearModuleMotion();
      paint.directSheetTranslateX = 0;
      paint.directSheetTranslateY = 0;
      if (!direct || enter) {
        paint.directSheetOpacity = 0;
        paint.directSheetScrimOpacity = 0;
      }
      if (enter) this.paintChrome(false, reduce);
      this.startNativeAnimate(generation, ticket, duration, session, (): void => {
        this.paintChrome(opening, reduce);
        if (direct) this.paintSheet(false, 0, opening ? 1 : 0, opening ? 1 : 0);
      });
    } else if (mode === 'directSheet') {
      const from = transition.fromLocation;
      const fromDirect = from.level === 'secondary' && readerControlIsDirectSheet(from.module);
      const toDirect = target.level === 'secondary' && readerControlIsDirectSheet(target.module);
      const opening = toDirect && !fromDirect;
      const closing = !toDirect && fromDirect;
      const expanded = this.host.facts().geometry.layout.isExpanded();
      const offscreen = reduce ? 0 : this.computeDirectSheetOffset();
      paint.visualVisibilityProgress = 1;
      this.paintChrome(true, reduce);
      paint.visualDirectSheet = true;
      paint.directSheetClosing = closing && target.level === 'home';
      paint.visualExpansionProgress = 1;
      this.clearModuleMotion();
      if (opening) this.paintSheet(expanded, offscreen, reduce ? 0 : 1, 0);
      this.startNativeAnimate(generation, ticket, duration, session, (): void => {
        this.paintSheet(expanded, closing ? offscreen : 0, closing && reduce ? 0 : 1, closing ? 0 : 1);
      });
    } else {
      const morph = mode === 'morph';
      const navigate = transition.kind === 'navigate';
      paint.visualVisibilityProgress = 1;
      this.paintChrome(true, reduce);
      if (!morph) paint.visualExpansionProgress = transition.to.expansionProgress;
      if (!morph || navigate) this.updateModuleMotion(session);
      this.startNativeAnimate(generation, ticket, duration, session, (): void => {
        if (morph) paint.visualExpansionProgress = transition.to.expansionProgress;
        this.clearModuleMotion();
        if (morph) this.publishContentFrame(this.layoutFrame());
      });
    }

    this.publishContentFrame(this.layoutFrame());
    this.host.syncProgress();
    this.host.intent({ kind: 'visualSessionChange', state: session });
    this.publishDockBounds(0);
    this.reportBackdropRegions(true);
    this.confirmLaunchSourceReady();
  }

  private startNativeAnimate(
    generation: number,
    ticket: number,
    duration: number,
    session: ReaderControlSessionState,
    apply: () => void,
  ): void {
    const finish = (): void => {
      if (!this.runtimeMounted || this.nativeMotionGeneration !== generation || this.nativeMotionTicket !== ticket) return;
      this.nativeMotionMode = '';
      this.host.paint().visibilityAnimating = false;
      const settled: ReaderControlSessionState = {
        location: session.transition?.toLocation ?? session.location,
        transition: undefined,
        heldPointerId: -1,
        epoch: session.epoch,
        closeRevision: session.closeRevision + (session.transition?.kind === 'dismiss' ? 1 : 0),
      };
      this.host.paint().visualSession = settled;
      this.host.paint().visualTransitionKind = '';
      this.host.paint().directSheetClosing = false;
      this.host.paint().controlPresented = settled.location.level !== 'hidden' || this.launchActive();
      if (!readerControlSessionStateEquals(this.host.linkedSession(), settled)) {
        this.host.publishSession(settled);
      }
      this.host.intent({ kind: 'visualSessionChange', state: settled });
      this.publishDockBounds(this.host.paint().dockTranslateY);
      this.reportBackdropRegions(true);
    };
    const reduce = this.host.facts().geometry.reduceMotion;
    if (duration <= 0 || reduce) {
      apply();
      finish();
      return;
    }
    this.host.context().animateTo(
      {
        duration,
        curve: this.controlMotionCurve,
        onFinish: finish,
      },
      apply,
    );
    this.nativeMotionTimer = setTimeout(finish, duration + 64);
  }

  private paintChrome(open: boolean, reduce: boolean): void {
    const paint = this.host.paint();
    paint.topBarOpacity = open ? 1 : 0;
    paint.dockOpacity = open ? 1 : 0;
    paint.topBarTranslateY = open || reduce ? 0 : READER_CONTROL_MR1_TOP_BAR_TRANSLATE_Y;
    paint.dockTranslateY = open || reduce ? 0 : READER_CONTROL_MR1_DOCK_TRANSLATE_Y;
  }

  private paintSheet(expanded: boolean, offset: number, sheetOpacity: number, scrimOpacity: number): void {
    const paint = this.host.paint();
    paint.directSheetTranslateX = expanded ? offset : 0;
    paint.directSheetTranslateY = expanded ? 0 : offset;
    paint.directSheetOpacity = sheetOpacity;
    paint.directSheetScrimOpacity = scrimOpacity;
  }

  private computeDirectSheetOffset(): number {
    const layout = this.host.facts().geometry.layout;
    return layout.isExpanded()
      ? Math.max(0, layout.viewportWidth - this.directSheetLeft())
      : this.directSheetHeight() + this.layoutGeometry.directSheetBottom();
  }

  private syncDirectSheetPose(): void {
    const reduce = this.host.facts().geometry.reduceMotion;
    const active = this.directSheetVisible();
    const expanded = this.host.facts().geometry.layout.isExpanded();
    const visibility = this.host.paint().visualVisibilityProgress;
    if (!active) {
      this.paintSheet(expanded, 0, 0, 0);
      return;
    }
    const offset = reduce ? 0 : this.computeDirectSheetOffset() * (1 - visibility);
    this.paintSheet(expanded, offset, reduce ? visibility : 1, visibility);
  }

  private clearModuleMotion(): void {
    const paint = this.host.paint();
    paint.moduleMotionX = 0;
    paint.moduleMotionY = 0;
    paint.moduleMotionOpacity = 1;
  }

  private updateModuleMotion(session: ReaderControlSessionState): void {
    const location = readerControlContentLocation(session);
    const active = `${location.level}:${location.module}`;
    const transition = session.transition;
    const target = readerControlTargetLocation(session);
    const fromDirect = transition?.fromLocation.level === 'secondary' && readerControlIsDirectSheet(transition.fromLocation.module);
    const toDirect = target.level === 'secondary' && readerControlIsDirectSheet(target.module);
    const paint = this.host.paint();
    paint.visualDirectSheet = toDirect || fromDirect;
    paint.directSheetClosing = this.host.facts().geometry.directSheet && fromDirect && target.level === 'home';
    const previous = this.modulePaintKey;
    this.modulePaintKey = active;
    if (this.host.facts().geometry.reduceMotion && previous.length > 0 && previous !== active &&
      location.level !== 'hidden' && !previous.startsWith('hidden:') && !fromDirect && !toDirect) {
      paint.moduleMotionX = 0;
      paint.moduleMotionY = 0;
      paint.moduleMotionOpacity = 0;
      this.host.context().animateTo(readerMotionReducedFadeParam(), (): void => { paint.moduleMotionOpacity = 1; });
      return;
    }
    this.clearModuleMotion();
  }

  private publishContentFrame(frame: ReaderControlMotionFrame): void {
    const paint = this.host.paint();
    if (paint.contentMotionProgress !== frame.progress) paint.contentMotionProgress = frame.progress;
    if (paint.contentMotionWidth !== frame.content.width) paint.contentMotionWidth = frame.content.width;
    if (paint.contentMotionHeight !== frame.content.height) paint.contentMotionHeight = frame.content.height;
  }

  private publishDockBounds(translateY: number): void {
    const direct = this.directSheetVisible();
    const shell = direct ? this.directSheetLayoutFrame().shell : this.baseLayoutFrame().shell;
    this.dockRect.x = this.rootScreenX + (direct ? this.directSheetLeft() : this.baseDockLeft());
    this.dockRect.y = this.rootScreenY + (direct ? this.directSheetPresentedTop() : this.basePresentedDockTop()) + shell.y + translateY;
    this.dockRect.width = shell.width;
    this.dockRect.height = shell.height;
  }

  private rememberVisibleContentLocation(state: ReaderControlSessionState): void {
    const location = readerControlContentLocation(state);
    if (location.level === 'hidden') return;
    const paint = this.host.paint();
    paint.lastVisibleContentLocation = location;
    const isDirect = this.host.facts().geometry.directSheet && location.level === 'secondary' &&
      readerControlIsDirectSheet(location.module);
    if (!isDirect) {
      paint.lastBaseContentLocation = location;
    }
  }

  onLayoutChanged(): void {
    this.geo = new ReaderControlGeometry(this.host.facts().geometry.layout.isExpanded());
    this.publishDockBounds(this.host.paint().dockTranslateY);
    this.reportBackdropRegions(true);
    this.refreshDockPlacement();
  }

  onLaunchSampleChanged(): void {
    this.refreshDockPlacement();
    const sample = this.host.facts().launch.sample;
    if (sample === undefined) {
      this.launchSourceVisibleGeneration = 0;
      this.launchSourceVisibleKind = undefined;
      return;
    }
    const generation = this.host.facts().launch.generation;
    if (this.capturedLaunchGeneration === generation) return;
    this.capturedLaunchGeneration = generation;
    const layout = this.host.facts().geometry.layout;
    const endpoint = sampleReaderControlMotionComposition(
      { visibilityProgress: 1, expansionProgress: this.host.paint().contentMotionProgress },
      readerControlMotionBounds(layout.fullPanelWidth, this.layoutGeometry.controlPanelHeight(), layout.dockBottomGap,
        this.layoutGeometry.controlQuickHeight(), layout.contentBudget),
    );
    const launchSource: ReaderControlLaunchSource = {
      generation,
      kind: this.host.facts().launch.sourceKind,
      motionProgress: this.host.paint().contentMotionProgress,
      width: this.host.facts().geometry.fixedIsland ? sample.sourceWidth : endpoint.content.width,
      height: this.host.facts().geometry.fixedIsland ? sample.sourceHeight : endpoint.content.height,
      fullHeight: this.layoutGeometry.frame().content.height,
      canPrevious: this.host.canStepChapter(-1),
      canNext: this.host.canStepChapter(1),
      current: (): boolean => this.runtimeMounted && this.host.facts().launch.generation === generation,
    };
    this.host.intent({ kind: 'launchSource', source: launchSource });
  }

  onLaunchSourceVisible(kind: ReaderSessionMorphSourceKind): void {
    const generation = this.host.facts().launch.generation;
    if (generation <= 0) return;
    this.launchSourceVisibleGeneration = generation;
    this.launchSourceVisibleKind = kind;
    this.confirmLaunchSourceReady();
  }

  reportSessionMorphSource(kind: ReaderSessionMorphSourceKind, left: number, top: number, width: number, height: number): void {
    if (!Number.isFinite(left) || !Number.isFinite(top) || !Number.isFinite(width) ||
      !Number.isFinite(height) || width <= 0 || height <= 0) {
      return;
    }
    if (this.host.facts().launch.ownsControls || this.host.facts().launch.recovering) return;
    const layout = this.host.facts().geometry.layout;
    const frame = this.baseLayoutFrame();
    this.host.intent({
      kind: 'sessionLaunchShellMeasured',
      topExit: layout.topBarTop + layout.topBarHeight,
      dockExit: layout.viewportHeight - this.basePresentedDockTop() - frame.shell.y,
    });
    const localLeft = left - this.rootScreenX;
    const localTop = top - this.rootScreenY;
    const clipLeft = this.baseDockLeft() + frame.content.x;
    const clipTop = this.basePresentedDockTop() + frame.content.y + frame.dock.translateY;
    const visibleLeft = Math.max(0, clipLeft - localLeft);
    const visibleTop = Math.max(0, clipTop - localTop);
    const visibleRight = Math.min(width, clipLeft + frame.content.width - localLeft);
    const visibleBottom = Math.min(height, clipTop + frame.content.height - localTop);
    if (visibleRight <= visibleLeft || visibleBottom <= visibleTop) return;
    this.sessionMorphMeasurementRevision += 1;
    const cornerRadius = this.host.facts().geometry.fixedIsland || kind === 'quickAutoPage'
      ? 12 : kind === 'fullTtsPlayback' ? 14 : 8;
    this.host.intent({
      kind: 'sessionMorphSourceMeasured',
      measurement: new ReaderSessionMorphSourceMeasurement(
        kind,
        readerSessionMorphActorId(kind),
        localLeft,
        localTop,
        width,
        height,
        this.sessionMorphMeasurementRevision,
        visibleLeft,
        visibleTop,
        visibleRight,
        visibleBottom,
        cornerRadius,
      ),
    });
  }

  confirmLaunchSourceReady(): void {
    const launch = this.host.facts().launch;
    if (launch.sample === undefined || launch.generation <= 0 || this.launchSourceReadyGeneration === launch.generation) return;
    if (this.launchSourceVisibleGeneration === launch.generation && this.launchSourceVisibleKind === launch.sourceKind) {
      this.launchSourceReadyGeneration = launch.generation;
      this.host.intent({ kind: 'launchSourceReady', generation: launch.generation });
    }
  }

  onRuntimeEnabledChanged(): void {
    if (!this.host.facts().geometry.inputEnabled) this.retireTemporaryInput();
  }

  onTemporaryLayerActivityChanged(): void {
    this.reportBackdropRegions(true);
  }

  retireTemporaryInput(): void {
    if (this.temporaryInputKind.length === 0) return;
    const endEditing = this.endInlineEditing;
    this.temporaryInputKind = '';
    this.temporaryInputScope = '';
    this.endInlineEditing = undefined;
    this.host.intent({ kind: 'temporaryLayerChange', active: false, layer: '' });
    if (endEditing !== undefined) void endEditing();
  }

  onEditingWindowChanged(): void {
    if (!readerControlKeyboardVisible(readerWindowMetrics())) this.host.setEditingOffset(0);
    this.editingHost.refresh();
  }

  onEditingOffsetChanged(): void {
    this.editingHost.refresh();
  }

  private mountEditingHost(): void {
    this.editingHost.mount({
      current: (): boolean => this.runtimeMounted && this.host.facts().geometry.inputEnabled &&
        !this.host.facts().geometry.obscured && this.frame().visibility > 0,
      metrics: readerWindowMetrics,
      viewport: (): ReaderRectVp => new ReaderRectVp(
        this.rootScreenX,
        this.rootScreenY,
        this.host.facts().geometry.layout.viewportWidth,
        this.host.facts().geometry.layout.viewportHeight,
      ),
      scroll: (_delta: number): void => {},
      revealRegion: (task: ReaderRectVp): ReaderRectVp => this.layoutGeometry.editingRevealRegion(task),
      translate: (delta: number): void => {
        this.host.setEditingOffset(this.layoutGeometry.computeEditingOffset(delta));
        this.reportBackdropRegions(true);
      },
    });
  }

  panelAreaChanged(current: Area): void {
    const nextX = typeof current.globalPosition?.x === 'number' ? current.globalPosition.x : 0;
    const nextY = typeof current.globalPosition?.y === 'number' ? current.globalPosition.y : 0;
    if (Math.abs(nextX - this.rootScreenX) > 0.5 || Math.abs(nextY - this.rootScreenY) > 0.5) {
      this.rootScreenX = nextX;
      this.rootScreenY = nextY;
    }
    this.dockMeasured = Number(current.width) > 0 && Number(current.height) > 0;
    this.publishDockBounds(this.host.paint().dockTranslateY);
    this.reportBackdropRegions(true);
  }

  reportBackdropRegions(force: boolean = false): void {
    const visible = this.host.paint().visualVisibilityProgress > 0;
    if (!force && !visible && !this.lastBackdropVisible) return;
    const topBarRect = this.host.topBarRectangle();
    this.backdropRegions[1].x = topBarRect.x;
    this.backdropRegions[1].y = topBarRect.y;
    this.backdropRegions[1].width = topBarRect.width;
    this.backdropRegions[1].height = topBarRect.height;
    this.lastBackdropVisible = visible;
    this.lastBackdropSentAtMs = Date.now();
    this.host.intent({ kind: 'backdropRegionsChange', regions: this.backdropRegions, ready: this.dockMeasured });
  }

  onDockPlacementTouch(event: TouchEvent): void {
    const pointers = event.changedTouches.length > 0 ? event.changedTouches : event.touches;
    for (let index = 0; index < pointers.length; index += 1) {
      const pointer = pointers[index];
      if (event.type === TouchType.Down) {
        this.placementPointers.add(pointer.id);
      } else if (event.type === TouchType.Up || event.type === TouchType.Cancel) {
        this.placementPointers.delete(pointer.id);
      }
    }
    this.refreshDockPlacement();
  }

  refreshDockPlacement(): void {
    const preference = this.host.alignmentPreference();
    if (preference !== 'auto') {
      this.unbindHoldingGrip();
      this.host.paint().dockAlignment = preference === 'left' ? 'left' : preference === 'right' ? 'right' : 'center';
      return;
    }
    const wantGrip = this.runtimeMounted && this.host.foreground() && this.host.facts().geometry.layout.isExpanded() &&
      this.host.paint().visualVisibilityProgress > 0 && !this.host.holdsPlacement() && this.placementPointers.size === 0;
    if (wantGrip && !this.gripRequested) {
      this.gripRequested = true;
      this.unbindHoldingHand = subscribeReaderHoldingHand((hand: ReaderHoldingHand): void => {
        if (!this.runtimeMounted || !this.gripRequested) return;
        this.holdingHand = hand;
        this.host.paint().dockAlignment = readerControlAlignment(this.holdingHand);
      });
    } else if (!wantGrip && this.gripRequested) {
      this.unbindHoldingGrip();
    }
    if (!this.gripRequested && this.holdingHand === undefined) {
      this.host.paint().dockAlignment = 'center';
    }
  }

  private unbindHoldingGrip(): void {
    this.gripRequested = false;
    if (this.unbindHoldingHand !== undefined) {
      this.unbindHoldingHand();
      this.unbindHoldingHand = undefined;
    }
  }

  private clearPlacementTimer(): void {
    if (this.placementTimer >= 0) {
      clearTimeout(this.placementTimer);
      this.placementTimer = -1;
    }
  }

  contentLocation(): ReaderControlLocation {
    const loc = readerControlContentLocation(this.host.paint().visualSession);
    return loc.level === 'hidden' ? this.host.paint().lastVisibleContentLocation : loc;
  }

  baseContentLocation(): ReaderControlLocation {
    const loc = readerControlContentLocation(this.host.paint().visualSession);
    if (loc.level === 'hidden') return this.host.paint().lastBaseContentLocation;
    const isDirect = this.host.facts().geometry.directSheet && loc.level === 'secondary' &&
      readerControlIsDirectSheet(loc.module);
    return isDirect ? this.host.paint().lastBaseContentLocation : loc;
  }

  basePanelHeight(): number { return this.layoutGeometry.basePanelHeight(); }
  baseDockLeft(): number { return this.layoutGeometry.baseDockLeft(); }
  basePresentedDockTop(): number { return this.layoutGeometry.basePresentedDockTop(); }
  baseContentEditingHeight(): number { return this.layoutGeometry.baseContentEditingHeight(); }
  baseLayoutFrame(): ReaderControlMotionFrame { return this.layoutGeometry.baseLayoutFrame(); }
  directSheetHeight(): number { return this.layoutGeometry.directSheetHeight(); }
  directSheetLeft(): number { return this.layoutGeometry.directSheetLeft(); }
  directSheetPresentedTop(): number { return this.layoutGeometry.directSheetPresentedTop(); }
  directSheetVisible(): boolean { return this.layoutGeometry.directSheetVisible(); }
  directSheetContentEditingHeight(): number { return this.layoutGeometry.directSheetContentEditingHeight(); }
  directSheetLayoutFrame(): ReaderControlMotionFrame { return this.layoutGeometry.directSheetLayoutFrame(); }
  frame(): ReaderControlMotionFrame { return this.layoutGeometry.frame(); }
  layoutFrame(): ReaderControlMotionFrame { return this.layoutGeometry.layoutFrame(); }
  presentedDockTop(): number { return this.layoutGeometry.presentedDockTop(); }

  activeNavigationModule(): ReaderControlNavigationModule | '' {
    const loc = this.baseContentLocation();
    if (loc.level !== 'secondary') return '';
    if (loc.module === 'tts' || loc.module === 'autoPage' ||
      loc.module === 'appearance' || loc.module === 'settings') {
      return loc.module;
    }
    return '';
  }

  requestPage(page: ReaderControlPage, origin?: string): void {
    if (page === 'home') this.retireTemporaryInput();
    const next = setReaderControlHostPage(this.host.paint().visualSession, page, this.hostTiming());
    if (readerControlSessionStateEquals(this.host.paint().visualSession, next)) return;
    if (this.host.hasIntent()) {
      this.host.intent({ kind: 'pageChange', page, origin });
      return;
    }
    this.host.publishSession(next);
    this.applySessionTransition(next);
  }

  collapseControl(): void {
    if (this.directSheetVisible()) {
      this.closeDirectSheet();
      return;
    }
    if (this.contentLocation().level === 'secondary') {
      this.requestPage('home', 'collapse');
      return;
    }
    this.host.intent({ kind: 'dismiss' });
  }

  closeDirectSheet(): void {
    this.requestPage('home', 'direct-sheet-close');
  }

  promoteSearch(): void {
    this.requestPage(this.host.facts().geometry.directSheet ? 'fullSearch' : 'quickSearch', 'quick-search');
  }

  expandReplace(): void {
    this.requestPage('quickReplace', 'replace-expand');
  }

  requestDirectoryTab(tab: string): void {
    const next = setReaderControlDirectoryTab(this.host.paint().visualSession, tab === 'bookmarks' ? 'bookmarks' : 'directory');
    if (readerControlSessionStateEquals(this.host.paint().visualSession, next)) return;
    this.host.publishSession(next);
    this.applySessionTransition(next);
  }

  activateModule(module: ReaderControlNavigationModule): void {
    const cur = this.baseContentLocation();
    if (cur.level === 'secondary' && cur.module === module) {
      this.requestPage('home', 'nav-toggle');
      return;
    }
    const page: ReaderControlPage =
      module === 'tts' ? 'moduleTts' :
      module === 'autoPage' ? 'quickAutoPage' :
      module === 'appearance' ? 'moduleAppearance' : 'moduleSettings';
    this.requestPage(page, 'nav-select');
  }

  setAppearanceFontReorderActivity(active: boolean): void {
    if (this.appearanceFontReorderActive === active) return;
    this.appearanceFontReorderActive = active;
    this.host.intent({ kind: 'appearanceFontReorderActivityChange', active });
  }

  controlActionScope(): string {
    return `${this.host.facts().geometry.openRevision}:${this.runtimeLifecycle}:${this.host.paint().visualSession.epoch}`;
  }

  currentMoreMenuOwnerScope(): string {
    return `${this.host.facts().document.source.id}:${this.host.facts().geometry.openRevision}:${this.runtimeLifecycle}`;
  }

  controlCallbackGuard(): () => boolean {
    const lifecycle = this.runtimeLifecycle;
    const openRevision = this.host.facts().geometry.openRevision;
    return (): boolean => this.runtimeMounted && this.runtimeLifecycle === lifecycle &&
      this.host.facts().geometry.openRevision === openRevision &&
      this.host.facts().geometry.inputEnabled && !this.host.facts().geometry.obscured;
  }

  controlActionHandler(action: () => void): () => void {
    const guard = this.controlCallbackGuard();
    return (): void => { if (guard()) action(); };
  }

  controlActionInputEnabled(): boolean {
    return this.runtimeMounted && this.host.facts().geometry.inputEnabled &&
      !this.host.facts().geometry.obscured && this.host.paint().visualVisibilityProgress > 0;
  }

  navigationInputEnabled(checkMenu: boolean = true): boolean {
    return this.controlActionInputEnabled() && !this.directSheetVisible() &&
      (!checkMenu || (!this.host.topBarMenuVisible() && !this.hasCurrentModalInput()));
  }

  contentInputEnabled(): boolean {
    return !this.host.paint().directSheetClosing && this.host.facts().geometry.inputEnabled &&
      ((this.host.intent({ kind: 'inputCurrent' }) as boolean | undefined) ?? true) &&
      !this.host.facts().geometry.obscured && this.host.paint().visualVisibilityProgress > 0 &&
      this.host.paint().visualHeldPointerId < 0;
  }

  secondaryModuleInputEnabled(module: string): boolean {
    return this.contentLocation().module === module && this.contentInputEnabled();
  }

  moduleEditorInputEnabled(module: 'search' | 'directory' | 'tts'): boolean {
    return this.contentLocation().module === module && this.contentInputEnabled();
  }

  hasCurrentModalInput(): boolean {
    return this.temporaryInputKind !== '' && this.temporaryInputKind !== 'inlineEditor' &&
      this.temporaryInputScope === this.currentTemporaryInputScope();
  }

  private currentTemporaryInputScope(): string {
    const loc = this.contentLocation();
    return `${this.host.facts().document.source.id}:${this.host.facts().geometry.openRevision}:${loc.level}:${loc.module}`;
  }

  moduleTemporaryLayerHandler(module: string): (
    active: boolean,
    kind?: ReaderControlTemporaryInputKind,
    endEditing?: () => void | Promise<void>,
  ) => void {
    const scope = this.currentTemporaryInputScope();
    return (
      active: boolean,
      kind: ReaderControlTemporaryInputKind = 'modal',
      endEditing?: () => void | Promise<void>,
    ): void => {
      if (!this.runtimeMounted || scope !== this.currentTemporaryInputScope() || this.contentLocation().module !== module) return;
      this.temporaryInputKind = active ? kind : '';
      this.temporaryInputScope = active ? scope : '';
      this.endInlineEditing = active && kind === 'inlineEditor' ? endEditing : undefined;
      this.host.intent({ kind: 'temporaryLayerChange', active, layer: this.temporaryInputKind });
      if (active && module === 'tts' && this.secondaryModuleInputEnabled('tts')) {
        this.host.intent({ kind: 'ttsConfigurationOpen' });
      }
    };
  }
}

@Component
export struct ReaderControlPanel {
  @ObjectLink @Watch('onPanelFrameChanged') panelFrame: ReaderControlPanelFrame;
  onIntent: ReaderControlIntentHandler = defaultReaderControlIntent;
  private deliveredFrame: ReaderControlPanelFrame | undefined = undefined;
  private readonly factDelivery = createReaderControlFactDelivery();
  private cachedScrimKey: string = '';
  private cachedScrimModifier: ReaderModalScrimModifier | undefined = undefined;
  private lastDismissRevision: number = 0;
  private lastRetireRevision: number = 0;

  @State private motionPaint: ReaderControlPanelMotionPaint = new ReaderControlPanelMotionPaint();
  private moreEditorOpen: boolean = false;
  @State private moreEditorDismissRevision: number = 0;
  @State private moreSheetMode: ReaderControlMoreSheetMode = '';
  @State private editingOffsetY: number = 0;
  @StorageLink('readerControlAlignment') @Watch('refreshDockPlacement') private manualControlAlignment: string = 'center';
  @StorageLink('readerAppForeground') @Watch('refreshDockPlacement') private gripForeground: boolean = true;
  @StorageLink('readerWindowMetricsRevision') @Watch('onEditingWindowChanged') private editingMetricsRevision: number = 0;
  @StorageLink('readerAppScheme') private appScheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences') private navigationPreferences: ReaderNavigationPreferences =
    defaultNavigationPreferences();
  @Link @Watch('onControlSessionChanged') controlSession: ReaderControlSessionState;
  @State private pageBookmarkFill: number = 0;
  @State private pageBookmarkTuck: number = 1;
  @State private quickOrModulePress: string = '';
  private quickOrModulePointer: number = -1;

  private readonly motionEnvironment: ReaderControlPanelRuntimeEnvironment = {
    facts: (): ReaderControlPanelFacts => this.currentFacts(),
    paint: (): ReaderControlPanelMotionPaint => this.motionPaint,
    context: (): UIContext => this.getUIContext(),
    linkedSession: (): ReaderControlSessionState => this.controlSession,
    publishSession: (session: ReaderControlSessionState): void => { this.controlSession = session; },
    intent: (intent: ReaderControlIntent): ReaderControlIntentResult => this.onIntent(intent),
    hasIntent: (): boolean => this.onIntent !== defaultReaderControlIntent,
    editingOffset: (): number => this.editingOffsetY,
    setEditingOffset: (offset: number): void => { this.editingOffsetY = offset; },
    alignmentPreference: (): string => this.manualControlAlignment,
    foreground: (): boolean => this.gripForeground,
    holdsPlacement: (): boolean => this.quickHome.holdingPlacement(),
    syncProgress: (): void => this.quickHome.syncProgressInput(),
    invalidateProgress: (): void => this.quickHome.invalidateProgressInput(),
    cancelBrightness: (): void => this.quickHome.cancelBrightnessDrag(),
    retirePress: (): void => { this.quickOrModulePress = ''; this.quickOrModulePointer = -1; },
    admitInitialBookmark: (): void => {
      this.pageBookmarkFill = this.currentFacts().document.bookmarks.pageStatus === 'bookmarked' ? 1 : 0;
    },
    canStepChapter: (direction: number): boolean => this.quickHome.canStepChapter(direction),
    topBarMenuVisible: (): boolean => this.topBarOwner.menuVisible(),
    dismissTopBarMenu: (): void => this.topBarOwner.dismissMoreMenu(),
    topBarRectangle: (): ReaderControlBackdropRect => this.topBarOwner.topBarRect(),
    retireTopBarTrace: (): void => this.topBarOwner.retireMenuTrace(),
  };
  private readonly motion: ReaderControlPanelRuntimeHost = new ReaderControlPanelRuntimeHost(this.motionEnvironment);

  @State private topBarPaint: ReaderControlTopBarPaint = new ReaderControlTopBarPaint();
  @State private quickHomePaint: ReaderControlQuickHomePaint = new ReaderControlQuickHomePaint();

  private readonly topBarView: ReaderControlTopBarView = {
    paint: (): ReaderControlTopBarPaint => this.topBarPaint,
    facts: (): ReaderControlPanelFacts => this.currentFacts(),
    layout: (): ReaderControlLayoutSnapshot => this.currentFacts().geometry.layout,
    frame: (): ReaderControlMotionFrame => this.motion.baseLayoutFrame(),
    visualSession: (): ReaderControlSessionState => this.motion.visualState(),
    runtimeMounted: (): boolean => this.motion.mounted(),
    scheme: (): string => this.appScheme,
    buildLeading: (): void => { this.controlTopBarLeading(); },
    buildTrailing: (): void => { this.controlTopBarTrailing(); },
    uiContext: (): UIContext => this.getUIContext(),
    popupMaterial: (): ReaderCustomSurfacePaint => this.surfaceMaterial('popoverMenu'),
    directSheetVisible: (): boolean => this.motion.directSheetVisible(),
    shortHomeContentInput: (): boolean => !this.motion.directSheetVisible() &&
      this.motion.baseContentLocation().level === 'home' && this.motion.contentInputEnabled(),
    currentOwnerScope: (): string => this.motion.currentMoreMenuOwnerScope(),
    topBarTranslateY: (): number => this.motionPaint.topBarTranslateY,
    topBarOpacity: (): number => this.motionPaint.topBarOpacity,
    topBarPresented: (): boolean => this.motionPaint.visualVisibilityProgress > 0,
    topBarAnimating: (): boolean => this.motionPaint.visibilityAnimating,
    topBarBlurEnabled: (): boolean => true,
    guardAction: (action: () => void): (() => void) => this.motion.controlActionHandler(action),
    onIntent: (intent: ReaderControlIntent): ReaderControlIntentResult => this.onIntent(intent),
    syncProgressInput: (): void => this.quickHome.syncProgressInput(),
    refreshDockPlacement: (): void => this.motion.refreshDockPlacement(),
    reportBackdropRegions: (): void => this.motion.reportBackdropRegions(true),
  };
  private readonly topBarOwner = new ReaderControlTopBarOwner(this.topBarView);

  private readonly quickHome = new ReaderControlQuickHomeOwner({
    paint: (): ReaderControlQuickHomePaint => this.quickHomePaint,
    geometry: {
      layout: (): ReaderControlLayoutSnapshot => this.currentFacts().geometry.layout,
      frame: (): ReaderControlMotionFrame => this.motion.baseLayoutFrame(),
      scheme: (): string => this.appScheme,
      reducedMotion: (): boolean => this.currentFacts().geometry.reduceMotion,
      fontScale: (): number => this.currentFacts().geometry.fontScale,
      frosted: (): boolean => this.surfaceMaterial('controlPanel').frosted,
    },
    reading: {
      document: (): ReaderControlDocumentSnapshot => this.currentFacts().document,
      directoryEntries: (): LocalReadingTocEntry[] => this.currentDirectoryEntries(),
      brightness: () => this.currentFacts().preferences.brightness,
    },
    input: {
      openRevision: (): number => this.currentFacts().geometry.openRevision,
      lifecycle: (): number => this.motion.mountGeneration(),
      runtimeTicket: (): number => this.motion.inputTicket(),
      temporaryLayer: (): ReaderControlTemporaryInputKind => this.currentFacts().geometry.temporary.layer,
      mounted: (): boolean => this.motion.mounted(),
      canUseContent: (): boolean => !this.motion.directSheetVisible() && this.motion.contentInputEnabled(),
      menuVisible: (): boolean => this.topBarOwner.menuVisible(),
      pressed: (): string => this.quickOrModulePress,
      location: (): ReaderControlLocation => this.motion.baseContentLocation(),
    },
    effects: {
      uiContext: (): UIContext => this.getUIContext(),
      observePress: (event: TouchEvent, action: string, enabled: boolean): void => this.observeQuickOrModulePress(event, action, enabled),
      captureAction: (): (() => boolean) => this.motion.controlCallbackGuard(),
      placementChanged: (): void => this.motion.refreshDockPlacement(),
      navigateDirectory: (): void => this.motion.requestPage('moduleDirectory'),
      navigateSearch: (): void => this.motion.promoteSearch(),
      intent: (intent: ReaderControlIntent): ReaderControlIntentResult => this.onIntent(intent),
    },
  });

  private readonly headerScene = this.createHeaderScene(false);
  private readonly directSheetHeaderScene = this.createHeaderScene(true);
  private readonly moduleScene = this.createModuleScene(false, false);
  private readonly directSheetModuleScene = this.createModuleScene(true, false);
  private readonly moreSheetScene = this.createModuleScene(false, true);

  private createHeaderScene(direct: boolean): ReaderControlHeaderScene {
    return new ReaderControlHeaderScene(
      {
        layout: (): ReaderControlLayoutSnapshot => this.currentFacts().geometry.layout,
        frame: (): ReaderControlMotionFrame => this.surfaceFrame(direct),
        location: (): ReaderControlLocation => this.surfaceLocation(direct),
        headerPaint: (): ReaderControlHeaderPaintProfile | undefined => undefined,
        scheme: (): string => this.appScheme,
        frostedInner: (): boolean => !direct && this.surfaceMaterial('controlPanel').frosted,
        surfaceHeight: (): number => direct ? this.motion.directSheetHeight() : this.motion.basePanelHeight(),
        directSheetVisible: (): boolean => direct && this.motion.directSheetVisible(),
        directSheetClosing: (): boolean => direct && this.motionPaint.directSheetClosing,
        actionInputEnabled: (): boolean => (direct || !this.motion.directSheetVisible()) && this.motion.controlActionInputEnabled(),
      },
      {
        guard: (action: () => void): (() => void) => this.motion.controlActionHandler(action),
        collapse: (): void => this.motion.collapseControl(),
      },
    );
  }

  private createModuleScene(direct: boolean, isMoreSheet: boolean): ReaderControlPanelModuleScene {
    const panelFrame = (): ReaderControlMotionFrame => this.surfaceFrame(direct);
    const activeSurface = (): boolean => isMoreSheet ? this.moreSheetMode !== '' : this.motion.directSheetVisible() === direct;
    return new ReaderControlPanelModuleScene(
      (): ReaderControlPanelFacts => this.currentFacts(),
      (): ReaderControlIntentHandler => this.onIntent,
      {
        location: (): ReaderControlLocation => isMoreSheet
          ? { level: 'secondary', module: (this.moreSheetMode === '' ? 'tts' : this.moreSheetMode) as ReaderControlModule,
              directoryTab: 'directory', form: 'full' }
          : this.surfaceLocation(direct),
        frame: panelFrame,
        expanded: (): boolean => this.currentFacts().geometry.layout.isExpanded(),
        width: (): number => isMoreSheet ? Math.max(260, Math.min(360, this.currentFacts().geometry.layout.fullPanelWidth)) : panelFrame().content.width,
        height: (): number => isMoreSheet
          ? this.moreContentHeight()
          : (direct ? this.motion.directSheetContentEditingHeight() : this.motion.baseContentEditingHeight()),
        progress: (): number => isMoreSheet || direct ? 1 : panelFrame().progress,
      },
      {
        active: (module: string): boolean => activeSurface() && (isMoreSheet ? this.motion.contentInputEnabled() : this.motion.secondaryModuleInputEnabled(module)),
        editorCurrent: (module: 'search' | 'directory' | 'tts'): boolean => activeSurface() && this.motion.moduleEditorInputEnabled(module),
        temporaryLayer: (module: string): ((active: boolean, kind?: ReaderControlTemporaryInputKind, endEditing?: () => void | Promise<void>) => void) =>
          isMoreSheet ? (active: boolean): void => {
            if (this.moreSheetMode !== module) return;
            this.moreEditorOpen = active;
            this.onIntent({ kind: 'temporaryLayerChange', active: true, layer: 'modal' });
          } : this.motion.moduleTemporaryLayerHandler(module),
        editingHost: (): ReaderEditingVisibility => this.motion.editingVisibility(),
        listSessionKey: (): string => this.listSessionKey(),
        canStepChapter: (delta: number): boolean => this.quickHome.canStepChapter(delta),
        requestHome: (): void => {
          if (isMoreSheet) this.closeMoreSheet();
          else this.motion.requestPage('home', 'module-back');
        },
        directoryTab: (tab: string): void => this.motion.requestDirectoryTab(tab),
        expandReplace: (): void => this.motion.expandReplace(),
        fontReorder: (active: boolean): void => this.motion.setAppearanceFontReorderActivity(active),
        mounted: (): boolean => this.motion.mounted(),
        visualEpoch: (): number => this.motion.visualState().epoch,
        openMore: (module: 'autoPage' | 'tts' | 'appearance' | 'settings'): void => { this.openMoreSheet(module); },
      },
      {
        visible: (kind: ReaderSessionMorphSourceKind): void => this.motion.onLaunchSourceVisible(kind),
        measured: (kind: ReaderSessionMorphSourceKind, left: number, top: number, width: number, height: number): void =>
          this.motion.reportSessionMorphSource(kind, left, top, width, height),
      },
    );
  }

  private openMoreSheet(module: 'autoPage' | 'tts' | 'appearance' | 'settings'): void {
    const mode = openReaderControlMoreSheet(this.controlSession, module);
    const resolved: ReaderControlMoreSheetMode = mode !== '' ? mode : module;
    if (this.moreSheetMode === resolved) return;
    this.moreEditorOpen = false;
    this.moreSheetMode = resolved;
    this.onIntent({ kind: 'temporaryLayerChange', active: true, layer: 'modal' });
    if (resolved === 'tts') this.onIntent({ kind: 'ttsConfigurationOpen' });
  }

  private closeMoreSheet(): void {
    if (this.moreSheetMode === '') return;
    this.moreEditorOpen = false;
    this.moreSheetMode = '';
    this.onIntent({ kind: 'temporaryLayerChange', active: false, layer: '' });
  }

  private surfaceFrame(direct: boolean): ReaderControlMotionFrame {
    return direct ? this.motion.directSheetLayoutFrame() : this.motion.baseLayoutFrame();
  }

  private surfaceLocation(direct: boolean): ReaderControlLocation {
    return direct ? this.motion.contentLocation() : this.motion.baseContentLocation();
  }

  private currentFacts(): ReaderControlPanelFacts {
    return this.factDelivery.active() ?? this.panelFrame;
  }

  private currentDirectoryEntries(): LocalReadingTocEntry[] {
    return this.currentFacts().document.catalog.publication?.entriesAt(this.currentFacts().document.catalog.revision) ??
      this.currentFacts().document.catalog.defaultEntries;
  }

  private refreshDockPlacement(): void { this.motion.refreshDockPlacement(); }
  private onEditingWindowChanged(): void { this.motion.onEditingWindowChanged(); }

  private onControlSessionChanged(): void {
    this.motion.onControlSessionChanged();
    const loc = readerControlContentLocation(this.controlSession);
    if (this.moreSheetMode !== '' && (loc.level !== 'secondary' || loc.module !== this.moreSheetMode)) {
      this.closeMoreSheet();
    }
  }

  aboutToAppear(): void {
    this.deliveredFrame = this.panelFrame;
    this.lastDismissRevision = this.panelFrame.geometry.temporary.dismissRevision;
    this.lastRetireRevision = this.panelFrame.geometry.temporary.retireRevision;
    this.motion.mount();
  }

  aboutToDisappear(): void {
    this.closeMoreSheet();
    this.motion.unmount();
  }

  private onPanelFrameChanged(): void {
    const previous = this.deliveredFrame;
    const next = this.panelFrame;
    this.deliveredFrame = next;
    if (next.geometry.temporary.dismissRevision !== this.lastDismissRevision ||
      next.geometry.temporary.retireRevision !== this.lastRetireRevision) {
      const retired = next.geometry.temporary.retireRevision !== this.lastRetireRevision;
      this.lastDismissRevision = next.geometry.temporary.dismissRevision;
      this.lastRetireRevision = next.geometry.temporary.retireRevision;
      const target = readerMoreDismissTarget(this.moreSheetMode, this.moreEditorOpen, retired);
      if (target === 'editor') this.moreEditorDismissRevision += 1;
      if (target === 'sheet') this.closeMoreSheet();
      if (retired) this.motion.retireTemporaryInput();
    }
    if (previous === undefined || previous === next) return;
    this.factDelivery.deliver(previous, next, (event: ReaderControlFactWatch): void => {
      switch (event) {
        case 'placement': this.motion.refreshDockPlacement(); break;
        case 'launch': this.motion.onLaunchSampleChanged(); break;
        case 'runtimeInput': this.motion.onRuntimeEnabledChanged(); break;
        case 'openRevision': this.quickHome.syncProgressInput(); break;
        case 'temporaryLayer': this.motion.onTemporaryLayerActivityChanged(); break;
        case 'layout': this.motion.onLayoutChanged(); break;
        case 'bookmark': this.onPageBookmarkStatusChanged(); break;
        case 'brightness': this.quickHome.onBrightnessConfirmed(); break;
        case 'recovery': this.topBarOwner.recoveryIdentityChanged(); break;
      }
    });
  }

  private listSessionKey(): string {
    return `${this.currentFacts().document.source.id}:${this.currentFacts().document.bookTitle}:${this.currentFacts().geometry.openRevision}`;
  }

  private surfaceMaterial(role: ReaderSurfaceMaterialRole): ReaderCustomSurfacePaint {
    return readerCustomSurfacePaint(role, this.navigationPreferences);
  }

  private scrimModifier(native: boolean): ReaderModalScrimModifier {
    const key = `${this.appScheme}:${native}:${this.navigationPreferences.override}:${this.navigationPreferences.renderMode}`;
    if (this.cachedScrimModifier === undefined || this.cachedScrimKey !== key) {
      this.cachedScrimKey = key;
      this.cachedScrimModifier = new ReaderModalScrimModifier(
        this.navigationPreferences,
        this.appScheme,
        readerAppColor('app.scrim.warmModal', this.appScheme),
        native,
        true,
        true,
      );
    }
    return this.cachedScrimModifier;
  }

  private dockActive(): boolean {
    return !this.motion.directSheetVisible() &&
      (this.motionPaint.visualVisibilityProgress > 0 || this.motionPaint.visualHeldPointerId >= 0);
  }

  private directSheetActive(): boolean {
    return !this.motionPaint.directSheetClosing && this.motionPaint.visualVisibilityProgress > 0;
  }

  private observeQuickOrModulePress(event: TouchEvent, key: string, enabled: boolean): void {
    if (this.quickOrModulePress.length > 0 && this.quickOrModulePress !== key) return;
    const next = readerPressPointer(event, this.quickOrModulePointer, enabled);
    if (next === this.quickOrModulePointer) return;
    this.quickOrModulePointer = next;
    readerAnimatePress(this.getUIContext(), this.currentFacts().geometry.reduceMotion, (): void => {
      this.quickOrModulePress = next < 0 ? '' : key;
    });
  }

  private onPageBookmarkStatusChanged(): void {
    const fill = this.currentFacts().document.bookmarks.pageStatus === 'bookmarked' ? 1 : 0;
    if (fill === this.pageBookmarkFill) return;
    if (!this.motion.mounted()) {
      this.pageBookmarkFill = fill;
      return;
    }
    const lifecycle = this.motion.mountGeneration();
    const finish = (): void => {
      if (!this.currentFacts().geometry.reduceMotion && fill === 1 && this.motion.mounted() &&
        this.motion.mountGeneration() === lifecycle && this.pageBookmarkFill === 1) {
        this.getUIContext().animateTo(readerMotionAnimateParam('reader.control.handle.snap', false), (): void => {
          this.pageBookmarkTuck = 1;
        });
      }
    };
    this.getUIContext().animateTo(
      this.currentFacts().geometry.reduceMotion
        ? readerMotionReducedFadeParam()
        : readerMotionAnimateParam(fill === 1 ? 'reader.bookmark.pill.add' : 'reader.bookmark.pill.remove', false, finish),
      (): void => {
        this.pageBookmarkFill = fill;
        this.pageBookmarkTuck = !this.currentFacts().geometry.reduceMotion && fill === 1 ? 1.025 : 1;
      },
    );
  }

  @Builder
  private controlTopBarLeading() { ReaderControlTopBarBack({ owner: this.topBarOwner }); }

  @Builder
  private controlTopBarTrailing() { ReaderControlTopBarActions({ owner: this.topBarOwner }); }

  @Builder
  private controlMoreMenu(presentationId: string) {
    ReaderBoundedSurface({
      specId: 'bookshelf-book-action',
      scheme: this.topBarOwner.effectiveScheme(),
      header: (): void => { this.controlMoreSheetHeader(); },
      actions: (): void => { this.controlMoreSheetActions(presentationId); },
    });
  }

  @Builder
  private controlMoreSheetHeader() {
    ReaderBoundedSurfaceHeader({
      specId: 'bookshelf-book-action',
      title: '更多',
      scheme: this.topBarOwner.effectiveScheme(),
      showCloseButton: true,
      onClose: (): void => { this.topBarOwner.requestCloseMoreSheet(this.topBarPaint.presentationId); },
    });
  }

  @Builder
  private controlMoreSheetActions(presentationId: string) {
    Column() {
      ReaderActionMenuSurface({
        variant: 'grouped',
        actions: this.topBarOwner.readerMoreActions(),
        scheme: this.topBarOwner.effectiveScheme(),
        actionIdPrefix: 'reader-control-more-menu-item-',
        reduceMotion: this.currentFacts().geometry.reduceMotion,
        onAction: (id: string): void => { this.topBarOwner.performMoreAction(id, presentationId); },
      });
    }.width('100%').padding({
      left: resolveSheetSpec('bookshelf-book-action').horizontalInset,
      right: resolveSheetSpec('bookshelf-book-action').horizontalInset,
    });
  }

  @Builder
  private MoreDetailsModuleContent() {
    Column() {
      ReaderControlPanelModuleContent({
        scene: this.moreSheetScene,
        launch: this.panelFrame.launch,
        moreSheetMode: true,
        editorDismissRevision: this.moreEditorDismissRevision,
      });
    }
      .width('100%')
      .padding({ left: 16, right: 16, bottom: 16 })
  }

  private moreContentHeight(): number {
    return Math.max(1, Math.min(540, this.currentFacts().geometry.layout.fullPanelHeight - 84));
  }

  @Builder
  private moreDetailsHeader() {
    ReaderBoundedSurfaceHeader({
      specId: 'bookshelf-book-action',
      scheme: this.appScheme === 'night' ? 'night' : 'day',
      title: this.moreSheetMode === 'autoPage' ? '自动翻页设置' :
        this.moreSheetMode === 'appearance' ? '阅读样式' :
        this.moreSheetMode === 'settings' ? '阅读设置' : '朗读设置',
      showCloseButton: true,
      onClose: (): void => this.closeMoreSheet(),
    });
  }

  @Builder
  private MoreDetailsSheet() {
    ReaderBottomSheet({
      visible: this.moreSheetMode !== '', specId: 'bookshelf-book-action', scheme: this.appScheme,
      reduceMotion: this.currentFacts().geometry.reduceMotion,
      nativeId: `reader-control-${this.moreSheetMode === 'autoPage' ? 'auto-page' : this.moreSheetMode || 'tts'}-more-sheet`,
      surfaceWidth: Math.min(this.currentFacts().geometry.layout.viewportWidth - 24, 380),
      maxSurfaceHeight: this.moreContentHeight() + 64, fillSurfaceHeight: true, hasHeader: true, scrollable: false,
      header: (): void => { this.moreDetailsHeader(); },
      content: (): void => { this.MoreDetailsModuleContent(); },
      onRequestClose: (): void => this.closeMoreSheet(),
    }).zIndex(5)
  }

  @Builder
  private PanelSurface($$: ReaderPanelSurfaceProps) {
    Stack() {
      Stack().width('100%').height('100%').borderRadius(TOK_RADIUS_XL)
        .backgroundColor(this.surfaceMaterial('controlPanel').frosted ? Color.Transparent :
          readerAppColor($$.direct ? 'app.surface.sheetBacking' : 'TOK_READ_SURFACE', this.appScheme))
        .backgroundEffect(this.surfaceMaterial('controlPanel').frosted ? readerFrostedPanelMaterial(this.appScheme) : undefined)
        .border({ width: 1, color: readerAppColor('app.border.sheetHighlight', this.appScheme) }).clip(true)
    }.id($$.direct ? 'reader-control-direct-sheet-shell' : 'reader-control-motion-shell')
      .width($$.frame.shell.width).height($$.frame.shell.height).position({ x: 0, y: $$.frame.shell.y })
      .borderRadius(TOK_RADIUS_XL).opacity($$.direct ? 1 : $$.frame.shell.opacity)
      .outline({ width: 1, color: readerAppColor('app.border.sheetOutline', this.appScheme), radius: TOK_RADIUS_XL })
      .shadow(readerFloatingHudShadow(this.appScheme, 'bottom', this.surfaceMaterial('controlPanel').frosted))
      .clip(false).hitTestBehavior(HitTestMode.None)
  }

  @Builder
  private PanelHeader($$: ReaderPanelSurfaceProps) {
    Stack({ alignContent: Alignment.TopStart }) {
      ReaderControlHeaderChrome({ scene: $$.direct ? this.directSheetHeaderScene : this.headerScene })
    }.width($$.frame.header.width).height($$.frame.header.height).position({ x: $$.frame.header.x, y: $$.frame.header.y })
      .opacity($$.direct && this.motion.contentLocation().module === 'replace' ? 1 : $$.frame.header.opacity).zIndex(2)
      .enabled($$.direct ? this.directSheetActive() : this.dockActive())
      .hitTestBehavior(($$.direct ? this.directSheetActive() : this.dockActive()) &&
        this.currentFacts().geometry.temporary.layer === '' ? HitTestMode.Default : HitTestMode.None)
      .accessibilityLevel(this.currentFacts().geometry.temporary.layer === '' ? 'auto' : 'no-hide-descendants')
    if ($$.direct || !this.motion.directSheetVisible()) {
      ReaderControlHeaderAction({ scene: $$.direct ? this.directSheetHeaderScene : this.headerScene })
    }
  }

  @Builder
  private Grip($$: ReaderPanelFrameProps) {
    Row().width(36).height(4).borderRadius(2).backgroundColor(readerAppColor('TOK_READ_HANDLE', this.appScheme))
      .position({ x: (this.currentFacts().geometry.layout.fullPanelWidth - 36) / 2, y: $$.frame.shell.y + 11 })
      .id('reader-control-island-grabber').zIndex(3).hitTestBehavior(HitTestMode.None).accessibilityLevel('no')
  }

  @Builder
  private PanelContent($$: ReaderPanelSurfaceProps) {
    Stack({ alignContent: Alignment.TopStart }) {
      if ($$.direct) {
        this.directSheetControlContent()
      } else {
        Stack({ alignContent: Alignment.TopStart }) { this.controlContent() }
          .translate({
            x: this.motion.directSheetVisible() ? 0 : this.motionPaint.moduleMotionX,
            y: this.motion.directSheetVisible() ? 0 : this.motionPaint.moduleMotionY,
          })
          .opacity(this.motion.directSheetVisible() ? 1 : this.motionPaint.moduleMotionOpacity)
      }
    }.width($$.frame.content.width).height($$.frame.content.height)
      .position({ x: $$.frame.content.x, y: $$.frame.content.y }).borderRadius(8 + 4 * $$.frame.progress).clip(true)
      .id($$.direct ? 'reader-control-direct-sheet-content-clip' : 'reader-control-motion-content-clip')
      .opacity($$.direct ? 1 : $$.frame.content.opacity)
      .enabled(($$.direct ? this.directSheetActive() : this.dockActive()) && this.motion.contentInputEnabled())
      .hitTestBehavior(($$.direct ? this.directSheetActive() : this.dockActive()) ? HitTestMode.Default : HitTestMode.None)
  }

  @Builder
  private ContentFill($$: ReaderContentFillProps) {
    Stack().id($$.full ? 'reader-control-full-content-surface' : 'reader-control-quick-content-surface')
      .width($$.full ? $$.frame.contentSurface.width : $$.frame.content.width)
      .height($$.full ? $$.frame.contentSurface.height : $$.frame.content.height)
      .position({ x: $$.full ? $$.frame.contentSurface.x : $$.frame.content.x, y: $$.full ? $$.frame.contentSurface.y : $$.frame.content.y })
      .attributeModifier(new ReaderPanelFrame(
        $$.full ? 'reader-full-fill' : 'reader-quick-fill',
        this.appScheme,
        false,
        undefined,
        undefined,
        this.surfaceMaterial('controlPanel').frosted,
      ))
      .opacity($$.full ? $$.frame.contentSurface.opacity : $$.frame.content.opacity)
      .enabled(false).hitTestBehavior(HitTestMode.None)
  }

  @Builder
  private Dock($$: ReaderPanelFrameProps) {
    Stack({ alignContent: Alignment.TopStart }) {
      this.PanelSurface({ frame: $$.frame, direct: false })
      if (this.motion.baseContentLocation().level === 'secondary') {
        if ($$.frame.progress < 0.5 && readerControlHasQuickContentSurface(this.motion.baseContentLocation().module)) {
          this.ContentFill({ frame: $$.frame, full: false })
        } else if (readerControlHasFullContentSurface(this.motion.baseContentLocation().module)) {
          this.ContentFill({ frame: $$.frame, full: true })
        }
      }
      this.PanelContent({ frame: $$.frame, direct: false })
      this.PanelHeader({ frame: $$.frame, direct: false })
      Stack({ alignContent: Alignment.TopStart }) { ReaderControlBrightnessRail({ quick: this.quickHome }) }
        .width($$.frame.brightness.width).height($$.frame.brightness.height).position({ x: $$.frame.brightness.x, y: $$.frame.brightness.y })
        .opacity($$.frame.brightness.opacity).enabled(this.dockActive() && $$.frame.brightness.opacity > 0)
        .hitTestBehavior(this.dockActive() && this.currentFacts().geometry.temporary.layer === '' &&
          $$.frame.brightness.opacity > 0 ? HitTestMode.Default : HitTestMode.None)
      Stack({ alignContent: Alignment.TopStart }) { this.moduleNavBar() }
        .width($$.frame.navigation.width).height($$.frame.navigation.height).position({ x: $$.frame.navigation.x, y: $$.frame.navigation.y })
        .opacity($$.frame.navigation.opacity).enabled(this.dockActive() && $$.frame.navigation.height > 0)
        .accessibilityLevel(!this.topBarOwner.menuVisible() && !this.motion.hasCurrentModalInput() && $$.frame.navigation.opacity > 0
          ? 'auto' : 'no-hide-descendants')
        .hitTestBehavior(this.motion.navigationInputEnabled(true) && $$.frame.navigation.opacity > 0
          ? HitTestMode.Default : HitTestMode.None)
      this.Grip({ frame: $$.frame })
    }.width(this.currentFacts().geometry.layout.fullPanelWidth).height(this.motion.basePanelHeight())
      .id('reader-control-motion-dock')
      .renderGroup(!this.surfaceMaterial('controlPanel').frosted && this.motionPaint.visibilityAnimating)
      .customProperty(
        'readerLayoutInvariant',
        typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
          ? {
              role: 'modal-overlay',
              id: 'reading-controls',
              active: this.dockActive(),
              intercepts: this.dockActive() && this.currentFacts().geometry.inputEnabled,
            } as LayoutInvariantTag
          : undefined,
      )
      .customProperty('readerLayoutDebugExcluded', this.motion.directSheetVisible())
      .translate({ y: this.motionPaint.dockTranslateY }).opacity(this.motionPaint.dockOpacity)
      .position({ x: this.motion.baseDockLeft(), y: this.motion.basePresentedDockTop() })
      .onTouch((event: TouchEvent): void => this.motion.onDockPlacementTouch(event))
      .enabled(this.dockActive()).accessibilityLevel(this.motion.directSheetVisible() ? 'no-hide-descendants' : 'auto')
      .hitTestBehavior(this.dockActive() && this.currentFacts().geometry.inputEnabled ? HitTestMode.Transparent : HitTestMode.None)
      .zIndex(2)
  }

  @Builder
  private DirectSheet($$: ReaderPanelFrameProps) {
    Stack({ alignContent: Alignment.TopStart }) {
      this.PanelSurface({ frame: $$.frame, direct: true })
      this.PanelContent({ frame: $$.frame, direct: true })
      this.PanelHeader({ frame: $$.frame, direct: true })
    }.width(this.currentFacts().geometry.layout.fullPanelWidth).height(this.motion.directSheetHeight())
      .id('reader-control-direct-sheet-host')
      .renderGroup(!this.surfaceMaterial('controlPanel').frosted && this.motionPaint.visibilityAnimating)
      .customProperty(
        'readerLayoutInvariant',
        typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
          ? {
              role: 'modal-overlay',
              id: 'reading-direct-sheet',
              active: this.directSheetActive(),
              intercepts: this.currentFacts().geometry.inputEnabled && this.directSheetActive(),
            } as LayoutInvariantTag
          : undefined,
      )
      .translate({ x: this.motionPaint.directSheetTranslateX, y: this.motionPaint.dockTranslateY + this.motionPaint.directSheetTranslateY })
      .opacity(this.motionPaint.directSheetOpacity)
      .position({ x: this.motion.directSheetLeft(), y: this.motion.directSheetPresentedTop() })
      .onTouch((event: TouchEvent): void => { event.stopPropagation(); this.motion.onDockPlacementTouch(event); })
      .enabled(this.directSheetActive()).accessibilityLevel(this.directSheetActive() ? 'auto' : 'no-hide-descendants')
      .hitTestBehavior(this.currentFacts().geometry.inputEnabled && this.directSheetActive() ? HitTestMode.Default : HitTestMode.None)
      .zIndex(4)
  }

  @Builder
  private SheetScrim() {
    Stack().width('100%').height('100%').id('reader-control-direct-sheet-scrim')
      .attributeModifier(this.scrimModifier(false))
      .expandSafeArea([SafeAreaType.SYSTEM, SafeAreaType.CUTOUT],
        [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM, SafeAreaEdge.START, SafeAreaEdge.END])
      .opacity(this.motion.directSheetVisible() ? this.motionPaint.directSheetScrimOpacity : this.motion.baseLayoutFrame().progress)
      .onTouch((event: TouchEvent): void => event.stopPropagation()).accessibilityLevel('no')
      .zIndex(this.motion.directSheetVisible() ? 3 : 1)
      .onClick((): void => {
        if (this.motion.directSheetVisible()) this.motion.closeDirectSheet();
        else this.motion.collapseControl();
      })
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      if (this.motionPaint.controlActorsRetained || this.motionPaint.controlPresented || this.currentFacts().launch.sample !== undefined) {
        ReaderControlTopBar({ owner: this.topBarOwner })
        this.Dock({ frame: this.motion.baseLayoutFrame() })
        if (this.motion.directSheetVisible()) {
          this.SheetScrim()
          this.DirectSheet({ frame: this.motion.directSheetLayoutFrame() })
        }
        if (this.moreSheetMode !== '') {
          this.MoreDetailsSheet()
        }
      }
      if (this.topBarPaint.presentationId.length > 0) {
        ForEach([this.topBarPaint.presentationId], (id: string): void => {
          ReaderBottomSheet({
            visible: this.topBarPaint.visible,
            specId: 'bookshelf-book-action',
            surfaceWidth: resolveSheetSpec('bookshelf-book-action').maxWidth,
            scheme: this.appScheme === 'night' ? 'night' : 'day',
            reduceMotion: this.currentFacts().geometry.reduceMotion,
            nativeId: 'reader-control-more-menu',
            drainPendingClose: true,
            content: (): void => { this.controlMoreMenu(id); },
            onRequestClose: (): void => { this.topBarOwner.requestCloseMoreSheet(id); },
            onClosed: (): void => { this.topBarOwner.finishMoreSheet(id); },
          })
        }, (id: string): string => id)
      }
    }.visibility(this.currentFacts().geometry.obscured ? Visibility.Hidden : Visibility.Visible)
      .width(this.currentFacts().geometry.layout.viewportWidth).height(this.currentFacts().geometry.layout.viewportHeight)
      .accessibilityLevel(this.motionPaint.controlPresented || this.currentFacts().launch.sample !== undefined ? 'auto' : 'no-hide-descendants')
      .hitTestBehavior(HitTestMode.Transparent)
      .onAreaChange((_previous: Area, current: Area): void => this.motion.panelAreaChanged(current))
  }

  @Builder
  private controlContent() {
    Stack({ alignContent: Alignment.TopStart }) {
      if (this.motion.baseContentLocation().level === 'home') {
        Scroll() { this.homeContent(); }
          .id('reader-control-module-home')
          .width(this.motion.baseLayoutFrame().content.width).height(this.motion.baseLayoutFrame().content.height)
          .edgeEffect(EdgeEffect.None)
          .enableScrollInteraction(!readerControlExtentFits(this.quickHome.homeContentMinimumHeight(), this.motion.baseLayoutFrame().content.height));
      } else {
        ReaderControlPanelModuleContent({ scene: this.moduleScene, launch: this.panelFrame.launch });
      }
    }
      .id('reader-control-content-host')
      .width(this.motion.baseLayoutFrame().content.width).height(this.motion.baseLayoutFrame().content.height);
  }

  @Builder
  private directSheetControlContent() {
    Stack({ alignContent: Alignment.TopStart }) {
      ReaderControlPanelModuleContent({ scene: this.directSheetModuleScene, launch: this.panelFrame.launch });
    }
      .id('reader-control-direct-sheet-content-host')
      .width(this.motion.directSheetLayoutFrame().content.width).height(this.motion.directSheetLayoutFrame().content.height);
  }

  @Builder
  private homeContent() {
    Column({ space: READER_CONTROL_HOME_SECTION_GAP }) {
      ReaderControlQuickHomeActions({ quick: this.quickHome });
      this.chapterProgress();
      if (!this.currentFacts().geometry.layout.topBarVisible) ReaderControlShortWindowActions({ owner: this.topBarOwner });
    }
      .width(this.motion.baseLayoutFrame().content.width).alignItems(HorizontalAlign.Start);
  }

  @Builder
  private chapterProgress() {
    ReaderControlChapterProgressCard({
      appScheme: this.appScheme,
      frosted: this.surfaceMaterial('controlPanel').frosted,
      chapterTitle: this.currentFacts().document.chapterTitle,
      titleHeight: this.quickHome.homeMetric('chapterTitleHeight', 34),
      titleLaneHeight: this.quickHome.chapterTitleLaneHeight(),
      cardHeight: this.quickHome.homeChapterCardHeight(),
      totalChapters: this.currentFacts().document.totalChapters,
      readableChapterPosition: this.currentFacts().document.readableChapterPosition,
      menuOccludesActions: this.topBarOwner.menuVisible() || this.currentFacts().geometry.temporary.layer === 'moreMenu',
      previousEnabled: this.quickHome.canStepChapter(-1),
      nextEnabled: this.quickHome.canStepChapter(1),
      actionScope: this.motion.controlActionScope(),
      chapterActionsCurrent: (scope: string): boolean => this.motion.controlActionScope() === scope &&
        this.quickHome.progressInputEnabled(true) && !this.topBarOwner.menuVisible() &&
        this.currentFacts().geometry.temporary.layer === '',
      bookmarkLaneHeight: this.quickHome.bookmarkLaneHeight(),
      bookmarkWidth: this.quickHome.bookmarkPillWidth(),
      bookmarkHeight: this.quickHome.bookmarkPillHeight(),
      pageBookmarkStatus: this.currentFacts().document.bookmarks.pageStatus,
      pageBookmarkEnabled: this.currentFacts().document.bookmarks.pageEnabled,
      bookmarkInputEnabled: this.currentFacts().document.bookmarks.pageEnabled,
      quickOrModulePress: $quickOrModulePress,
      pageBookmarkFill: $pageBookmarkFill,
      pageBookmarkTuck: $pageBookmarkTuck,
      sessionFontScale: this.currentFacts().geometry.fontScale,
      reduceMotion: this.currentFacts().geometry.reduceMotion,
      progressPercent: this.quickHome.effectiveProgressPercent(),
      progressLabelWidth: this.quickHome.homeMetric('percentWidth', 26.23),
      progressLaneHeight: this.quickHome.progressLaneHeight(),
      progressInputRevision: this.quickHomePaint.progressInputRevision,
      onPreviousChapter: (): void => {
        if (this.quickHome.progressInputEnabled() && this.quickHome.canStepChapter(-1)) {
          this.onIntent({ kind: 'inputActivity' });
          this.onIntent({ kind: 'previousChapter' });
        }
      },
      onNextChapter: (): void => {
        if (this.quickHome.progressInputEnabled() && this.quickHome.canStepChapter(1)) {
          this.onIntent({ kind: 'inputActivity' });
          this.onIntent({ kind: 'nextChapter' });
        }
      },
      onBookmarkPress: (event: TouchEvent): void => this.observeQuickOrModulePress(
        event,
        'bookmark',
        this.currentFacts().document.bookmarks.pageEnabled && this.quickHome.progressInputEnabled(true),
      ),
      bookmarkClickHandler: (_scope: string): (() => void) => this.motion.controlActionHandler((): void => {
        if (this.currentFacts().document.bookmarks.pageEnabled && this.quickHome.progressInputEnabled()) {
          this.onIntent({ kind: 'togglePageBookmark' });
        }
      }),
      progressChangeHandler: (revision: number): ((value: number, mode: SliderChangeMode) => void) =>
        this.quickHome.progressChangeHandler(revision),
    });
  }

  @Builder
  private moduleNavBar() {
    ReaderControlModuleNavigation({
      appScheme: this.appScheme,
      frosted: this.surfaceMaterial('controlPanel').frosted,
      activeModule: this.motion.activeNavigationModule(),
      navHeight: this.currentFacts().geometry.layout.contentBudget?.navigationHeightVp ?? this.motion.nativeGeometry().moduleNavH,
      labelHeight: 13.889 * Math.max(1, this.currentFacts().geometry.fontScale),
      hasMeasuredProfile: true,
      ttsUnavailable: this.currentFacts().playback.speech.state.status === 'unavailable',
      reduceMotion: this.currentFacts().geometry.reduceMotion,
      actionEnabled: true,
      actionScope: this.motion.controlActionScope(),
      moduleClickHandler: (module: ReaderControlNavigationModule, _scope: string): (() => void) =>
        this.motion.controlActionHandler((): void => {
          if (this.motion.navigationInputEnabled()) void this.motion.activateModule(module);
        }),
    });
  }
}
