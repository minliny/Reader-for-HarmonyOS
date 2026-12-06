import curves from '@ohos.curves';
import type { AnimatorResult } from '@ohos.animator';
import type { UIContext } from '@ohos.arkui.UIContext';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { errorMessageOf } from '../../../common/ErrorMessage';
import { READER_CONTROL_OPEN_MS } from '../../../ui/foundation/ProductMotionTiming';
import { readerMotionValueDurationMs } from '../../../ui/foundation/ReaderMotionDurationPolicy';
import { readerMotionReducedFadeParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { readerTransitionFrameSamplingEnabled } from '../../../ui/foundation/ReaderTransitionSignals';
import {
  ReadingAuxiliaryCapsuleMeasurements,
  type ReadingCapsuleMeasurement,
} from '../application/ReadingAuxiliaryFlowBridge';
import type { ReaderTtsState } from '../application/ReaderTtsState';
import type { ReaderAutoPageStatus } from './ReaderAutoPageState';
import { readerControlHostVisible, type ReaderControlLaunchSource, type ReaderControlLocation } from './ReaderControlState';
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

/** Coordinates session launch animations, capsule measurements, and launch motion blocking. */
export class ReaderAuxiliarySessionHost {
  private readonly ctx: ReadingSessionContext;
  private readonly capsuleMeasurements: ReadingAuxiliaryCapsuleMeasurements = new ReadingAuxiliaryCapsuleMeasurements();
  private launchController: ReaderSessionLaunchController | undefined = undefined;
  private capsuleMorphSource: ReaderSessionMorphSourceMeasurement | undefined = undefined;
  private staticAutoPageOrigin: ReaderControlLocation | undefined = undefined;
  private staticTtsOrigin: ReaderControlLocation | undefined = undefined;
  private capsuleOriginOnDismiss: ReaderControlLocation | undefined = undefined;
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
    return this.ctx.controllers.playbackAndControl.isSessionCapsuleVisible();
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
    return this.ctx.controllers.playbackAndControl.autoPageCoordinator.snapshot(
      this.ctx.renderState.session.autoPageRevision,
    ).status;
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
    const auto = this.ctx.controllers.playbackAndControl.autoPageCoordinator.snapshot(
      this.ctx.renderState.session.autoPageRevision,
    );
    return auto.status === 'running' ? 'playing' : 'paused';
  }

  sessionCapsuleCountdown(): number {
    const auto = this.ctx.controllers.playbackAndControl.autoPageCoordinator.snapshot(
      this.ctx.renderState.session.autoPageRevision,
    );
    return auto.remainingSeconds ?? 0;
  }

  sessionCapsuleSnapshot(): ReaderSessionCapsuleSnapshot | undefined {
    return this.liveSessionCapsuleSnapshot(false);
  }

  liveSessionCapsuleSnapshot(ignoreClosingControl: boolean = false): ReaderSessionCapsuleSnapshot | undefined {
    if (!this.shouldShowSessionCapsule()) return undefined;
    if (!ignoreClosingControl && readerControlHostVisible(this.ctx.renderState.chrome.controlSession)) return undefined;
    const auto = this.ctx.controllers.playbackAndControl.autoPageCoordinator.snapshot(
      this.ctx.renderState.session.autoPageRevision,
    );
    return deriveReaderSessionCapsule({
      mounted: this.ctx.renderState.published.mounted,
      exitRequested: this.ctx.renderState.published.exiting,
      pageReady: this.ctx.renderState.published.ready,
      controlObscured: this.ctx.route.controlObscured(),
      interactionBlocked: this.ctx.route.interactionBlocked(),
      controlVisible: ignoreClosingControl ? false : readerControlHostVisible(this.ctx.renderState.chrome.controlSession),
      autoPageStatus: auto.status,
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
    if (source === undefined) return false;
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
    const tx = this.launchController.begin(
      identity,
      geometry,
      Date.now(),
      this.ctx.route.reduceMotion(),
    );
    if (tx === undefined) return false;
    this.ctx.renderState.overlay.sessionLaunch = tx;
    this.armSourceTransferDeadline(tx.generation);
    this.scheduleFrame(tx.generation);
    return true;
  }

  sessionLaunchRenderWorkBlocked(): boolean {
    return this.ctx.renderState.overlay.sessionLaunch !== undefined;
  }

  waitForLaunchMotion(): Promise<void> {
    if (this.ctx.renderState.overlay.sessionLaunch === undefined) return Promise.resolve();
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
    if (current === undefined) return undefined;
    this.layoutEpoch += 1;
    if (this.layoutKey !== this.sessionLaunchLayoutKey()) {
      this.cancel('sourceChanged');
    }
    return this.ctx.renderState.overlay.sessionLaunch;
  }

  reduceMotion(): void {
    if (this.launchController === undefined) return;
    const next = this.launchController.setReduceMotion(this.ctx.route.reduceMotion());
    this.ctx.renderState.overlay.sessionLaunch = next;
  }

  onReduceMotionChanged(): void {
    this.reduceMotion();
  }

  cancelLaunch(): void {
    this.cancel('stop');
  }

  cancel(reason: ReaderSessionLaunchCancelReason): void {
    this.clearDeadline();
    this.clearNativeLaunchTimer();
    this.cancelExitAnimator();
    if (this.launchController === undefined) {
      this.ctx.renderState.overlay.sessionLaunch = undefined;
      this.resolveMotionWaiters();
      return;
    }
    const next = this.launchController.cancel(reason);
    this.ctx.renderState.overlay.sessionLaunch = next;
    this.finish(next);
  }

  onOriginalSourceRetired(generation: number, _actorId: string): void {
    if (this.launchController === undefined) return;
    this.launchController.confirmSourceTransfer(generation, Date.now(), true, true);
    const next = this.launchController.snapshot();
    if (next !== undefined) this.ctx.renderState.overlay.sessionLaunch = next;
  }

  onSourceReady(generation: number): void {
    if (this.launchController === undefined) return;
    this.launchController.confirmHandoffReady(generation);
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

  private armSourceTransferDeadline(generation: number): void {
    this.clearDeadline();
    this.deadlineTimer = setTimeout((): void => {
      this.deadlineTimer = -1;
      if (this.launchGeneration !== generation || this.launchController === undefined) return;
      this.fallbackSourceTransfer(generation);
    }, READER_SESSION_SOURCE_TRANSFER_DEADLINE_MS);
  }

  private fallbackSourceTransfer(generation: number): void {
    if (this.launchController === undefined) return;
    this.launchController.confirmSourceTransfer(generation, Date.now(), true, true);
    const next = this.launchController.snapshot();
    if (next !== undefined) this.ctx.renderState.overlay.sessionLaunch = next;
  }

  private scheduleFrame(generation: number): void {
    if (this.frameScheduled || !this.ctx.renderState.published.mounted) return;
    this.frameScheduled = true;
    const tick = (nowMs: number): void => {
      this.frameScheduled = false;
      if (!this.ctx.renderState.published.mounted || this.launchController === undefined) return;
      const next = this.launchController.advance(generation, nowMs);
      this.ctx.renderState.overlay.sessionLaunch = next;
      if (next === undefined) {
        this.finish();
        return;
      }
      if (next.sample.finished || next.sample.settled) {
        this.fadeExit(generation);
        return;
      }
      this.scheduleFrame(generation);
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
