import curves from '@ohos.curves';
import type { AnimatorResult } from '@ohos.animator';
import type { UIContext } from '@ohos.arkui.UIContext';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { errorMessageOf } from '../../../common/ErrorMessage';
import { READER_CONTROL_OPEN_MS } from '../../../ui/foundation/ProductMotionTiming';
import { readerMotionValueDurationMs } from '../../../ui/foundation/ReaderMotionDurationPolicy';
import { readerMotionReducedFadeParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { readerBeginTransition, readerTransitionFrameSamplingEnabled, readerTransitionsEnabled } from '../../../ui/foundation/ReaderTransitionSignals';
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
} from './ReaderControlState';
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
  type ReaderSessionLaunchSample,
} from './ReaderSessionLaunchPresentation';
import type { ReaderSessionMorphSourceMeasurement } from './ReaderSessionMorphState';
import { ReaderUIFrameCallback } from './ReaderUIFrameCallback';
import type { ReadingSessionContext } from './ReadingSessionContext';

const LAUNCH_STANDARD = curves.cubicBezierCurve(0.2, 0, 0, 1);
const LAUNCH_EASE_OUT = curves.cubicBezierCurve(0, 0, 0.58, 1);

const READER_SESSION_LAUNCH_CURVES: ReaderSessionLaunchCurves = {
  flight: (progress: number): number => LAUNCH_STANDARD.interpolate(progress),
  expand: (progress: number): number => LAUNCH_STANDARD.interpolate(progress),
  easeOut: (progress: number): number => LAUNCH_EASE_OUT.interpolate(progress),
};

/** Launch-state check returned before opening reader controls. */
export interface ReaderControlOpenLaunchPrep {
  readonly intercepted: boolean;
  readonly capsuleOrigin?: ReaderControlLocation;
}

/** Coordinates session launch animations, capsule measurements, and launch motion blocking. */
export class ReaderAuxiliarySessionHost {
  private readonly ctx: ReadingSessionContext;
  private readonly capsuleMeasurements: ReadingAuxiliaryCapsuleMeasurements = new ReadingAuxiliaryCapsuleMeasurements();
  private launchController: ReaderSessionLaunchController | undefined = undefined;
  private capsuleMorphSource: ReaderSessionMorphSourceMeasurement | undefined = undefined;
  private staticAutoPageOrigin: ReaderControlLocation | undefined = undefined;
  private staticTtsOrigin: ReaderControlLocation | undefined = undefined;
  private capsuleOriginOnDismiss: ReaderControlLocation | undefined = undefined;
  private flightControlSession: ReaderControlSessionState | undefined = undefined;
  private flightOriginLocation: ReaderControlLocation | undefined = undefined;
  private topExit: number = 0;
  private dockExit: number = 0;
  private launchGeneration: number = 0;
  private layoutEpoch: number = 0;
  private layoutKey: string = '';
  private frameScheduled: boolean = false;
  private deadlineTimer: number = -1;
  private nativeLaunchTimer: number = -1;
  private exitAnimator: AnimatorResult | undefined = undefined;
  private motionWaiters: (() => void)[] = [];

  constructor(ctx: ReadingSessionContext) {
    this.ctx = ctx;
  }

  prepareOnMount(): void {
    this.launchGeneration = 0;
    this.topExit = 0;
    this.dockExit = 0;
  }

  freezePageTurnCapsule(): void {
    this.ctx.renderState.pageTurn.pageTurnSessionCapsuleFrozen = true;
  }

  thawPageTurnCapsule(): void {
    this.ctx.renderState.pageTurn.pageTurnSessionCapsuleFrozen = false;
  }

  admitControlSource(source: ReaderControlLaunchSource): void {
    this.ctx.renderState.overlay.sessionLaunchControlSource = source;
  }

  get sourceSample(): ReaderSessionLaunchSample | undefined {
    return this.ctx.renderState.overlay.sessionLaunch?.sample;
  }

  sessionLaunchAllowsControlInput(): boolean {
    const ownership = this.ctx.renderState.overlay.sessionLaunch?.ownership;
    return ownership !== 'stage' && ownership !== 'handoffPending';
  }

  shouldShowSessionCapsule(): boolean {
    if (this.ctx.renderState.pageTurn.pageTurnSettlementActive ||
      this.ctx.renderState.pageTurn.pageTurnSessionCapsuleFrozen) {
      return false;
    }
    const autoStatus = this.ctx.renderState.session.autoPageStatus;
    const autoVisible = autoStatus === 'running' || autoStatus === 'paused';
    const ttsStatus = this.ctx.renderState.session.ttsState.status;
    return autoVisible || ttsStatus === 'playing' || ttsStatus === 'paused' ||
      ttsStatus === 'preparing' || ttsStatus === 'resuming';
  }

  sessionCapsuleType(): ReaderSessionCapsuleType {
    const ttsStatus = this.ctx.renderState.session.ttsState.status;
    if (ttsStatus === 'playing' || ttsStatus === 'paused' ||
      ttsStatus === 'preparing' || ttsStatus === 'resuming') {
      return 'tts';
    }
    return 'autoPage';
  }

  sessionLaunchBusinessStatus(): ReaderSessionCapsuleState {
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
    return this.ctx.renderState.session.autoPageStatus === 'running' ? 'playing' : 'paused';
  }

  sessionCapsuleCountdown(): number {
    return this.ctx.renderState.session.autoPageRemainingSeconds;
  }

  sessionCapsuleSnapshot(): ReaderSessionCapsuleSnapshot | undefined {
    return this.liveSessionCapsuleSnapshot(false);
  }

  liveSessionCapsuleSnapshot(ignoreClosingControl: boolean = false): ReaderSessionCapsuleSnapshot | undefined {
    if (!this.shouldShowSessionCapsule()) return undefined;
    if (!ignoreClosingControl && readerControlHostVisible(this.ctx.renderState.chrome.controlSession)) return undefined;
    return deriveReaderSessionCapsule({
      mounted: this.ctx.renderState.published.mounted,
      exitRequested: this.ctx.renderState.published.exiting,
      pageReady: this.ctx.renderState.published.ready,
      controlObscured: this.ctx.route.controlObscured(),
      interactionBlocked: this.ctx.route.interactionBlocked(),
      controlVisible: ignoreClosingControl ? false : readerControlHostVisible(this.ctx.renderState.chrome.controlSession),
      autoPageStatus: this.ctx.renderState.session.autoPageStatus,
      autoPageRemainingSeconds: this.sessionCapsuleCountdown(),
      ttsStatus: this.ctx.renderState.session.ttsState.status,
    });
  }

  toggleSessionCapsule(): void {
    const type = this.sessionCapsuleType();
    if (type === 'tts') {
      this.ctx.controllers.playbackAndControl.toggleTts();
    } else {
      this.ctx.controllers.playbackAndControl.toggleAutoPage();
    }
  }

  activeSessionCapsuleWidth(): number {
    const type = this.sessionCapsuleType();
    const minimum = this.sessionCapsuleMetrics(type).width;
    const measured = this.ctx.renderState.chrome.sessionCapsuleMeasurement;
    return Math.max(measured?.kind === type ? measured.width : 0, minimum);
  }

  activeSessionCapsuleHeight(): number {
    const type = this.sessionCapsuleType();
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
      (): boolean => this.ctx.renderState.pageTurn.pageTurnSettlementActive ||
        this.ctx.renderState.pageTurn.pageTurnSessionCapsuleFrozen,
      (): ReadingCapsuleMeasurement | undefined => this.ctx.renderState.chrome.sessionCapsuleMeasurement,
    );
    if (accepted !== undefined) {
      this.ctx.renderState.chrome.sessionCapsuleMeasurement = accepted;
    }
  }

  flushCapsuleMeasurement(): void {
    const type = this.sessionCapsuleType();
    const expected = this.sessionCapsuleMeasurementIdentity(type);
    const accepted = this.capsuleMeasurements.flush(
      (id: string, kind: 'autoPage' | 'tts'): boolean => kind === type && id === expected,
      (): ReadingCapsuleMeasurement | undefined => this.ctx.renderState.chrome.sessionCapsuleMeasurement,
    );
    if (accepted !== undefined) {
      this.ctx.renderState.chrome.sessionCapsuleMeasurement = accepted;
    }
  }

  retirePendingCapsuleMeasurement(): void {
    this.capsuleMeasurements.retirePending();
  }

  admitSessionMorphSourceMeasurement(measurement: ReaderSessionMorphSourceMeasurement): void {
    this.capsuleMorphSource = measurement;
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
    const source = this.capsuleMorphSource;
    const isAuto = source?.kind === 'quickAutoPage' || source?.kind === 'fullAutoPagePlayback';
    if (source === undefined || (type === 'autoPage') !== isAuto) return false;
    const controlSession = this.ctx.renderState.chrome.controlSession;
    const originLocation = readerControlContentLocation(controlSession);
    if (!readerControlHostVisible(controlSession) ||
      originLocation.level !== 'secondary' || originLocation.module !== type) {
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
    if (geometry === undefined || this.topExit <= 0 || this.dockExit <= 0) return false;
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
    this.launchGeneration += 1;
    this.layoutKey = this.sessionLaunchLayoutKey();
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
      return false;
    }
    this.ctx.renderState.overlay.sessionLaunchStageOpacity = 1;
    this.ctx.renderState.overlay.sessionLaunch = tx;
    if (readerTransitionsEnabled()) {
      readerBeginTransition({
        kind: 'launch',
        action: type,
        subject: 'reader-session-launch',
        scope: 'reader-session-launch',
        nodes: readerTransitionLaunchNodes(source.actorId),
        staticMotion: this.ctx.route.reduceMotion(),
      });
    }
    this.armSourceTransferDeadline(tx.generation);
    this.scheduleFrame(tx.generation);
    return true;
  }

  sessionLaunchRenderWorkBlocked(): boolean {
    const launch = this.ctx.renderState.overlay.sessionLaunch;
    return launch !== undefined && launch.ownership === 'stage' && !launch.sample.finished;
  }

  waitForLaunchMotion(): Promise<void> {
    const launch = this.ctx.renderState.overlay.sessionLaunch;
    if (launch === undefined || launch.ownership !== 'stage' || launch.sample.finished) return Promise.resolve();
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
      this.finish();
      if (current.ownership === 'stage' && this.flightOriginLocation !== undefined) {
        this.rememberStaticSessionCapsuleOrigin(current.geometry.type, this.flightOriginLocation);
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
    this.ctx.renderState.overlay.sessionLaunch = next;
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
    this.restoreControlAfterHandoff(0);
    this.finish(current);
  }

  private restoreControlAfterHandoff(durationMs: number): void {
    const base = this.flightControlSession ?? this.ctx.renderState.chrome.controlSession;
    const origin = this.flightOriginLocation;
    if (origin === undefined || origin.level !== 'secondary') return;
    const hidden = dismissReaderControlSession(base, 0);
    const restored = resumeReaderControlSessionTarget(hidden, origin, durationMs);
    if (restored.transition !== undefined) {
      restored.transition.kind = 'open';
      restored.transition.intent = 'forward';
    }
    this.ctx.renderState.chrome.controlOpenRevision += 1;
    this.ctx.shared.controlDirectory.request(restored);
    this.ctx.controllers.playbackAndControl.prepareControlPage(
      origin.module === 'tts' ? 'moduleTts' : 'quickAutoPage',
    );
    this.ctx.controllers.viewportAndPrefs.syncControlWindowChrome(false);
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
      this.cancel('failure');
      return;
    }
    if (status === 'completed' || (status === 'idle' && launch.businessStatus !== 'preparing')) {
      this.cancel('stop');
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
      this.restoreControlAfterHandoff(duration);
    } else {
      this.fadeExit(next.generation);
    }
  }

  onOriginalSourceRetired(generation: number, _actorId: string): void {
    const current = this.ctx.renderState.overlay.sessionLaunch;
    if (this.launchController === undefined || current?.generation !== generation ||
      current.sourceTransfer !== 'retiringSource') return;
    this.clearDeadline();
    this.launchController.confirmSourceTransfer(generation, Date.now(), true, true);
    const next = this.launchController.snapshot();
    if (next !== undefined) {
      this.ctx.renderState.overlay.sessionLaunch = next;
      if (next.sourceTransfer === 'presenting' && !next.sample.controlsPresented &&
        readerControlHostVisible(this.ctx.renderState.chrome.controlSession)) {
        this.ctx.shared.controlDirectory.request(dismissReaderControlSession(this.ctx.renderState.chrome.controlSession, 0));
        this.ctx.shared.controlDirectory.copyVisual(this.ctx.renderState.chrome.controlSession);
      }
      this.scheduleFrame(generation);
    }
  }

  onSourceReady(generation: number): void {
    const current = this.ctx.renderState.overlay.sessionLaunch;
    if (this.launchController === undefined || current?.generation !== generation ||
      current.ownership !== 'handoffPending') return;
    this.clearDeadline();
    if (!this.launchController.confirmHandoffReady(generation)) return;
    const next = this.launchController.snapshot();
    if (next !== undefined) this.ctx.renderState.overlay.sessionLaunch = next;
    this.fadeExit(generation);
  }

  rememberBackgroundCapsuleOrigin(): void {
    const launch = this.ctx.renderState.overlay.sessionLaunch;
    if (launch?.ownership === 'stage' && this.flightOriginLocation !== undefined &&
      this.liveSessionCapsuleSnapshot(true)?.type === launch.geometry.type) {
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
    const origin = this.sessionCapsuleType() === 'tts' ? this.staticTtsOrigin : this.staticAutoPageOrigin;
    this.clearStaticCapsuleOrigin(this.sessionCapsuleType());
    return origin;
  }

  rememberCapsuleOnControlDismiss(location: ReaderControlLocation | undefined): void {
    this.capsuleOriginOnDismiss = location;
  }

  consumeCapsuleOnControlDismiss(): ReaderControlLocation | undefined {
    const loc = this.capsuleOriginOnDismiss;
    this.capsuleOriginOnDismiss = undefined;
    return loc;
  }

  prepareControlOpen(page?: ReaderControlPage): ReaderControlOpenLaunchPrep {
    if (this.ctx.renderState.overlay.sessionLaunch !== undefined) {
      if (page === undefined) {
        this.cancel('openControl');
        return { intercepted: true };
      }
      this.cancel('sourceChanged');
    }
    return {
      intercepted: false,
      capsuleOrigin: page === undefined ? this.consumeStaticCapsuleOrigin() : undefined,
    };
  }

  rememberCapsuleOriginOnHide(capsuleVisible: boolean, loc: ReaderControlLocation): void {
    const capsuleType = this.sessionCapsuleType();
    if (capsuleVisible && loc.level === 'secondary' && loc.module === capsuleType) {
      this.rememberStaticSessionCapsuleOrigin(capsuleType, loc);
    }
  }

  onSessionStopped(type: ReaderSessionCapsuleType): void {
    this.clearStaticCapsuleOrigin(type);
    if (this.ctx.renderState.overlay.sessionLaunch?.geometry.type === type) {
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
      this.fallbackSourceTransfer(generation);
    }, READER_SESSION_SOURCE_TRANSFER_DEADLINE_MS);
  }

  private fallbackSourceTransfer(generation: number): void {
    if (this.launchController === undefined) return;
    if (this.flightOriginLocation !== undefined) {
      this.rememberStaticSessionCapsuleOrigin(this.flightOriginLocation.module === 'tts' ? 'tts' : 'autoPage', this.flightOriginLocation);
    }
    if (readerControlHostVisible(this.ctx.renderState.chrome.controlSession)) {
      this.ctx.controllers.playbackAndControl.hideControl();
    }
    this.resolveMotionWaiters();
    this.finish();
    void generation;
  }

  private scheduleFrame(generation: number): void {
    const active = this.ctx.renderState.overlay.sessionLaunch;
    if (this.frameScheduled || !this.ctx.renderState.published.mounted ||
      active === undefined || active.generation !== generation || active.ownership !== 'stage' ||
      (active.sourceTransfer === 'presenting' && active.sample.finished)) return;
    this.frameScheduled = true;
    const tick = (nowMs: number): void => {
      this.frameScheduled = false;
      if (!this.ctx.renderState.published.mounted || this.launchController === undefined) return;
      const current = this.ctx.renderState.overlay.sessionLaunch;
      if (current === undefined || current.generation !== generation || current.ownership !== 'stage') return;
      if (current.sourceTransfer !== 'presenting') {
        const result = this.launchController.confirmSourceTransfer(generation, nowMs, true, false);
        if (result === 'fallback') {
          this.fallbackSourceTransfer(generation);
          return;
        }
        const transferred = this.launchController.snapshot();
        if (transferred !== undefined) this.ctx.renderState.overlay.sessionLaunch = transferred;
        if (result === 'waiting' || result === 'retireSource') {
          // Next frame continues once the source retires or deadline fires.
          return;
        }
      }
      const next = this.launchController.advance(generation, nowMs);
      this.ctx.renderState.overlay.sessionLaunch = next;
      if (next === undefined) {
        this.finish();
        return;
      }
      if (!next.sample.controlsPresented && readerControlHostVisible(this.ctx.renderState.chrome.controlSession)) {
        this.ctx.shared.controlDirectory.request(dismissReaderControlSession(this.ctx.renderState.chrome.controlSession, 0));
        this.ctx.shared.controlDirectory.copyVisual(this.ctx.renderState.chrome.controlSession);
      }
      if (next.sample.finished || next.sample.settled) {
        this.resolveMotionWaiters();
      }
      if (!next.sample.finished) {
        this.scheduleFrame(generation);
      }
    };
    if (readerTransitionFrameSamplingEnabled()) {
      this.ctx.route.uiContext().postFrameCallback(new ReaderUIFrameCallback((): void => {
        tick(Date.now());
      }));
    } else {
      this.clearNativeLaunchTimer();
      this.nativeLaunchTimer = setTimeout((): void => {
        this.nativeLaunchTimer = -1;
        tick(Date.now());
      }, Math.min(16, READER_SESSION_LAUNCH_FLIGHT_MS));
    }
  }

  private fadeExit(generation: number): void {
    const finishExit = (): void => {
      this.launchController?.finishExit(generation);
      this.finish();
    };
    const param = readerMotionReducedFadeParam(finishExit);
    const duration = param.duration ?? readerMotionValueDurationMs(READER_CONTROL_OPEN_MS, this.ctx.route.reduceMotion());
    if (duration <= 0) {
      finishExit();
      return;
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
        this.ctx.renderState.overlay.sessionLaunchStageOpacity = val;
      };
      animator.onFinish = (): void => {
        if (this.exitAnimator === animator) this.exitAnimator = undefined;
        finishExit();
      };
      animator.play();
    } catch (error) {
      hilog.warn(0x5244, 'Reader', 'Session launch exit fade warning: %{public}s', errorMessageOf(error as Error));
      finishExit();
    }
  }

  finish(_released?: ReaderSessionLaunchTransaction): void {
    this.clearDeadline();
    this.clearNativeLaunchTimer();
    this.cancelExitAnimator();
    this.flightControlSession = undefined;
    this.flightOriginLocation = undefined;
    this.ctx.renderState.overlay.sessionLaunch = undefined;
    this.ctx.renderState.overlay.sessionLaunchStageOpacity = 1;
    this.resolveMotionWaiters();
  }

  private clearDeadline(): void {
    if (this.deadlineTimer >= 0) {
      clearTimeout(this.deadlineTimer);
      this.deadlineTimer = -1;
    }
  }

  private clearNativeLaunchTimer(): void {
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
    this.cancel('stop');
    this.launchController?.dispose();
    this.launchController = undefined;
    this.capsuleMeasurements.retirePending();
  }
}
