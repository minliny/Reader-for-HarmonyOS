import type { UIContext } from '@ohos.arkui.UIContext';
import hilog from '@ohos.hilog';
import { DEBUG } from '../../../common/BuildProfileFacade';
import { readerMotionNowMs } from '../../../ui/foundation/ReaderMotionClock';
import type { ReaderControlIntentHandler, ReaderControlPanelFacts } from './ReaderControlPanelNativeContract';
import {
  ReaderControlFrameCallback,
  type ReaderControlMotionMinimum,
  type ReaderControlPanelMotionPaint,
} from './ReaderControlPanelRuntimeTypes';
import type { ReaderControlRuntime, ReaderControlRuntimeUpdate } from './ReaderControlRuntime';
import type { ReaderControlLocation, ReaderControlSessionState } from './ReaderControlSessionState';
import { ReaderControlVerificationMotion, type ReaderControlVerificationLayoutInputs } from './ReaderControlVerificationMotion';
import type { ReaderControlVerificationOrigin, ReaderControlVerificationRequest } from './ReaderControlVerificationSession';
import { ReaderPageInputClock } from './ReaderPageGestureState';

export interface ReaderControlTouchVerificationHost {
  readonly facts: () => ReaderControlPanelFacts;
  readonly paint: () => ReaderControlPanelMotionPaint;
  readonly context: () => UIContext;
  readonly minimum: () => ReaderControlMotionMinimum;
  readonly intent: ReaderControlIntentHandler;
  readonly mounted: () => boolean;
  readonly runtime: () => ReaderControlRuntime | undefined;
  readonly runtimeLifecycle: () => number;
  readonly visualSession: () => ReaderControlSessionState;
  readonly contentLocation: () => ReaderControlLocation;
  readonly dockLeft: () => number;
  readonly presentedDockTop: () => number;
  readonly controlPanelHeight: () => number;
  readonly controlQuickHeight: () => number;
  readonly contentEndpointHeight: (full: boolean) => number;
  readonly acceptRuntime: (update: ReaderControlRuntimeUpdate) => void;
  readonly currentMoreMenuOwnerScope: () => string;
}

export class ReaderControlPanelTouchVerification {
  private readonly host: ReaderControlTouchVerificationHost;
  private inputClock: ReaderPageInputClock = new ReaderPageInputClock();
  private inputMoveCount: number = 0;
  private inputResetCount: number = 0;
  private inputDownTime: number = 0;
  private inputLastMoveTime: number = 0;
  private diagnosticControlMoveLogged: boolean = false;
  private verificationMotion: ReaderControlVerificationMotion | undefined = undefined;
  private verificationPointerFramePending: boolean = false;
  private verificationPointerStartY: number | undefined = undefined;
  private verificationLayerGeneration: number = 0;

  constructor(host: ReaderControlTouchVerificationHost) {
    this.host = host;
  }

  resetOnUnmount(): void {
    this.verificationMotion?.finish('unmounted');
    this.verificationPointerFramePending = false;
  }

  finishOnEpochChange(observed: ReaderControlVerificationRequest | undefined): void {
    if (observed !== undefined) this.verificationMotion?.finish('interrupted', observed.transitionId);
    else this.verificationMotion?.finish('interrupted');
  }

  hasVerificationMotion(): boolean {
    return this.verificationMotion !== undefined;
  }

  recordTemporaryLayer(module: string, active: boolean, session: ReaderControlSessionState, kind: string): void {
    const verification = this.host.facts().geometry.verification;
    if (verification?.observing() !== true) return;
    if (active) this.verificationLayerGeneration += 1;
    verification.layer(module, active, this.verificationLayerGeneration, session, kind);
  }

  scheduleEndpointVerification(
    request: ReaderControlVerificationRequest,
    endpoint: ReaderControlSessionState,
    lifecycle: number,
    ticket: number,
    runtimeTickMs: number,
  ): void {
    const trace = this.verificationMotion;
    if (trace === undefined) return;
    const expectedLocation = request.target;
    const verification = this.host.facts().geometry.verification;
    // Observe native nodes after the normal endpoint publication has
    // reached a following frame. This callback never advances runtime.
    this.host.context().postFrameCallback(new ReaderControlFrameCallback((endpointFrameNs: number): void => {
      const runtime = this.host.runtime();
      const visualSession = this.host.visualSession();
      if (!this.host.mounted() || lifecycle !== this.host.runtimeLifecycle() || runtime === undefined ||
        runtime.ticket() !== ticket ||
        verification?.current(visualSession)?.transitionId !== request.transitionId ||
        visualSession.transition !== undefined || visualSession.location.level !== expectedLocation.level ||
        visualSession.location.module !== expectedLocation.module ||
        visualSession.location.form !== expectedLocation.form ||
        visualSession.location.directoryTab !== expectedLocation.directoryTab) {
        trace.finish('interrupted', request.transitionId);
        return;
      }
      this.recordVerificationFrame(request, endpoint, endpointFrameNs, runtimeTickMs, ticket, true);
      trace.finish('completed', request.transitionId);
    }));
  }

  recordVerificationFrame(
    request: ReaderControlVerificationRequest,
    state: ReaderControlSessionState,
    frameTimeNs: number,
    runtimeTickMs: number,
    ticket: number,
    endpoint: boolean,
  ): void {
    if (this.verificationMotion === undefined) this.verificationMotion = new ReaderControlVerificationMotion();
    const layout = this.host.minimum().layout();
    const runtime = this.host.runtime();
    const layoutInputs: ReaderControlVerificationLayoutInputs = {
      dockLeftVp: this.host.dockLeft(), dockTopVp: this.host.presentedDockTop(), widthVp: layout.fullPanelWidth,
      fullHeightVp: this.host.controlPanelHeight(), quickHeightVp: this.host.controlQuickHeight(),
      quickContentHeightVp: this.host.contentEndpointHeight(false), fullContentHeightVp: this.host.contentEndpointHeight(true),
      fullContentTopVp: layout.contentBudget === undefined ? 57 : 19 + layout.contentBudget.headerHeightVp + 8,
    };
    this.verificationMotion.sample(request, this.host.context(), state, this.host.contentLocation(),
      frameTimeNs, runtimeTickMs, ticket, this.host.paint().motionOffsetY, endpoint, layoutInputs,
      runtime?.verificationContinuationSlope(),
      state.heldPointerId >= 0 ? runtime?.lastPointerY() : undefined,
      state.heldPointerId >= 0 ? this.verificationPointerStartY : undefined,
      this.host.minimum().presentationAvailable());
  }

  acceptVerificationGesture(update: ReaderControlRuntimeUpdate, origin: ReaderControlVerificationOrigin): void {
    const previous = this.host.visualSession();
    const verification = this.host.facts().geometry.verification;
    if (origin === 'grabber-down' && update.session.heldPointerId >= 0) {
      this.verificationPointerStartY = this.host.runtime()?.lastPointerY();
    }
    verification?.accept(origin, previous, update.session, this.host.facts().geometry.openRevision,
      update.releaseMotion, update.cancelMotion);
    this.host.acceptRuntime(update);
    const request = verification?.current(update.session);
    if (request === undefined || update.session.heldPointerId < 0 || this.verificationPointerFramePending) return;
    const lifecycle = this.host.runtimeLifecycle();
    this.verificationPointerFramePending = true;
    this.host.context().postFrameCallback(new ReaderControlFrameCallback((frameTimeNs: number): void => {
      this.verificationPointerFramePending = false;
      const state = this.host.visualSession();
      const ticket = this.host.runtime()?.ticket();
      if (!this.host.mounted() || lifecycle !== this.host.runtimeLifecycle() || ticket === undefined ||
        verification?.current(state)?.transitionId !== request.transitionId || state.heldPointerId < 0) return;
      this.recordVerificationFrame(request, state, frameTimeNs, readerMotionNowMs(), ticket, false);
    }));
  }

  controlTouchHandler(): (event: TouchEvent) => void {
    const runtime = this.host.runtime();
    const lifecycle = this.host.runtimeLifecycle();
    const owner = this.host.facts().geometry.minimum.ownerKey;
    const identity = this.host.minimum().currentIdentity();
    const scope = this.host.currentMoreMenuOwnerScope();
    return (event: TouchEvent): void => {
      if (runtime !== this.host.runtime() || lifecycle !== this.host.runtimeLifecycle() ||
        owner !== this.host.facts().geometry.minimum.ownerKey ||
        scope !== this.host.currentMoreMenuOwnerScope()) return;
      if (event.type === TouchType.Down && (this.host.facts().geometry.directSheet && this.host.paint().visualDirectSheet ||
        this.host.facts().geometry.minimum.preparedRequired && identity !== this.host.minimum().currentIdentity())) return;
      this.handleControlTouch(event);
    };
  }

  private handleControlTouch(event: TouchEvent): void {
    if (this.host.facts().geometry.fixedIsland) return;
    const runtime = this.host.runtime();
    if (DEBUG) {
      if (event.type === TouchType.Down) this.diagnosticControlMoveLogged = false;
      if (event.type === TouchType.Down || event.type === TouchType.Up || event.type === TouchType.Cancel ||
        (event.type === TouchType.Move && !this.diagnosticControlMoveLogged)) {
        if (event.type === TouchType.Move) this.diagnosticControlMoveLogged = true;
        hilog.info(0xD004, 'ReaderControlDiagnostic',
          'stage=control-touch type=%{public}d ready=%{public}s owner=%{public}d input=%{public}s obscured=%{public}s',
          event.type, String(this.host.minimum().inputReady()), runtime?.owner() ?? -1,
          String(this.host.facts().geometry.inputEnabled), String(this.host.facts().geometry.obscured));
      }
    }
    if (!this.host.mounted() || runtime === undefined || !this.host.facts().geometry.inputEnabled ||
      this.host.facts().geometry.obscured) return;
    if (event.type === TouchType.Cancel) {
      if (runtime.owner() >= 0) event.stopPropagation();
      this.acceptVerificationGesture(
        runtime.cancel(this.host.facts().geometry.verification?.observing() === true), 'grabber-cancel');
      return;
    }
    const pointers = event.changedTouches.length > 0 ? event.changedTouches : event.touches;
    if (event.type === TouchType.Down) {
      // A successor measurement fences new gestures, not the original
      // pointer's Move/Up/Cancel while its accepted runtime rebases the axis.
      if ((this.host.intent({ kind: 'inputCurrent' }) as boolean | undefined) === false || !this.host.minimum().inputReady()) return;
      if (pointers.length > 0 && runtime.owner() < 0 && this.host.facts().geometry.temporary.layer === '') {
        this.host.intent({ kind: 'inputActivity' });
        this.inputClock = new ReaderPageInputClock();
        const time = this.inputClock.sample(event.timestamp, readerMotionNowMs());
        if (DEBUG) {
          this.inputMoveCount = 0;
          this.inputResetCount = 0;
          this.inputDownTime = event.timestamp;
          this.inputLastMoveTime = event.timestamp;
        }
        this.acceptVerificationGesture(runtime.down(pointers[0].id, pointers[0].windowY, time), 'grabber-down');
      }
      event.stopPropagation();
      return;
    }
    for (const pointer of pointers) {
      if (pointer.id !== runtime.owner()) continue;
      event.stopPropagation();
      const time = this.inputClock.sample(event.timestamp, readerMotionNowMs());
      if (this.inputClock.resetVelocity) runtime.resetInputVelocity(pointer.id, time);
      if (DEBUG) {
        if (this.inputClock.resetVelocity) this.inputResetCount += 1;
        if (event.type === TouchType.Move) {
          this.inputMoveCount += 1;
          this.inputLastMoveTime = event.timestamp;
        }
        if (event.type === TouchType.Up) hilog.info(0xD004, 'ReaderControlInput',
          'UP id=%{public}d y=%{public}f lastY=%{public}f moves=%{public}d resets=%{public}d downNs=%{public}f moveNs=%{public}f upNs=%{public}f progress=%{public}f',
          pointer.id, pointer.windowY, runtime.lastPointerY(), this.inputMoveCount, this.inputResetCount,
          this.inputDownTime, this.inputLastMoveTime, event.timestamp, this.host.paint().visualExpansionProgress);
      }
      if (event.type === TouchType.Move) this.acceptVerificationGesture(runtime.move(pointer.id, pointer.windowY, time), 'grabber-move');
      if (event.type === TouchType.Up) this.acceptVerificationGesture(
        runtime.up(pointer.id, pointer.windowY, time, this.host.facts().geometry.verification?.observing() === true), 'grabber-release');
      return;
    }
    if (runtime.owner() >= 0) event.stopPropagation();
  }
}
