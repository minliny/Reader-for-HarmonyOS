import type { UIContext } from '@ohos.arkui.UIContext';
import curves from '@ohos.curves';
import { readerControlAlignment, type ReaderControlAlignment } from '../../../common/reading/ReaderControlPlacement';
import type { ReaderHoldingHand } from '../../../common/ReaderHoldingHand';
import { READER_CONTROL_DISMISS_MS, READER_CONTROL_EXPAND_MS, READER_CONTROL_LAYER_SWITCH_MS,
  READER_CONTROL_MODULE_SWITCH_MS, READER_CONTROL_OPEN_MS, READER_SHEET_CLOSE_MS, READER_SHEET_OPEN_MS }
  from '../../../ui/foundation/ProductMotionTiming';
import { readerControlKeyboardVisible } from '../../../ui/foundation/ReaderKeyboardBack';
import { readerMotionValueDurationMs } from '../../../ui/foundation/ReaderMotionDurationPolicy';
import { readerMotionReducedFadeParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { ReaderRectVp } from '../../../ui/foundation/ReaderWindowMetrics';
import { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import type { ReaderModalScrimModifier } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { subscribeReaderHoldingHand } from '../application/ReadingPlatformBridge';
import {
  copyReaderControlSessionState,
  createReaderControlSessionState,
  readerControlContentLocation,
  readerControlIsDirectSheet,
  readerControlNativeMotionMode,
  readerControlSessionStateEquals,
  readerControlTargetLocation,
  sampleReaderControlSession,
  setReaderControlDirectoryTab,
  setReaderControlHostPage,
  settleReaderControlSession,
  type ReaderControlHostTiming,
  type ReaderControlIntent,
  type ReaderControlIntentResult,
  type ReaderControlLaunchSource,
  type ReaderControlLocation,
  type ReaderControlNativeMotionMode,
  type ReaderControlPage,
  type ReaderControlPanelFacts,
  type ReaderControlSessionState,
  type ReaderControlTemporaryInputKind,
} from '../presentation/ReaderControlState';
import {
  READER_CONTROL_MR1_DOCK_TRANSLATE_Y,
  READER_CONTROL_MR1_TOP_BAR_TRANSLATE_Y,
  ReaderControlMotionFrameCache,
  ReaderControlPanelLayoutGeometry,
  readerControlMotionBounds,
  sampleReaderControlMotionComposition,
  type ReaderControlBackdropRect,
  type ReaderControlMotionBounds,
  type ReaderControlMotionFrame,
} from './ReaderControlLayout';
import type { ReaderControlNavigationModule } from './ReaderControlModuleNavigation';
import type { ReaderControlLayoutSnapshot } from './ReaderLayoutGeometry';
import {
  readerSessionMorphActorId, ReaderSessionMorphSourceMeasurement, type ReaderSessionMorphSourceKind,
} from './ReaderSessionMorphState';

export interface ReaderControlPanelRuntimeEnvironment {
  readonly facts: () => ReaderControlPanelFacts;
  readonly paint: () => ReaderControlPanelMotionPaint;
  readonly context: () => UIContext;
  readonly usesNativeDirectSheet: () => boolean;
  readonly linkedSession: () => ReaderControlSessionState;
  readonly publishSession: (session: ReaderControlSessionState) => void;
  readonly intent: (intent: ReaderControlIntent) => ReaderControlIntentResult;
  readonly hasIntent: () => boolean;
  readonly editingOffset: () => number;
  readonly setEditingOffset: (offset: number) => void;
  readonly directSheetEditingOffset?: () => number;
  readonly setDirectSheetEditingOffset?: (offset: number) => void;
  readonly alignmentPreference: () => string;
  readonly foreground: () => boolean;
  readonly holdsPlacement: () => boolean;
  readonly syncProgress: () => void;
  readonly admitInitialBookmark: () => void;
  readonly canStepChapter: (direction: number) => boolean;
  readonly topBarMenuVisible: () => boolean;
  readonly dismissTopBarMenu: () => void;
  readonly topBarRectangle: () => ReaderControlBackdropRect;
}

@Observed
export class ReaderControlPanelMotionPaint {
  @Track visualSession: ReaderControlSessionState = createReaderControlSessionState();
  @Track dockAlignment: ReaderControlAlignment = 'center';
  @Track visualExpansionProgress: number = 0;
  @Track visualVisibilityProgress: number = 0;
  @Track controlActorsRetained: boolean = false;
  @Track visualHeldPointerId: number = -1;
  @Track contentMotionProgress: number = 0;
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

function isDirectSheetLocation(location: ReaderControlLocation): boolean {
  return location.level === 'secondary' && readerControlIsDirectSheet(location.module);
}

export class ReaderControlPanelRuntimeHost {
  private readonly host: ReaderControlPanelRuntimeEnvironment;
  private readonly placementPointers: Set<number> = new Set();
  private gripRequested: boolean = false;
  private holdingHand: ReaderHoldingHand = undefined;
  private unbindHoldingHand: (() => void) | undefined = undefined;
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
  private readonly dockRect: ReaderControlBackdropRect = { x: 0, y: 0, width: 0, height: 0, borderRadius: 24 };
  private dockMeasured: boolean = false;
  private readonly backdropRegions: ReaderControlBackdropRect[] = [
    this.dockRect,
    { x: 0, y: 0, width: 0, height: 0, borderRadius: 24 },
  ];
  private readonly controlMotionCurve = curves.cubicBezierCurve(0.2, 0, 0, 1);
  private nativeMotionGeneration: number = 0;
  private nativeMotionMode: ReaderControlNativeMotionMode | '' = '';
  private nativeMotionTimer: number = -1;
  private readonly launchFrameCache: ReaderControlMotionFrameCache = new ReaderControlMotionFrameCache();
  private capturedLaunchGeneration: number = 0;
  private launchSourceVisibleGeneration: number = 0;
  private launchSourceVisibleKind: ReaderSessionMorphSourceKind | undefined = undefined;
  private launchSourceReadyGeneration: number = 0;
  private sessionMorphMeasurementRevision: number = 0;
  private fallbackDirectSheetEditingOffset: number = 0;

  readonly layoutGeometry: ReaderControlPanelLayoutGeometry;

  constructor(host: ReaderControlPanelRuntimeEnvironment) {
    this.host = host;
    this.layoutGeometry = new ReaderControlPanelLayoutGeometry({
      layout: (): ReaderControlLayoutSnapshot => this.host.facts().geometry.layout,
      visualVisibilityProgress: (): number => this.host.paint().visualVisibilityProgress,
      visualExpansionProgress: (): number => this.host.paint().visualExpansionProgress,
      visualDirectSheet: (): boolean => this.host.paint().visualDirectSheet,
      controlPresented: (): boolean => this.host.paint().controlPresented,
      directSheetEnabled: (): boolean => this.host.facts().geometry.directSheet,
      reduceMotion: (): boolean => this.host.facts().geometry.reduceMotion,
      dockAlignment: (): ReaderControlAlignment => this.host.paint().dockAlignment,
      directSheetTranslateY: (): number => this.host.paint().directSheetTranslateY,
      dockTranslateY: (): number => this.host.paint().dockTranslateY,
      editingOffset: (): number => this.host.editingOffset(),
      directSheetEditingOffset: (): number => this.readDirectSheetEditingOffset(),
      contentLocation: (): ReaderControlLocation => this.contentLocation(),
      baseContentLocation: (): ReaderControlLocation => this.baseContentLocation(),
      rootScreenX: (): number => this.rootScreenX,
      rootScreenY: (): number => this.rootScreenY,
      nativeMotionActive: (): boolean => this.nativeMotionMode !== '',
      launchActive: (): boolean => this.launchActive(),
      launchFrame: (): ReaderControlMotionFrame => this.sampleLaunchFrame(),
    });
  }

  private launchActive(): boolean {
    const launch = this.host.facts().launch;
    return launch.sample !== undefined && (launch.ownsControls || launch.recovering);
  }

  private launchBounds(): ReaderControlMotionBounds {
    const layout = this.host.facts().geometry.layout;
    const dockWidth = layout.dockWidth > 0 ? layout.dockWidth : layout.fullPanelWidth;
    return readerControlMotionBounds(dockWidth, this.layoutGeometry.controlPanelHeight(),
      layout.dockBottomGap, this.layoutGeometry.controlQuickHeight(), layout.contentBudget);
  }

  private sampleLaunchFrame(): ReaderControlMotionFrame {
    const bounds = this.launchBounds();
    const island = this.host.facts().geometry.fixedIsland ? 'module' : 'legacy';
    const frame = this.launchFrameCache.sample(
      1,
      this.host.paint().contentMotionProgress,
      bounds.width,
      bounds.fullHeight,
      bounds.bottomGap,
      bounds.quickHeight,
      bounds.contentBudget,
      island,
      this.host.facts().geometry.reduceMotion,
    );
    const remainder = this.host.facts().launch.recovering ? 1 - this.host.paint().visualVisibilityProgress : 1;
    frame.topBar.translateY = this.host.facts().geometry.reduceMotion ? 0 : this.host.facts().launch.topBarOffsetY * remainder;
    frame.dock.translateY = this.host.facts().geometry.reduceMotion ? 0 : this.host.facts().launch.dockOffsetY * remainder;
    return frame;
  }

  private syncLaunchChromeOffset(): void {
    const paint = this.host.paint();
    if (this.nativeMotionMode !== '') return;
    if (this.launchActive() && !this.host.facts().launch.recovering) {
      const frame = this.sampleLaunchFrame();
      if (paint.topBarTranslateY !== frame.topBar.translateY) paint.topBarTranslateY = frame.topBar.translateY;
      if (paint.dockTranslateY !== frame.dock.translateY) paint.dockTranslateY = frame.dock.translateY;
      return;
    }
    if (paint.visualVisibilityProgress > 0) {
      if (paint.topBarTranslateY !== 0) paint.topBarTranslateY = 0;
      if (paint.dockTranslateY !== 0) paint.dockTranslateY = 0;
    }
  }

  mounted(): boolean { return this.runtimeMounted; }
  mountGeneration(): number { return this.runtimeLifecycle; }
  visualState(): ReaderControlSessionState { return this.host.paint().visualSession; }
  editingVisibility(): ReaderEditingVisibility { return this.editingHost; }

  mount(): void {
    this.runtimeMounted = true;
    this.runtimeLifecycle += 1;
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
    this.editingHost.unmount();
    this.placementPointers.clear();
    this.temporaryInputKind = '';
    this.temporaryInputScope = '';
    this.endInlineEditing = undefined;
    this.launchSourceVisibleGeneration = 0;
    this.launchSourceVisibleKind = undefined;
    this.launchSourceReadyGeneration = 0;
    this.capturedLaunchGeneration = 0;
  }

  private hostTiming(): ReaderControlHostTiming {
    const reduce = this.host.facts().geometry.reduceMotion;
    const direct = this.host.facts().geometry.directSheet;
    return {
      showDurationMs: readerMotionValueDurationMs(READER_CONTROL_OPEN_MS, reduce),
      dismissDurationMs: readerMotionValueDurationMs(READER_CONTROL_DISMISS_MS, reduce),
      morphDurationMs: readerMotionValueDurationMs(READER_CONTROL_EXPAND_MS, reduce),
      navigateDurationMs: readerMotionValueDurationMs(READER_CONTROL_MODULE_SWITCH_MS, reduce),
      layerDurationMs: readerMotionValueDurationMs(READER_CONTROL_LAYER_SWITCH_MS, reduce),
      directSheetDurationMs: direct ? readerMotionValueDurationMs(READER_SHEET_OPEN_MS, reduce) : undefined,
      directSheetCloseDurationMs: direct ? readerMotionValueDurationMs(READER_SHEET_CLOSE_MS, reduce) : undefined,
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
      this.syncSettledVisualState(next);
      return;
    }

    const target = readerControlTargetLocation(next);
    const nativeSheetExit = (target.level === 'hidden' || target.level === 'home') &&
      isDirectSheetLocation(transition.fromLocation) && this.host.usesNativeDirectSheet();
    if (nativeSheetExit) {
      // The mounted bindSheet owns this exit. An animateTo here flushes the
      // newly committed reading surface together with the retiring controls.
      this.cancelNativeMotion();
      const generation = this.nativeMotionGeneration;
      const settled = settleReaderControlSession(next);
      this.syncSettledVisualState(settled, true);
      // The owner suppresses reverse Link writes while applying its request.
      void Promise.resolve().then((): void => {
        if (!this.runtimeMounted || generation !== this.nativeMotionGeneration) return;
        this.publishSettledSession(settled);
      });
      return;
    }
    const direct = this.host.facts().geometry.directSheet;
    const targetDirect = direct && isDirectSheetLocation(target);
    const mode = readerControlNativeMotionMode(
      transition.kind, this.host.facts().geometry.fixedIsland, targetDirect,
      targetDirect || (direct && isDirectSheetLocation(transition.fromLocation)), next.heldPointerId, false,
    );
    this.runNativeMotion(mode, next, target);
  }

  private publishSettledSession(settled: ReaderControlSessionState): void {
    if (!readerControlSessionStateEquals(this.host.linkedSession(), settled)) this.host.publishSession(settled);
    this.host.intent({ kind: 'visualSessionChange', state: settled });
  }

  private syncSettledVisualState(settled: ReaderControlSessionState, nativeSheetExit: boolean = false): void {
    const paint = this.host.paint();
    const visual = sampleReaderControlSession(settled);
    this.rememberVisibleContentLocation(settled);
    paint.visualSession = settled;
    paint.visualExpansionProgress = visual.expansionProgress;
    paint.visualVisibilityProgress = visual.visibilityProgress;
    paint.visualHeldPointerId = settled.heldPointerId;
    paint.controlPresented = visual.visibilityProgress > 0 || this.launchActive();
    this.updateModuleMotion(settled, nativeSheetExit);
    this.paintChrome(visual.visibilityProgress > 0, this.host.facts().geometry.reduceMotion && !nativeSheetExit);
    this.syncLaunchChromeOffset();
    if (!this.layoutGeometry.directSheetVisible() && this.readDirectSheetEditingOffset() !== 0) {
      this.writeDirectSheetEditingOffset(0);
    }
    this.syncDirectSheetPose(nativeSheetExit);
    this.publishContentFrame(this.layoutGeometry.frame());
    this.publishDockBounds(paint.dockTranslateY);
    this.confirmLaunchSourceReady();
  }

  private nativeMotionActive(generation: number): boolean {
    return this.nativeMotionMode !== '' && this.nativeMotionGeneration === generation;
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

  private runNativeMotion(mode: ReaderControlNativeMotionMode, session: ReaderControlSessionState,
    target: ReaderControlLocation): void {
    this.cancelNativeMotion();
    this.nativeMotionMode = mode;
    const generation = this.nativeMotionGeneration;
    const paint = this.host.paint();
    const transition = session.transition;
    if (transition === undefined) return;
    const duration = Math.max(0, transition.durationMs);
    const reduce = this.host.facts().geometry.reduceMotion;

    paint.visualHeldPointerId = session.heldPointerId;
    paint.controlPresented = true;
    paint.visibilityAnimating = mode === 'visibility';

    if (mode === 'visibility') {
      const opening = transition.to.visibilityProgress > 0;
      const location = opening ? target : readerControlContentLocation(session);
      const direct = this.host.facts().geometry.directSheet && isDirectSheetLocation(location);
      paint.visualDirectSheet = direct;
      paint.directSheetClosing = false;
      paint.visualExpansionProgress = transition.to.expansionProgress;
      paint.visualVisibilityProgress = opening ? 1 : 0;
      this.clearModuleMotion();
      paint.directSheetTranslateX = 0;
      paint.directSheetTranslateY = 0;
      if (!direct) {
        paint.directSheetOpacity = 0;
        paint.directSheetScrimOpacity = 0;
      }
      this.startNativeAnimate(generation, duration, session, (): void => {
        this.paintChrome(opening, reduce);
        if (direct) this.paintSheet(false, 0, opening ? 1 : 0, opening ? 1 : 0);
      });
    } else if (mode === 'directSheet') {
      const fromDirect = isDirectSheetLocation(transition.fromLocation);
      const toDirect = isDirectSheetLocation(target);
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
      this.startNativeAnimate(generation, duration, session, (): void => {
        this.paintSheet(expanded, closing ? offscreen : 0, closing && reduce ? 0 : 1, closing ? 0 : 1);
      });
    } else {
      const morph = mode === 'morph';
      const navigate = transition.kind === 'navigate';
      paint.visualVisibilityProgress = 1;
      this.paintChrome(true, reduce);
      if (!morph) paint.visualExpansionProgress = transition.to.expansionProgress;
      if (!morph || navigate) this.updateModuleMotion(session);
      this.startNativeAnimate(generation, duration, session, (): void => {
        if (morph) paint.visualExpansionProgress = transition.to.expansionProgress;
        this.clearModuleMotion();
        if (morph) this.publishContentFrame(this.layoutGeometry.layoutFrame());
      });
    }

    this.host.syncProgress();
    if (this.nativeMotionActive(generation)) {
      this.publishContentFrame(this.layoutGeometry.layoutFrame());
      this.host.intent({ kind: 'visualSessionChange', state: session });
      this.publishDockBounds(0);
    }
    this.confirmLaunchSourceReady();
  }

  private startNativeAnimate(
    generation: number,
    duration: number,
    session: ReaderControlSessionState,
    apply: () => void,
  ): void {
    let finished = false;
    const finish = (): void => {
      if (finished || !this.runtimeMounted || this.nativeMotionGeneration !== generation) return;
      finished = true;
      if (this.nativeMotionTimer >= 0) {
        clearTimeout(this.nativeMotionTimer);
        this.nativeMotionTimer = -1;
      }
      this.nativeMotionMode = '';
      this.host.paint().visibilityAnimating = false;
      const settled = settleReaderControlSession(session);
      this.syncSettledVisualState(settled);
      this.publishSettledSession(settled);
    };
    const reduce = this.host.facts().geometry.reduceMotion;
    if (duration <= 0) {
      apply();
      finish();
      return;
    }
    if (reduce) {
      // Reduced motion settles session state synchronously (no onFinish
      // dependency); opacity-only changes fade over the shared 120ms
      // reduced-fade clock inside paintChrome/paintSheet/updateModuleMotion
      // instead of hard-cutting at 0ms.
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
    if (!finished && this.nativeMotionGeneration === generation) {
      this.nativeMotionTimer = setTimeout(finish, duration + 64);
    }
  }

  private paintChrome(open: boolean, reduce: boolean): void {
    const paint = this.host.paint();
    const topBarOpacity = open ? 1 : 0;
    const dockOpacity = open ? 1 : 0;
    paint.topBarTranslateY = open || reduce ? 0 : READER_CONTROL_MR1_TOP_BAR_TRANSLATE_Y;
    paint.dockTranslateY = open || reduce ? 0 : READER_CONTROL_MR1_DOCK_TRANSLATE_Y;
    if (reduce && (paint.topBarOpacity !== topBarOpacity || paint.dockOpacity !== dockOpacity)) {
      this.host.context().animateTo(readerMotionReducedFadeParam(), (): void => {
        paint.topBarOpacity = topBarOpacity;
        paint.dockOpacity = dockOpacity;
      });
      return;
    }
    paint.topBarOpacity = topBarOpacity;
    paint.dockOpacity = dockOpacity;
  }

  private paintSheet(expanded: boolean, offset: number, sheetOpacity: number, scrimOpacity: number,
    skipReducedFade: boolean = false): void {
    const paint = this.host.paint();
    paint.directSheetTranslateX = expanded ? offset : 0;
    paint.directSheetTranslateY = expanded ? 0 : offset;
    const reduce = this.host.facts().geometry.reduceMotion && !skipReducedFade;
    if (reduce && (paint.directSheetOpacity !== sheetOpacity || paint.directSheetScrimOpacity !== scrimOpacity)) {
      this.host.context().animateTo(readerMotionReducedFadeParam(), (): void => {
        paint.directSheetOpacity = sheetOpacity;
        paint.directSheetScrimOpacity = scrimOpacity;
      });
      return;
    }
    paint.directSheetOpacity = sheetOpacity;
    paint.directSheetScrimOpacity = scrimOpacity;
  }

  private readDirectSheetEditingOffset(): number {
    return this.host.directSheetEditingOffset !== undefined
      ? this.host.directSheetEditingOffset()
      : this.fallbackDirectSheetEditingOffset;
  }

  private writeDirectSheetEditingOffset(offset: number): void {
    if (this.host.setDirectSheetEditingOffset !== undefined) {
      this.host.setDirectSheetEditingOffset(offset);
    } else {
      this.fallbackDirectSheetEditingOffset = offset;
    }
  }

  private computeDirectSheetOffset(): number {
    const layout = this.host.facts().geometry.layout;
    if (layout.isExpanded()) {
      return this.host.paint().dockAlignment === 'left'
        ? -(this.layoutGeometry.directSheetLeft() + layout.fullPanelWidth)
        : Math.max(0, layout.viewportWidth - this.layoutGeometry.directSheetLeft());
    }
    return this.layoutGeometry.directSheetHeight() + this.layoutGeometry.directSheetBottom() +
      Math.abs(this.readDirectSheetEditingOffset());
  }

  private syncDirectSheetPose(skipReducedFade: boolean = false): void {
    const reduce = this.host.facts().geometry.reduceMotion;
    const active = this.layoutGeometry.directSheetVisible();
    const expanded = this.host.facts().geometry.layout.isExpanded();
    const visibility = this.host.paint().visualVisibilityProgress;
    if (!active) {
      this.paintSheet(expanded, 0, 0, 0, skipReducedFade);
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

  private moduleIndex(module: string): number {
    if (module === 'autoPage') return 0;
    if (module === 'tts') return 1;
    return module === 'appearance' ? 2 : 3;
  }

  private updateModuleMotion(session: ReaderControlSessionState, nativeSheetExit: boolean = false): void {
    const location = readerControlContentLocation(session);
    const active = `${location.level}:${location.module}`;
    const transition = session.transition;
    const target = readerControlTargetLocation(session);
    const fromDirect = transition !== undefined && isDirectSheetLocation(transition.fromLocation);
    const toDirect = isDirectSheetLocation(target);
    const paint = this.host.paint();
    paint.visualDirectSheet = this.host.facts().geometry.directSheet && (toDirect || fromDirect);
    paint.directSheetClosing = this.host.facts().geometry.directSheet && fromDirect && target.level === 'home';
    const previous = this.modulePaintKey;
    this.modulePaintKey = active;
    if (this.host.facts().geometry.reduceMotion) {
      paint.moduleMotionX = 0;
      paint.moduleMotionY = 0;
      if (fromDirect || toDirect || nativeSheetExit) {
        paint.moduleMotionOpacity = 1;
        return;
      }
      if (previous.length > 0 && previous !== active && location.level !== 'hidden' && !previous.startsWith('hidden:')) {
        paint.moduleMotionOpacity = 0;
        this.host.context().animateTo(readerMotionReducedFadeParam(), (): void => { paint.moduleMotionOpacity = 1; });
        return;
      }
      paint.moduleMotionOpacity = 1;
      return;
    }
    if (transition === undefined || transition.fromLocation.level === 'hidden' || target.level === 'hidden') {
      this.clearModuleMotion();
      return;
    }
    const remainder = Math.max(0, 1 - transition.progress);
    const from = transition.fromLocation;
    const slides = from.level === 'secondary' && target.level === 'secondary' &&
      !fromDirect && !toDirect && from.module !== target.module;
    const fromIndex = this.moduleIndex(from.module);
    const toIndex = this.moduleIndex(target.module);
    const layout = this.host.facts().geometry.layout;
    const panelWidth = layout.dockWidth > 0 ? layout.dockWidth : layout.fullPanelWidth;
    paint.moduleMotionX = slides ? (toIndex < fromIndex ? -1 : 1) * panelWidth * remainder : 0;
    const lift = from.level !== target.level && !fromDirect && !toDirect;
    paint.moduleMotionY = lift ? (target.level === 'home' ? -14 : 14) * remainder : 0;
    paint.moduleMotionOpacity = lift ? 1 - remainder * 0.24 : 1;
  }

  private publishContentFrame(frame: ReaderControlMotionFrame): void {
    const paint = this.host.paint();
    if (paint.contentMotionProgress !== frame.progress) paint.contentMotionProgress = frame.progress;
  }

  private publishDockBounds(translateY: number): void {
    const bounds = this.layoutGeometry.dockBounds(translateY);
    this.dockRect.x = bounds.x;
    this.dockRect.y = bounds.y;
    this.dockRect.width = bounds.width;
    this.dockRect.height = bounds.height;
    this.reportBackdropRegions();
  }

  private rememberVisibleContentLocation(state: ReaderControlSessionState): void {
    const location = readerControlContentLocation(state);
    if (location.level === 'hidden') return;
    const paint = this.host.paint();
    paint.lastVisibleContentLocation = location;
    const isDirect = this.host.facts().geometry.directSheet && isDirectSheetLocation(location);
    if (!isDirect) {
      paint.lastBaseContentLocation = location;
    }
  }

  onLayoutChanged(): void {
    this.refreshDockPlacement();
    this.syncDirectSheetPose();
    this.publishDockBounds(this.host.paint().dockTranslateY);
  }

  onLaunchSampleChanged(): void {
    this.refreshDockPlacement();
    this.syncLaunchChromeOffset();
    this.publishDockBounds(this.host.paint().dockTranslateY);
    const sample = this.host.facts().launch.sample;
    if (sample === undefined) {
      this.launchSourceVisibleGeneration = 0;
      this.launchSourceVisibleKind = undefined;
      this.launchSourceReadyGeneration = 0;
      this.capturedLaunchGeneration = 0;
      return;
    }
    const generation = this.host.facts().launch.generation;
    if (this.capturedLaunchGeneration === generation) return;
    this.capturedLaunchGeneration = generation;
    const endpoint = sampleReaderControlMotionComposition(
      { visibilityProgress: 1, expansionProgress: this.host.paint().contentMotionProgress }, this.launchBounds(),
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
    };
    this.host.intent({ kind: 'launchSource', source: launchSource });
  }

  onLaunchSourceVisible(kind: ReaderSessionMorphSourceKind): void {
    const launch = this.host.facts().launch;
    if (launch.generation <= 0 || !launch.recovering || launch.sourceKind !== kind) return;
    this.launchSourceVisibleGeneration = launch.generation;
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
    const frame = this.layoutGeometry.baseLayoutFrame();
    this.host.intent({
      kind: 'sessionLaunchShellMeasured',
      topExit: layout.topBarTop + layout.topBarHeight,
      dockExit: layout.viewportHeight - this.layoutGeometry.basePresentedDockTop() - frame.shell.y,
    });
    const localLeft = left - this.rootScreenX;
    const localTop = top - this.rootScreenY;
    const clipLeft = this.layoutGeometry.baseDockLeft() + frame.content.x;
    const clipTop = this.layoutGeometry.basePresentedDockTop() + frame.content.y + frame.dock.translateY;
    const visibleLeft = Math.max(0, clipLeft - localLeft);
    const visibleTop = Math.max(0, clipTop - localTop);
    const visibleRight = Math.min(width, clipLeft + frame.content.width - localLeft);
    const visibleBottom = Math.min(height, clipTop + frame.content.height - localTop);
    if (visibleRight <= visibleLeft || visibleBottom <= visibleTop) return;
    this.sessionMorphMeasurementRevision += 1;
    const cornerRadius = this.host.facts().geometry.fixedIsland || kind === 'quickAutoPage'
      ? 16 : kind === 'fullTtsPlayback' ? 14 : 8;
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
    if (launch.sample === undefined || launch.generation <= 0 || !launch.recovering ||
      launch.sourceKind === undefined || this.launchSourceReadyGeneration === launch.generation) return;
    if (this.launchSourceVisibleGeneration === launch.generation && this.launchSourceVisibleKind === launch.sourceKind) {
      this.launchSourceReadyGeneration = launch.generation;
      this.host.intent({
        kind: 'launchSourceReady',
        generation: launch.generation,
        actorId: readerSessionMorphActorId(launch.sourceKind),
      });
    }
  }

  onRuntimeEnabledChanged(): void {
    if (!this.host.facts().geometry.inputEnabled) this.retireTemporaryInput();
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
    if (!readerControlKeyboardVisible(readerWindowMetrics())) {
      let changed = false;
      if (this.host.editingOffset() !== 0) {
        this.host.setEditingOffset(0);
        changed = true;
      }
      if (this.readDirectSheetEditingOffset() !== 0) {
        this.writeDirectSheetEditingOffset(0);
        changed = true;
      }
      if (changed) this.publishDockBounds(this.host.paint().dockTranslateY);
    }
    this.editingHost.refresh();
  }

  private mountEditingHost(): void {
    this.editingHost.mount({
      current: (): boolean => this.runtimeMounted && this.host.facts().geometry.inputEnabled &&
        !this.host.facts().geometry.obscured && this.layoutGeometry.frame().visibility > 0,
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
        const nextOffset = this.layoutGeometry.computeEditingOffset(delta);
        if (this.layoutGeometry.directSheetVisible()) this.writeDirectSheetEditingOffset(nextOffset);
        else this.host.setEditingOffset(nextOffset);
        this.publishDockBounds(this.host.paint().dockTranslateY);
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
  }

  reportBackdropRegions(): void {
    const topBarRect = this.host.topBarRectangle();
    this.backdropRegions[1].x = topBarRect.x;
    this.backdropRegions[1].y = topBarRect.y;
    this.backdropRegions[1].width = topBarRect.width;
    this.backdropRegions[1].height = topBarRect.height;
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

  private setDockAlignment(next: ReaderControlAlignment): void {
    const paint = this.host.paint();
    if (paint.dockAlignment === next) return;
    paint.dockAlignment = next;
    this.publishDockBounds(paint.dockTranslateY);
  }

  refreshDockPlacement(): void {
    const preference = this.host.alignmentPreference();
    if (preference !== 'auto') {
      this.unbindHoldingGrip();
      this.setDockAlignment(readerControlAlignment(preference));
      return;
    }
    const wantGrip = this.runtimeMounted && this.host.foreground() && this.host.facts().geometry.layout.isExpanded() &&
      this.host.paint().visualVisibilityProgress > 0 && !this.host.holdsPlacement() && this.placementPointers.size === 0;
    if (wantGrip && !this.gripRequested) {
      this.gripRequested = true;
      this.unbindHoldingHand = subscribeReaderHoldingHand((hand: ReaderHoldingHand): void => {
        if (!this.runtimeMounted || !this.gripRequested) return;
        this.holdingHand = hand;
        this.setDockAlignment(readerControlAlignment(this.holdingHand));
      });
    } else if (!wantGrip && this.gripRequested) {
      this.unbindHoldingGrip();
    }
    if (!this.gripRequested && this.holdingHand === undefined) {
      this.setDockAlignment('center');
    }
  }

  private unbindHoldingGrip(): void {
    this.gripRequested = false;
    if (this.unbindHoldingHand !== undefined) {
      this.unbindHoldingHand();
      this.unbindHoldingHand = undefined;
    }
  }

  contentLocation(): ReaderControlLocation {
    const loc = readerControlContentLocation(this.host.paint().visualSession);
    return loc.level === 'hidden' ? this.host.paint().lastVisibleContentLocation : loc;
  }

  baseContentLocation(): ReaderControlLocation {
    const loc = readerControlContentLocation(this.host.paint().visualSession);
    if (loc.level === 'hidden') return this.host.paint().lastBaseContentLocation;
    const isDirect = this.host.facts().geometry.directSheet && isDirectSheetLocation(loc);
    return isDirect ? this.host.paint().lastBaseContentLocation : loc;
  }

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
    if (this.layoutGeometry.directSheetVisible()) {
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

  navigationInputEnabled(): boolean {
    return this.controlActionInputEnabled() && !this.layoutGeometry.directSheetVisible() &&
      !this.host.topBarMenuVisible() && !this.hasCurrentModalInput();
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

interface ReaderControlPanelScrimProps {
  direct: boolean;
  opacity: number;
  modifier: ReaderModalScrimModifier;
  dismiss: () => void;
}

@Builder
export function ReaderControlPanelScrim($$: ReaderControlPanelScrimProps) {
  Stack().width('100%').height('100%').id('reader-control-direct-sheet-scrim')
    .attributeModifier($$.modifier)
    .expandSafeArea([SafeAreaType.SYSTEM, SafeAreaType.CUTOUT],
      [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM, SafeAreaEdge.START, SafeAreaEdge.END])
    .opacity($$.opacity)
    .onTouch((event: TouchEvent): void => event.stopPropagation()).accessibilityLevel('no')
    .zIndex($$.direct ? 3 : 1)
    .onClick($$.dismiss)
}
