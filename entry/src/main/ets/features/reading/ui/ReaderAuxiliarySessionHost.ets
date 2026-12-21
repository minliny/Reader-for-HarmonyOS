import curves from '@ohos.curves';
import type { AnimatorResult } from '@ohos.animator';
import type { UIContext } from '@ohos.arkui.UIContext';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { errorMessageOf } from '../../../common/ErrorMessage';
import { READER_CONTROL_OPEN_MS } from '../../../ui/foundation/ProductMotionTiming';
import { readerMotionValueDurationMs } from '../../../ui/foundation/ReaderMotionDurationPolicy';
import { readerMotionAnimateParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { readerBeginTransition, readerTransitionsEnabled } from '../../../ui/foundation/ReaderTransitionSignals';
import { readerTransitionLaunchNodes } from '../../../ui/layout/TransitionInvariantEvaluator';
import {
  ReadingAuxiliaryCapsuleMeasurements,
  type ReadingCapsuleMeasurement,
} from '../application/ReadingAuxiliaryFlowBridge';
import type { ReaderTtsState } from '../application/ReaderTtsState';
import type { ReaderAutoPageStatus } from './ReaderAutoPageState';
import {
  dismissReaderControlSession, readerControlContentLocation, readerControlHostVisible,
  resumeReaderControlSessionTarget,
  type ReaderControlLaunchSource, type ReaderControlLocation, type ReaderControlPage, type ReaderControlSessionState,
} from '../presentation/ReaderControlState';
import { releaseReaderSessionChromeOverlayActive, setReaderSessionChromeOverlayActive } from '../presentation/ReaderPageChromeModel';
import {
  ReaderPageChromeLayoutSnapshot,
  ReaderPageChromeMeasurements,
  resolveReaderPageChromeLayout,
} from './ReaderPageChromeLayout';
import {
  measureReaderSessionCapsule,
  type ReaderSessionCapsuleMetrics,
} from './ReaderSessionCapsule';
import {
  deriveReaderSessionCapsule,
  READER_SESSION_CAPSULE_HEIGHT,
  type ReaderSessionCapsuleSnapshot,
  type ReaderSessionCapsuleState,
  type ReaderSessionCapsuleType,
} from './ReaderSessionCapsuleModel';
import {
  READER_SESSION_SOURCE_TRANSFER_DEADLINE_MS,
  ReaderSessionLaunchController,
  type ReaderSessionLaunchCancelReason,
  type ReaderSessionLaunchIdentity,
  type ReaderSessionLaunchTransaction,
} from './ReaderSessionLaunchController';
import {
  READER_SESSION_LAUNCH_FLIGHT_MS,
  buildReaderSessionLaunchGeometry,
  type ReaderSessionLaunchCurves,
} from './ReaderSessionLaunchPresentation';
import {
  ReaderSessionMorphMeasurements,
  type ReaderSessionLaunchDiagnosticOutcome,
  type ReaderSessionLaunchDiagnosticRecord,
  type ReaderSessionLaunchRejectReason,
  type ReaderSessionMorphSourceKind,
  type ReaderSessionMorphSourceMeasurement,
} from './ReaderSessionMorphState';
import { ReaderUIFrameCallback } from './ReaderUIFrameCallback';
import type { ReaderAuxiliaryInputs } from './ReadingSessionContext';

// Let the dock exit ahead of the source during the initial flight.
const LAUNCH_FLIGHT = curves.cubicBezierCurve(0.3, 0, 0.45, 1);
const LAUNCH_STANDARD = curves.cubicBezierCurve(0.2, 0, 0, 1);
const LAUNCH_EASE_OUT = curves.cubicBezierCurve(0, 0, 0.58, 1);

const READER_SESSION_LAUNCH_CURVES: ReaderSessionLaunchCurves = {
  flight: (progress: number): number => LAUNCH_FLIGHT.interpolate(progress),
  controlsExit: (progress: number): number => LAUNCH_STANDARD.interpolate(progress),
  expand: (progress: number): number => LAUNCH_STANDARD.interpolate(progress),
  easeOut: (progress: number): number => LAUNCH_EASE_OUT.interpolate(progress),
};

/** Launch-state check returned before opening reader controls. */
export interface ReaderControlOpenLaunchPrep {
  readonly intercepted: boolean;
  readonly capsuleOrigin?: ReaderControlLocation;
}

export interface ReaderPlaybackLaunchMotion {
  readonly clearStaticCapsuleOrigin: (type: ReaderSessionCapsuleType) => void;
  readonly prepareControlOpen: (page?: ReaderControlPage) => ReaderControlOpenLaunchPrep;
  readonly rememberCapsuleOriginOnHide: (location: ReaderControlLocation) => void;
  readonly cancel: (reason: ReaderSessionLaunchCancelReason) => void;
  readonly beginSessionCapsuleMorph: (type: ReaderSessionCapsuleType) => boolean;
  readonly acknowledgeAutoPageLaunch: (status: 'playing' | 'paused') => boolean;
  readonly rememberStaticSessionCapsuleOrigin: (type: ReaderSessionCapsuleType, location: ReaderControlLocation) => void;
  readonly onSessionStopped: (type: ReaderSessionCapsuleType) => void;
  readonly syncTtsLaunchState: (status: string) => void;
  readonly waitForLaunchMotion: () => Promise<void>;
}

/** Coordinates session launch animations, capsule measurements, and launch motion blocking. */
export class ReaderAuxiliarySessionHost {
  private readonly ctx: ReaderAuxiliaryInputs;
  private readonly restoreControlPage: (page: ReaderControlPage) => void;
  private readonly hideControl: () => void;
  private readonly onLaunchChromeStateChanged: () => void;
  private readonly capsuleMeasurements: ReadingAuxiliaryCapsuleMeasurements = new ReadingAuxiliaryCapsuleMeasurements();
  private readonly morphMeasurements: ReaderSessionMorphMeasurements = new ReaderSessionMorphMeasurements();
  private launchController: ReaderSessionLaunchController | undefined = undefined;
  private mountEpoch: number = 0;
  private proxyReadyGeneration: number = 0;
  private lastLaunchDiagnostic: ReaderSessionLaunchDiagnosticRecord | undefined = undefined;
  private staticAutoPageOrigin: ReaderControlLocation | undefined = undefined;
  private staticTtsOrigin: ReaderControlLocation | undefined = undefined;
  private flightControlSession: ReaderControlSessionState | undefined = undefined;
  private flightOriginLocation: ReaderControlLocation | undefined = undefined;
  private topExit: number = 0;
  private dockExit: number = 0;
  private launchGeneration: number = 0;
  private handoffControlRestoredGeneration: number = 0;
  private layoutEpoch: number = 0;
  private layoutKey: string = '';
  private frameScheduledGeneration: number = -1;
  private deadlineTimer: number = -1;
  private nativeLaunchTimer: number = -1;
  private exitAnimator: AnimatorResult | undefined = undefined;
  private motionWaiters: (() => void)[] = [];

  constructor(
    ctx: ReaderAuxiliaryInputs,
    restoreControlPage: (page: ReaderControlPage) => void,
    hideControl: () => void,
    onLaunchChromeStateChanged: () => void = (): void => {},
  ) {
    this.ctx = ctx;
    this.restoreControlPage = restoreControlPage;
    this.hideControl = hideControl;
    this.onLaunchChromeStateChanged = onLaunchChromeStateChanged;
  }

  prepareOnMount(): void {
    this.mountEpoch += 1;
    this.morphMeasurements.clear();
    this.proxyReadyGeneration = 0;
    this.launchGeneration = 0;
    this.handoffControlRestoredGeneration = 0;
    this.topExit = 0;
    this.dockExit = 0;
  }

  lastLaunchDiagnosticRecord(): ReaderSessionLaunchDiagnosticRecord | undefined {
    return this.lastLaunchDiagnostic;
  }

  private recordLaunchDiagnostic(
    type: ReaderSessionCapsuleType,
    outcome: ReaderSessionLaunchDiagnosticOutcome,
    generation: number,
    layoutKey: string,
    rejectReason?: ReaderSessionLaunchRejectReason,
    sourceKind?: ReaderSessionMorphSourceKind,
    sourceActorId?: string,
    cancelReason?: string,
  ): void {
    this.lastLaunchDiagnostic = {
      timestampMs: Date.now(),
      type,
      outcome,
      rejectReason,
      cancelReason,
      generation,
      sourceKind,
      sourceActorId,
      layoutKey,
      mountEpoch: this.mountEpoch,
    };
    if (readerTransitionsEnabled()) {
      hilog.info(
        0x5244,
        'Reader',
        'Session launch diagnostic: type=%{public}s outcome=%{public}s reason=%{public}s cancel=%{public}s gen=%{public}d kind=%{public}s actor=%{public}s epoch=%{public}d',
        type,
        outcome,
        rejectReason ?? 'none',
        cancelReason ?? 'none',
        generation,
        sourceKind ?? 'none',
        sourceActorId ?? 'none',
        this.mountEpoch,
      );
    }
  }

  admitControlSource(source: ReaderControlLaunchSource): void {
    this.ctx.renderState.overlay.sessionLaunchControlSource = source;
  }

  shouldShowSessionCapsule(): boolean {
    return !this.ctx.renderState.pageTurn.pageTurnSettlementActive &&
      this.ctx.renderState.session.playbackCapsuleActive() &&
      this.sessionCapsuleType() !== undefined;
  }

  sessionCapsuleType(): ReaderSessionCapsuleType | undefined {
    const autoStatus = this.ctx.renderState.session.autoPageStatus;
    if (autoStatus === 'running' || autoStatus === 'paused') {
      return 'autoPage';
    }
    const ttsStatus = this.ctx.renderState.session.ttsState.status;
    if (ttsStatus === 'playing' || ttsStatus === 'paused' ||
      ttsStatus === 'preparing' || ttsStatus === 'resuming' || ttsStatus === 'interrupted') {
      return 'tts';
    }
    const launch = this.ctx.renderState.overlay.sessionLaunch;
    if (launch !== undefined && launch.ownership === 'stage') {
      return launch.geometry.type;
    }
    return undefined;
  }

  sessionLaunchBusinessStatus(): ReaderSessionCapsuleState {
    if (this.sessionCapsuleType() === undefined && this.ctx.renderState.overlay.sessionLaunch !== undefined) {
      return this.ctx.renderState.overlay.sessionLaunch.businessStatus;
    }
    return this.sessionCapsuleState();
  }

  get sourceAutoStatus(): ReaderAutoPageStatus {
    return this.ctx.renderState.session.autoPageStatus;
  }

  get sourceTtsState(): ReaderTtsState {
    return this.ctx.renderState.session.ttsState;
  }

  sessionCapsuleState(): ReaderSessionCapsuleState {
    const type = this.sessionCapsuleType();
    if (type === 'tts') {
      const status = this.ctx.renderState.session.ttsState.status;
      if (status === 'preparing' || status === 'resuming') return 'preparing';
      return status === 'playing' ? 'playing' : 'paused';
    }
    if (type === 'autoPage') {
      return this.ctx.renderState.session.autoPageStatus === 'running' ? 'playing' : 'paused';
    }
    return 'paused';
  }

  sessionCapsuleCountdown(): number {
    return this.ctx.renderState.session.autoPageRemainingSeconds;
  }

  private deriveCapsuleSnapshot(controlVisible: boolean): ReaderSessionCapsuleSnapshot | undefined {
    if (!this.shouldShowSessionCapsule()) return undefined;
    return deriveReaderSessionCapsule({
      mounted: this.ctx.renderState.published.mounted,
      exitRequested: this.ctx.renderState.published.exiting,
      pageReady: this.ctx.renderState.published.ready,
      controlObscured: this.ctx.route.controlObscured(),
      interactionBlocked: this.ctx.route.interactionBlocked(),
      controlVisible,
      autoPageStatus: this.ctx.renderState.session.autoPageStatus,
      autoPageRemainingSeconds: this.sessionCapsuleCountdown(),
      ttsStatus: this.ctx.renderState.session.ttsState.status,
    });
  }

  presentedSessionCapsule(): ReaderSessionCapsuleSnapshot | undefined {
    return this.deriveCapsuleSnapshot(readerControlHostVisible(this.ctx.renderState.chrome.controlSession));
  }

  private capsuleSnapshotDuringControlClose(): ReaderSessionCapsuleSnapshot | undefined {
    return this.deriveCapsuleSnapshot(false);
  }

  activeSessionCapsuleWidth(): number {
    const type = this.sessionCapsuleType();
    if (type === undefined) return 0;
    const minimum = this.sessionCapsuleMetrics(type).width;
    const measured = this.ctx.renderState.chrome.sessionCapsuleMeasurement;
    return Math.max(measured?.kind === type ? measured.width : 0, minimum);
  }

  activeSessionCapsuleHeight(): number {
    const type = this.sessionCapsuleType();
    if (type === undefined) return 0;
    const minimum = this.sessionCapsuleMetrics(type).targetHeight;
    const measured = this.ctx.renderState.chrome.sessionCapsuleMeasurement;
    return Math.max(measured?.kind === type ? measured.height : 0, minimum);
  }

  sessionCapsuleMetrics(type: ReaderSessionCapsuleType = 'autoPage'): ReaderSessionCapsuleMetrics {
    return measureReaderSessionCapsule(
      this.ctx.route.uiContext(),
      type,
      ReaderWindowCoordinator.metrics().systemFontScale,
    );
  }

  sessionCapsuleLayout(): ReaderPageChromeLayoutSnapshot {
    return this.capsuleLayout(this.activeSessionCapsuleWidth(), this.activeSessionCapsuleHeight());
  }

  private capsuleLayout(width: number, height: number): ReaderPageChromeLayoutSnapshot {
    return resolveReaderPageChromeLayout(
      this.ctx.shared.pageGeometry.sessionLayout(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics()),
      new ReaderPageChromeMeasurements(0, 0, 0, 0, 0, 0, 0, 0, true, width, height),
    );
  }

  sessionCapsuleMeasurementIdentity(type: ReaderSessionCapsuleType): string {
    const generation = type === 'tts'
      ? this.ctx.renderState.session.ttsState.sessionGeneration
      : this.ctx.renderState.session.autoPageRevision;
    return `${this.ctx.route.sourceId()}:${this.ctx.route.bookId()}:${type}:${generation}`;
  }

  onSessionCapsuleMeasured(identity: string, type: ReaderSessionCapsuleType, width: number, height: number): void {
    const accepted = this.capsuleMeasurements.observe(
      type,
      identity,
      width,
      height,
      (id: string, kind: 'autoPage' | 'tts'): boolean => kind === type && id === this.sessionCapsuleMeasurementIdentity(type),
      (): boolean => this.ctx.renderState.pageTurn.pageTurnSettlementActive,
      (): ReadingCapsuleMeasurement | undefined => this.ctx.renderState.chrome.sessionCapsuleMeasurement,
    );
    if (accepted !== undefined) {
      this.ctx.renderState.chrome.sessionCapsuleMeasurement = accepted;
    }
  }

  flushCapsuleMeasurement(): void {
    const type = this.sessionCapsuleType();
    if (type === undefined) return;
    const expected = this.sessionCapsuleMeasurementIdentity(type);
    const accepted = this.capsuleMeasurements.flush(
      (id: string, kind: 'autoPage' | 'tts'): boolean => kind === type && id === expected,
      (): ReadingCapsuleMeasurement | undefined => this.ctx.renderState.chrome.sessionCapsuleMeasurement,
    );
    if (accepted !== undefined) {
      this.ctx.renderState.chrome.sessionCapsuleMeasurement = accepted;
    }
  }

  admitSessionMorphSourceMeasurement(measurement: ReaderSessionMorphSourceMeasurement): void {
    this.morphMeasurements.admit(measurement, (): string => this.sessionLaunchLayoutKey(), this.mountEpoch);
  }

  noteShellExitDistances(topExit: number, dockExit: number): void {
    this.topExit = topExit;
    this.dockExit = dockExit;
  }

  sessionLaunchLayoutKey(): string {
    const signature = this.ctx.shared.pageGeometry.sessionPaginationLayoutSignature(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
    const appearance = this.ctx.renderState.chrome.appearanceSnapshot;
    return `${signature}:${appearance.activeTheme}:${appearance.fontSize}`;
  }

  beginSessionCapsuleMorph(type: ReaderSessionCapsuleType): boolean {
    const currentLayoutKey = this.sessionLaunchLayoutKey();
    const controlSession = this.ctx.renderState.chrome.controlSession;
    if (!readerControlHostVisible(controlSession)) {
      this.recordLaunchDiagnostic(type, 'rejected_precondition', 0, currentLayoutKey, 'control_hidden');
      return false;
    }
    const originLocation = readerControlContentLocation(controlSession);
    if (originLocation.level !== 'secondary' || originLocation.module !== type) {
      this.recordLaunchDiagnostic(type, 'rejected_precondition', 0, currentLayoutKey, 'page_mismatch');
      return false;
    }
    const expectedKind: ReaderSessionMorphSourceKind = type === 'tts' ?
      (originLocation.form === 'full' ? 'fullTtsPlayback' : 'quickTts') :
      (originLocation.form === 'full' ? 'fullAutoPagePlayback' : 'quickAutoPage');
    const source = this.morphMeasurements.current(expectedKind, (): string => currentLayoutKey, this.mountEpoch);
    if (source === undefined) {
      this.recordLaunchDiagnostic(
        type,
        'rejected_precondition',
        0,
        currentLayoutKey,
        'missing_or_stale_measurement',
        expectedKind,
      );
      return false;
    }
    if (this.topExit <= 0 || this.dockExit <= 0) {
      this.recordLaunchDiagnostic(
        type,
        'rejected_precondition',
        0,
        currentLayoutKey,
        'missing_exit_distance',
        expectedKind,
        source.actorId,
      );
      return false;
    }
    const capsule = this.sessionCapsuleMetrics(type);
    const measured = this.ctx.renderState.chrome.sessionCapsuleMeasurement;
    const width = Math.max(measured?.kind === type ? measured.width : 0, capsule.width);
    const target = this.capsuleLayout(width, capsule.targetHeight);
    const geometry = buildReaderSessionLaunchGeometry({
      source,
      fixedIsland: true,
      targetLeft: target.sessionX,
      targetTop: target.sessionY + (capsule.targetHeight - capsule.paintHeight) / 2,
      capsuleWidth: width,
      capsuleHeight: capsule.paintHeight,
      topBarExitDistance: this.topExit,
      dockExitDistance: this.dockExit,
    });
    if (geometry === undefined) {
      this.recordLaunchDiagnostic(
        type,
        'rejected_precondition',
        0,
        currentLayoutKey,
        'invalid_geometry',
        expectedKind,
        source.actorId,
      );
      return false;
    }
    const identity: ReaderSessionLaunchIdentity = {
      lifecycle: this.ctx.renderState.published.lifecycleGeneration,
      bookIdentity: `${this.ctx.route.sourceId()}:${this.ctx.route.bookId()}`,
      moduleVisit: this.ctx.shared.controlDirectory.visitRevision(),
      viewportRevision: ReaderWindowCoordinator.metrics().revision,
      scrollRevision: source.revision,
      layoutRevision: this.layoutEpoch,
      paletteRevision: this.ctx.route.sharedAppearanceRevision(),
      fontRevision: this.ctx.renderState.chrome.appearanceSnapshot.fontSize,
      sourceRevision: source.revision,
      sourceActorId: source.actorId,
    };
    if (this.launchController === undefined) {
      this.launchController = new ReaderSessionLaunchController(READER_SESSION_LAUNCH_CURVES);
    }
    this.clearDeadline();
    this.clearNativeLaunchTimer();
    this.cancelExitAnimator();
    this.launchGeneration += 1;
    this.proxyReadyGeneration = 0;
    this.layoutKey = currentLayoutKey;
    this.flightControlSession = controlSession;
    this.flightOriginLocation = originLocation;
    const tx = this.launchController.begin(
      identity,
      geometry,
      Date.now(),
      this.ctx.route.reduceMotion(),
    );
    if (tx === undefined) {
      this.flightControlSession = undefined;
      this.flightOriginLocation = undefined;
      this.recordLaunchDiagnostic(
        type,
        'rejected_precondition',
        0,
        currentLayoutKey,
        'controller_rejected',
        expectedKind,
        source.actorId,
      );
      return false;
    }
    this.recordLaunchDiagnostic(
      type,
      this.ctx.route.reduceMotion() ? 'reduced_motion' : 'started',
      tx.generation,
      currentLayoutKey,
      undefined,
      expectedKind,
      source.actorId,
    );
    this.resetSessionFooterState();
    this.ctx.renderState.overlay.sessionLaunchFooterCapsuleWidth = geometry.capsuleWidth;
    this.ctx.renderState.overlay.sessionLaunchFooterCapsuleHeight = geometry.capsuleHeight;
    this.ctx.renderState.overlay.sessionLaunchFooterOffset = tx.sample.footerTranslateX;
    this.ctx.renderState.overlay.sessionLaunchFooterOpacity = tx.sample.footerOpacity;
    this.ctx.renderState.overlay.sessionLaunch = tx;
    this.syncLaunchChromeOverlayState();
    this.onLaunchChromeStateChanged();
    if (readerTransitionsEnabled()) {
      readerBeginTransition({
        kind: 'launch',
        action: type,
        subject: 'reader-session-launch',
        scope: 'reader-session-launch',
        nodes: readerTransitionLaunchNodes(source.actorId),
        staticMotion: this.ctx.route.reduceMotion(),
        launchGeometry: this.ctx.route.reduceMotion() ? undefined : {
          source: { x: geometry.sourceLeft, y: geometry.sourceTop, width: geometry.sourceWidth, height: geometry.sourceHeight },
          dot: { x: geometry.dotLeft, y: geometry.targetTop + (geometry.capsuleHeight - READER_SESSION_CAPSULE_HEIGHT) / 2,
            width: READER_SESSION_CAPSULE_HEIGHT, height: READER_SESSION_CAPSULE_HEIGHT },
        },
      });
    }
    this.armSourceTransferDeadline(tx.generation);
    this.scheduleFrame(tx.generation);
    return true;
  }

  waitForLaunchMotion(): Promise<void> {
    if (!this.ctx.renderState.overlay.launchRenderWorkBlocked()) return Promise.resolve();
    return new Promise<void>((resolve): void => {
      this.motionWaiters.push(resolve);
    });
  }

  private resolveMotionWaiters(): void {
    const waiters = this.motionWaiters.splice(0, this.motionWaiters.length);
    for (const resolve of waiters) resolve();
  }

  reconcileLayout(): ReaderSessionLaunchTransaction | undefined {
    const current = this.ctx.renderState.overlay.sessionLaunch;
    if (current === undefined || this.layoutKey === this.sessionLaunchLayoutKey()) return undefined;
    if (current.ownership === 'handoffPending') {
      this.finishHandoff(current.generation);
    } else if (current.ownership === 'stage' && !current.sample.finished) {
      this.cancel('sourceChanged');
    } else {
      const origin = this.flightOriginLocation;
      this.finish(current);
      if (current.ownership === 'stage' && origin !== undefined) {
        this.rememberStaticSessionCapsuleOrigin(current.geometry.type, origin);
      }
    }
    return this.ctx.renderState.overlay.sessionLaunch;
  }

  reduceMotion(): void {
    if (this.launchController === undefined) return;
    const current = this.ctx.renderState.overlay.sessionLaunch;
    if (current?.ownership === 'handoffPending' && this.ctx.route.reduceMotion()) {
      this.finishHandoff(current.generation);
      return;
    }
    const next = this.launchController.setReduceMotion(this.ctx.route.reduceMotion());
    if (next?.ownership === 'stage') {
      this.ctx.renderState.overlay.sessionLaunch = next;
      this.settlePresentedStage(next);
    }
  }

  onReduceMotionChanged(): void {
    this.reduceMotion();
  }

  cancelLaunch(): void {
    this.cancel('stop');
  }

  private finishHandoff(generation: number): void {
    const current = this.ctx.renderState.overlay.sessionLaunch;
    if (current?.generation !== generation || current.ownership !== 'handoffPending') return;
    this.restoreControlAfterHandoff(generation, 0);
    this.finish(current);
  }

  private restoreControlAfterHandoff(generation: number, durationMs: number): void {
    if (generation <= 0 || this.handoffControlRestoredGeneration === generation) return;
    const base = this.flightControlSession ?? this.ctx.renderState.chrome.controlSession;
    const origin = this.flightOriginLocation;
    if (origin === undefined || origin.level !== 'secondary') return;
    this.handoffControlRestoredGeneration = generation;
    const hidden = dismissReaderControlSession(base, 0);
    const restored = resumeReaderControlSessionTarget(hidden, origin, durationMs);
    if (restored.transition !== undefined) {
      restored.transition.kind = 'open';
      restored.transition.intent = 'forward';
    }
    this.ctx.renderState.chrome.controlOpenRevision += 1;
    this.ctx.shared.controlDirectory.request(restored);
    this.restoreControlPage(origin.module === 'tts' ? 'moduleTts' : 'quickAutoPage');
  }

  acknowledgeAutoPageLaunch(status: 'playing' | 'paused'): boolean {
    const launch = this.ctx.renderState.overlay.sessionLaunch;
    if (launch === undefined || launch.geometry.type !== 'autoPage' || launch.ownership !== 'stage' ||
      this.launchController === undefined) return true;
    const ok = this.launchController.acknowledgeBusiness(launch.generation, status);
    const updated = this.launchController.snapshot();
    if (updated !== undefined) this.ctx.renderState.overlay.sessionLaunch = updated;
    return ok;
  }

  syncTtsLaunchState(status: string): void {
    const launch = this.ctx.renderState.overlay.sessionLaunch;
    if (launch === undefined || launch.geometry.type !== 'tts' || launch.ownership !== 'stage' ||
      this.launchController === undefined) return;
    if (status === 'error' || status === 'failed' || status === 'unavailable') {
      this.clearStaticCapsuleOrigin('tts');
      this.cancel('failure');
      return;
    }
    if (status === 'completed' || status === 'stopping' || status === 'idle') {
      this.onSessionStopped('tts');
      return;
    }
    const mapped = status === 'playing' ? 'playing' :
      status === 'paused' || status === 'interrupted' ? 'paused' : undefined;
    if (mapped !== undefined && this.launchController.acknowledgeBusiness(launch.generation, mapped)) {
      const updated = this.launchController.snapshot();
      if (updated !== undefined) this.ctx.renderState.overlay.sessionLaunch = updated;
    }
  }

  cancel(reason: ReaderSessionLaunchCancelReason): void {
    this.clearDeadline();
    this.clearNativeLaunchTimer();
    this.cancelExitAnimator();
    const current = this.ctx.renderState.overlay.sessionLaunch;
    if (current?.ownership !== 'stage' || this.launchController === undefined) {
      this.finish();
      return;
    }
    this.recordLaunchDiagnostic(
      current.geometry.type,
      'interrupted',
      current.generation,
      this.layoutKey,
      undefined,
      current.geometry.kind,
      current.identity.sourceActorId,
      reason,
    );
    if (current.sourceTransfer !== 'presenting') {
      this.resolveMotionWaiters();
      this.finish();
      return;
    }
    const next = this.launchController.cancel(reason);
    this.ctx.renderState.overlay.sessionLaunch = next;
    this.resolveMotionWaiters();
    if (next === undefined || next.ownership === 'released') {
      this.finish(next);
      return;
    }
    this.syncLaunchChromeOverlayState();
    this.onLaunchChromeStateChanged();
    if (next.ownership === 'handoffPending') {
      if (readerTransitionsEnabled()) {
        readerBeginTransition({
          kind: 'launch',
          action: next.geometry.type,
          subject: 'reader-session-launch-handoff',
          scope: 'reader-session-launch-handoff',
          nodes: readerTransitionLaunchNodes(next.identity.sourceActorId),
          launchHandoff: true,
        });
      }
      if (this.layoutKey !== this.sessionLaunchLayoutKey() || this.ctx.route.reduceMotion()) {
        this.finishHandoff(next.generation);
        return;
      }
      const duration = readerMotionValueDurationMs(READER_CONTROL_OPEN_MS, this.ctx.route.reduceMotion());
      this.deadlineTimer = setTimeout((): void => {
        this.deadlineTimer = -1;
        this.finishHandoff(next.generation);
      }, duration + 160);
      this.restoreControlAfterHandoff(next.generation, duration);
    } else {
      this.fadeExit(next.generation, reason === 'stop');
    }
  }

  onLaunchProxyReady(generation: number, width: number, height: number): void {
    const current = this.ctx.renderState.overlay.sessionLaunch;
    if (this.launchController === undefined || generation <= 0 ||
      !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0 ||
      current?.generation !== generation || current.ownership !== 'stage' ||
      current.sourceTransfer !== 'preparingProxy') {
      return;
    }
    this.proxyReadyGeneration = generation;
    const result = this.launchController.confirmSourceTransfer(generation, Date.now(), true, false);
    if (result === 'fallback') {
      this.fallbackSourceTransfer();
      return;
    }
    const next = this.launchController.snapshot();
    if (next !== undefined) {
      this.ctx.renderState.overlay.sessionLaunch = next;
      this.syncLaunchChromeOverlayState();
      this.onLaunchChromeStateChanged();
    }
    this.scheduleFrame(generation);
  }

  onOriginalSourceRetired(generation: number, actorId: string): void {
    const current = this.ctx.renderState.overlay.sessionLaunch;
    if (this.launchController === undefined || current?.generation !== generation ||
      current.ownership !== 'stage' || current.sourceTransfer !== 'retiringSource' ||
      this.proxyReadyGeneration !== generation ||
      actorId.length === 0 || actorId !== current.identity.sourceActorId) {
      return;
    }
    const result = this.launchController.confirmSourceTransfer(generation, Date.now(), true, true);
    if (result === 'fallback') {
      this.fallbackSourceTransfer();
      return;
    }
    if (result !== 'present') return;
    this.clearDeadline();
    const next = this.launchController.snapshot();
    if (next !== undefined) {
      this.ctx.renderState.overlay.sessionLaunch = next;
      if (next.sourceTransfer === 'presenting') {
        this.settlePresentedStage(next);
      } else {
        this.syncLaunchChromeOverlayState();
      }
      this.scheduleFrame(generation);
    }
  }

  onSourceReady(generation: number, actorId: string): void {
    const current = this.ctx.renderState.overlay.sessionLaunch;
    if (this.launchController === undefined || current?.generation !== generation ||
      current.ownership !== 'handoffPending' ||
      actorId.length === 0 || actorId !== current.identity.sourceActorId) {
      return;
    }
    this.clearDeadline();
    if (!this.launchController.confirmHandoffReady(generation)) return;
    const next = this.launchController.snapshot();
    if (next !== undefined) this.ctx.renderState.overlay.sessionLaunch = next;
    this.fadeExit(generation);
  }

  rememberBackgroundCapsuleOrigin(): void {
    const launch = this.ctx.renderState.overlay.sessionLaunch;
    if (launch?.ownership === 'stage' && this.flightOriginLocation !== undefined &&
      this.capsuleSnapshotDuringControlClose()?.type === launch.geometry.type) {
      this.rememberStaticSessionCapsuleOrigin(launch.geometry.type, this.flightOriginLocation);
    }
  }

  rememberStaticSessionCapsuleOrigin(type: ReaderSessionCapsuleType, location: ReaderControlLocation): void {
    if (type === 'autoPage') this.staticAutoPageOrigin = location;
    else this.staticTtsOrigin = location;
  }

  clearStaticCapsuleOrigin(type?: ReaderSessionCapsuleType): void {
    if (type === undefined || type === 'autoPage') this.staticAutoPageOrigin = undefined;
    if (type === undefined || type === 'tts') this.staticTtsOrigin = undefined;
  }

  consumeStaticCapsuleOrigin(): ReaderControlLocation | undefined {
    const type = this.sessionCapsuleType();
    if (type === undefined) return undefined;
    const origin = type === 'tts' ? this.staticTtsOrigin : this.staticAutoPageOrigin;
    this.clearStaticCapsuleOrigin(type);
    return origin;
  }

  private pageMatchesLaunch(page: ReaderControlPage, launch: ReaderSessionLaunchTransaction): boolean {
    if (launch.geometry.type === 'tts') {
      return (page === 'moduleTts' && this.flightOriginLocation?.form !== 'full') ||
        (page === 'fullTts' && this.flightOriginLocation?.form === 'full');
    }
    return (page === 'quickAutoPage' && this.flightOriginLocation?.form !== 'full') ||
      (page === 'fullAutoPage' && this.flightOriginLocation?.form === 'full');
  }

  prepareControlOpen(page?: ReaderControlPage): ReaderControlOpenLaunchPrep {
    const launch = this.ctx.renderState.overlay.sessionLaunch;
    if (launch !== undefined) {
      if (page === undefined || (launch.ownership === 'stage' && this.pageMatchesLaunch(page, launch))) {
        this.cancel('openControl');
        return { intercepted: true };
      }
      this.finish(launch);
    }
    return {
      intercepted: false,
      capsuleOrigin: page === undefined ? this.consumeStaticCapsuleOrigin() : undefined,
    };
  }

  rememberCapsuleOriginOnHide(loc: ReaderControlLocation): void {
    const capsuleType = this.sessionCapsuleType();
    if (capsuleType !== undefined && this.ctx.renderState.session.playbackCapsuleActive() &&
      loc.level === 'secondary' && loc.module === capsuleType) {
      this.rememberStaticSessionCapsuleOrigin(capsuleType, loc);
    }
  }

  onSessionStopped(type: ReaderSessionCapsuleType): void {
    this.clearStaticCapsuleOrigin(type);
    const launch = this.ctx.renderState.overlay.sessionLaunch;
    if (launch?.geometry.type === type && launch.ownership === 'stage') {
      this.cancel('stop');
    }
  }

  private armSourceTransferDeadline(generation: number): void {
    this.clearDeadline();
    this.deadlineTimer = setTimeout((): void => {
      this.deadlineTimer = -1;
      const launch = this.ctx.renderState.overlay.sessionLaunch;
      if (this.launchGeneration !== generation || this.launchController === undefined ||
        launch?.ownership !== 'stage' || launch.sourceTransfer === 'presenting') return;
      this.fallbackSourceTransfer();
    }, READER_SESSION_SOURCE_TRANSFER_DEADLINE_MS);
  }

  private fallbackSourceTransfer(): void {
    if (this.launchController === undefined) return;
    const active = this.ctx.renderState.overlay.sessionLaunch;
    if (active !== undefined) {
      this.recordLaunchDiagnostic(
        active.geometry.type,
        'fallback_timeout',
        active.generation,
        this.layoutKey,
        undefined,
        active.geometry.kind,
        active.identity.sourceActorId,
      );
    }
    if (this.flightOriginLocation !== undefined) {
      this.rememberStaticSessionCapsuleOrigin(this.flightOriginLocation.module === 'tts' ? 'tts' : 'autoPage', this.flightOriginLocation);
    }
    const controls = this.ctx.renderState.chrome.controlSession;
    if (readerControlHostVisible(controls)) {
      this.rememberCapsuleOriginOnHide(readerControlContentLocation(controls));
      this.hideControl();
    }
    this.resolveMotionWaiters();
    this.finish();
  }

  private scheduleFrame(generation: number): void {
    const active = this.ctx.renderState.overlay.sessionLaunch;
    if (this.frameScheduledGeneration === generation || !this.ctx.renderState.published.mounted ||
      active === undefined || active.generation !== generation || active.ownership !== 'stage' ||
      (active.sourceTransfer === 'presenting' && active.sample.finished)) return;
    this.frameScheduledGeneration = generation;
    const tick = (nowMs: number): void => {
      if (this.frameScheduledGeneration === generation) this.frameScheduledGeneration = -1;
      if (!this.ctx.renderState.published.mounted || this.launchController === undefined) return;
      const current = this.ctx.renderState.overlay.sessionLaunch;
      if (current === undefined || current.generation !== generation || current.ownership !== 'stage') return;
      if (current.sourceTransfer !== 'presenting') {
        const result = this.launchController.confirmSourceTransfer(
          generation,
          nowMs,
          this.proxyReadyGeneration === generation,
          false,
        );
        if (result === 'fallback') {
          this.fallbackSourceTransfer();
          return;
        }
        const transferred = this.launchController.snapshot();
        if (transferred !== undefined) this.ctx.renderState.overlay.sessionLaunch = transferred;
        if (result === 'waiting' || result === 'retireSource') {
          this.scheduleFrame(generation);
          return;
        }
      }
      const next = this.launchController.advance(generation, nowMs);
      this.ctx.renderState.overlay.sessionLaunch = next;
      if (next === undefined) {
        this.finish();
        return;
      }
      this.settlePresentedStage(next);
      if (!next.sample.finished) {
        this.scheduleFrame(generation);
      }
    };
    try {
      this.ctx.route.uiContext().postFrameCallback(new ReaderUIFrameCallback((): void => {
        tick(Date.now());
      }));
    } catch (_error) {
      this.clearNativeLaunchTimer();
      this.frameScheduledGeneration = generation;
      this.nativeLaunchTimer = setTimeout((): void => {
        this.nativeLaunchTimer = -1;
        tick(Date.now());
      }, Math.min(16, READER_SESSION_LAUNCH_FLIGHT_MS));
    }
  }

  private resetSessionFooterState(): void {
    const overlay = this.ctx.renderState.overlay;
    overlay.sessionLaunchStageOpacity = 1;
    overlay.sessionLaunchFooterExiting = false;
    overlay.sessionLaunchFooterOffset = 0;
    overlay.sessionLaunchFooterExitProgress = 0;
    overlay.sessionLaunchFooterOpacity = 1;
    overlay.sessionLaunchFooterCapsuleWidth = 0;
    overlay.sessionLaunchFooterCapsuleHeight = 0;
  }

  private fadeExit(generation: number, recoverFooter: boolean = false): void {
    const finishExit = (): void => {
      if (this.launchGeneration !== generation) return;
      this.launchController?.finishExit(generation);
      this.finish(this.ctx.renderState.overlay.sessionLaunch);
    };
    const param = readerMotionAnimateParam('reader.session.capsule.exit', this.ctx.route.reduceMotion());
    const duration = param.duration ?? 0;
    if (duration <= 0) {
      finishExit();
      return;
    }
    if (recoverFooter && !this.ctx.route.reduceMotion()) {
      const overlay = this.ctx.renderState.overlay;
      const launch = overlay.sessionLaunch;
      if (launch !== undefined) {
        overlay.sessionLaunchFooterCapsuleWidth = launch.geometry.capsuleWidth;
        overlay.sessionLaunchFooterCapsuleHeight = launch.geometry.capsuleHeight;
      }
      overlay.sessionLaunchFooterExiting = true;
      overlay.sessionLaunchFooterExitProgress = 0;
      overlay.sessionLaunchFooterOffset = 0;
      overlay.sessionLaunchFooterOpacity = 1;
      this.syncLaunchChromeOverlayState();
      this.onLaunchChromeStateChanged();
    }
    this.cancelExitAnimator();
    try {
      const animator = this.ctx.route.uiContext().createAnimator({
        duration,
        easing: 'ease-out',
        delay: 0,
        fill: 'forwards',
        direction: 'normal',
        iterations: 1,
        begin: 1,
        end: 0,
      });
      this.exitAnimator = animator;
      animator.onFrame = (val: number): void => {
        if (this.launchGeneration !== generation || this.exitAnimator !== animator) return;
        const overlay = this.ctx.renderState.overlay;
        overlay.sessionLaunchStageOpacity = val;
        if (recoverFooter && overlay.sessionLaunchFooterExiting) {
          overlay.sessionLaunchFooterExitProgress = Math.max(0, Math.min(1, 1 - val));
        }
      };
      animator.onFinish = (): void => {
        if (this.exitAnimator === animator) this.exitAnimator = undefined;
        finishExit();
      };
      animator.play();
    } catch (error) {
      hilog.warn(0x5244, 'Reader', 'Session launch exit fade warning: %{private}s', errorMessageOf(error as Error));
      finishExit();
    }
  }

  finish(released?: ReaderSessionLaunchTransaction): void {
    this.clearDeadline();
    this.clearNativeLaunchTimer();
    this.cancelExitAnimator();
    this.frameScheduledGeneration = -1;
    this.proxyReadyGeneration = 0;
    this.handoffControlRestoredGeneration = 0;
    this.flightControlSession = undefined;
    this.flightOriginLocation = undefined;
    this.launchController?.clear(released?.generation);
    this.ctx.renderState.overlay.sessionLaunch = undefined;
    this.resetSessionFooterState();
    this.syncLaunchChromeOverlayState();
    this.onLaunchChromeStateChanged();
    this.resolveMotionWaiters();
  }

  private syncLaunchChromeOverlayState(): void {
    setReaderSessionChromeOverlayActive(this.ctx.renderState.overlay.launchChromeOverlayActive(), this);
  }

  private settlePresentedStage(next: ReaderSessionLaunchTransaction): void {
    const overlay = this.ctx.renderState.overlay;
    overlay.sessionLaunchFooterOffset = next.sample.footerTranslateX;
    overlay.sessionLaunchFooterOpacity = next.sample.footerOpacity;
    if (next.sourceTransfer === 'presenting' && !next.sample.controlsPresented &&
      readerControlHostVisible(this.ctx.renderState.chrome.controlSession)) {
      this.ctx.shared.controlDirectory.request(dismissReaderControlSession(this.ctx.renderState.chrome.controlSession, 0));
      this.ctx.shared.controlDirectory.copyVisual(this.ctx.renderState.chrome.controlSession);
    }
    if (next.sample.finished || next.sample.settled) {
      this.resolveMotionWaiters();
    }
    this.syncLaunchChromeOverlayState();
    if (next.sample.finished) {
      this.onLaunchChromeStateChanged();
    }
  }

  private clearDeadline(): void {
    if (this.deadlineTimer >= 0) {
      clearTimeout(this.deadlineTimer);
      this.deadlineTimer = -1;
    }
  }

  private clearNativeLaunchTimer(): void {
    this.frameScheduledGeneration = -1;
    if (this.nativeLaunchTimer >= 0) {
      clearTimeout(this.nativeLaunchTimer);
      this.nativeLaunchTimer = -1;
    }
  }

  private cancelExitAnimator(): void {
    if (this.exitAnimator !== undefined) {
      try { this.exitAnimator.cancel(); } catch (_error) { /* Animator already finished. */ }
      this.exitAnimator = undefined;
    }
  }

  dispose(): void {
    this.clearDeadline();
    this.clearNativeLaunchTimer();
    this.cancelExitAnimator();
    this.frameScheduledGeneration = -1;
    this.launchGeneration += 1;
    this.mountEpoch += 1;
    this.proxyReadyGeneration = 0;
    this.handoffControlRestoredGeneration = 0;
    this.flightControlSession = undefined;
    this.flightOriginLocation = undefined;
    this.morphMeasurements.clear();
    this.clearStaticCapsuleOrigin();
    this.ctx.renderState.overlay.sessionLaunch = undefined;
    this.resetSessionFooterState();
    releaseReaderSessionChromeOverlayActive(this);
    this.resolveMotionWaiters();
    this.launchController?.dispose();
    this.launchController = undefined;
    this.capsuleMeasurements.retirePending();
  }
}
