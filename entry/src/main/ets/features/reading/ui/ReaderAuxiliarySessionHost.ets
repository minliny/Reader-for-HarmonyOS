import type { ReaderControlPlaybackSourceMinimum } from './ReaderControlGeometryTypes';
import type { ReaderControlLaunchSource } from './ReaderControlPanelNativeContract';
import type { UIContext } from '@ohos.arkui.UIContext';
import type { AnimatorResult } from '@ohos.animator';
import type { FrameNode } from '@ohos.arkui.node';
import curves from '@ohos.curves';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { readerMotionNowMs } from '../../../ui/foundation/ReaderMotionClock';
import { READER_CONTROL_OPEN_MS } from '../../../ui/foundation/ProductMotionTiming';
import { readerBeginTransition, readerTransitionFrameSamplingEnabled, readerTransitionsEnabled } from '../../../ui/foundation/ReaderTransitionSignals';
import { readerMotionReducedFadeParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { motionAnimateParam } from '../../../ui/foundation/MotionSpec';
import { readerTransitionLaunchNodes, READER_LAUNCH_PROXY, READER_LAUNCH_SHARP } from '../../../ui/layout/TransitionInvariantEvaluator';
import { ReadingAuxiliaryCapsuleMeasurements, type ReadingCapsuleMeasurement } from '../application/ReadingAuxiliaryFlowBridge';
import { createReaderTtsState, type ReaderTtsState } from '../application/ReaderTtsState';
import { ReaderPageChromeSnapshot } from '../presentation/ReaderPageChromeModel';
import type { ReaderControlCapsuleSpeechFacts, ReaderControlCapsuleVerification } from './ReaderControlCapsuleVerification';
import { readerControlMotionMs } from './ReaderControlMotionPolicy';
import type { ReaderControlPlaybackLaunchProfile } from './ReaderControlPlaybackProfile';
import type { ReaderControlPage } from './ReaderControlRouting';
import { copyReaderControlSessionState, createReaderControlSessionState, dismissReaderControlSession,
  readerControlContentLocation, resumeReaderControlSessionTarget,
  type ReaderControlLocation, type ReaderControlSessionState } from './ReaderControlSessionState';
import type { ReaderControlLayoutSnapshot, ReaderReadingLayoutSnapshot } from './ReaderLayoutGeometry';
import { ReaderPageChromeMeasurements, resolveReaderPageChromeLayout, type ReaderPageChromeLayoutSnapshot } from './ReaderPageChromeLayout';
import type { ReaderPageTurnRenderPage } from './ReaderPageTurnStage';
import { measureReaderSessionCapsule, type ReaderSessionCapsuleMetrics } from './ReaderSessionCapsule';
import { deriveReaderSessionCapsule, type ReaderSessionCapsuleSnapshot,
  type ReaderSessionCapsuleState, type ReaderSessionCapsuleType } from './ReaderSessionCapsuleModel';
import { ReaderSessionLaunchController, READER_SESSION_SOURCE_TRANSFER_DEADLINE_MS, type ReaderSessionLaunchCancelReason,
  type ReaderSessionLaunchIdentity, type ReaderSessionLaunchTransaction } from './ReaderSessionLaunchController';
import { buildReaderSessionLaunchGeometry, READER_SESSION_LAUNCH_CONTROL_RELEASE_MS, READER_SESSION_LAUNCH_DURATION_MS,
  READER_SESSION_LAUNCH_FLIGHT_MS, type ReaderSessionLaunchCurves, type ReaderSessionLaunchGeometry,
  type ReaderSessionLaunchSample } from './ReaderSessionLaunchPresentation';
import { ReaderSessionMorphMeasurements, readerSessionMorphSourceKindForPage,
  type ReaderSessionMorphSourceMeasurement } from './ReaderSessionMorphState';
import type { ReaderAutoPageState, ReaderAutoPageStatus } from './ReaderAutoPageState';
import { ReaderUIFrameCallback } from './ReaderUIFrameCallback';

const SESSION_LAUNCH_CALLBACK_GRACE_MS = 250;

// Construct native easing instances once. All actors read the same sampled
// presentation, so they cannot acquire independent implicit animation clocks.
const LAUNCH_STANDARD = curves.cubicBezierCurve(.2, 0, 0, 1);
const LAUNCH_EASE_OUT = curves.cubicBezierCurve(0, 0, .58, 1);

const READER_SESSION_LAUNCH_CURVES: ReaderSessionLaunchCurves = {
  flight: (progress: number): number => LAUNCH_STANDARD.interpolate(progress),
  expand: (progress: number): number => LAUNCH_STANDARD.interpolate(progress),
  easeOut: (progress: number): number => LAUNCH_EASE_OUT.interpolate(progress),
};

export interface ReaderAuxiliarySessionView {
  readonly read: () => ReaderSessionLaunchTransaction | undefined;
  readonly publish: (launch: ReaderSessionLaunchTransaction | undefined) => void;
  readonly publishControlSource: (source: ReaderControlLaunchSource) => void;
  readonly stageOpacity: () => number;
  readonly setStageOpacity: (opacity: number) => void;
  readonly beginFooterExit: (launch: ReaderSessionLaunchTransaction) => void;
  readonly finalizeFooterExit: () => void;
  readonly clearFooterExit: () => void;
  readonly renderChanged: () => void;
}

export interface ReaderAuxiliarySessionControlSurface {
  readonly layoutKey: () => string;
  readonly hide: () => void;
  readonly restore: (duration: number) => void;
}

export interface ReaderAuxiliarySessionEnvironment {
  readonly ready: () => boolean;
  readonly mounted: () => boolean;
  readonly exiting: () => boolean;
  readonly uiContext: () => UIContext;
  readonly viewportRevision: () => number;
  readonly reducedMotion: () => boolean;
  readonly observing: () => boolean;
  readonly drainPageTurn: () => void;
  readonly updateWindow: () => void;
  readonly speechFacts: (launch: ReaderSessionLaunchTransaction) => ReaderControlCapsuleSpeechFacts | undefined;
  readonly automaticStatus: () => ReaderAutoPageStatus;
  readonly retireBusinessStart: (type: ReaderSessionCapsuleType) => void;
}

export interface ReaderAuxiliarySessionLaunch {
  readonly identity: ReaderSessionLaunchIdentity;
  readonly geometry: ReaderSessionLaunchGeometry;
  readonly originLayoutKey: string;
  readonly controlLocation: ReaderControlLocation;
  readonly minimum: (generation: number) => ReaderControlPlaybackLaunchProfile;
}

export interface ReaderAuxiliaryCapsuleRoute {
  readonly lifecycle: number;
  readonly sourceId: string;
  readonly bookId: string;
}

interface ReaderStaticCapsuleOrigin {
  readonly route: ReaderAuxiliaryCapsuleRoute;
  readonly location: ReaderControlLocation;
}

export interface ReaderAuxiliaryCapsuleFreeze {
  readonly frozen: boolean;
  readonly snapshot: ReaderSessionCapsuleSnapshot | undefined;
}

export interface ReaderAuxiliaryCapsulePresentation {
  readonly phase: () => 'loading' | 'measuring' | 'ready' | 'failed';
  readonly hasPaintedBody: () => boolean;
  readonly obscured: () => boolean;
  readonly blocked: () => boolean;
  readonly active: () => boolean;
  readonly freeze: () => ReaderAuxiliaryCapsuleFreeze;
  readonly pageChromeFrozen: () => boolean;
  readonly measurement: () => ReadingCapsuleMeasurement | undefined;
  readonly publishMeasurement: (receipt: ReadingCapsuleMeasurement) => void;
}

export interface ReaderAuxiliaryCapsuleControlRevisions {
  readonly open: number;
  readonly moduleVisit: number;
}

export interface ReaderAuxiliaryCapsuleControl {
  readonly visible: () => boolean;
  readonly closingForCapsule: () => boolean;
  readonly shellExitArmed: () => boolean;
  readonly currentPage: () => ReaderControlPage;
  readonly layout: (revision: number) => ReaderControlLayoutSnapshot;
  readonly revisions: () => ReaderAuxiliaryCapsuleControlRevisions;
  readonly playbackMinimum: (kind: 'tts' | 'autoPage', revision: number) => ReaderControlPlaybackSourceMinimum;
  readonly visualSession: () => ReaderControlSessionState;
  readonly cancelNavigation: () => void;
  readonly invalidateBackdrop: () => void;
  readonly publishRestoredSession: (restored: ReaderControlSessionState) => void;
}

export interface ReaderAuxiliaryCapsuleChromeAnchor {
  readonly chapterIndex: number;
  readonly pageStart: number | undefined;
  readonly clockText: string;
  readonly renderRevision: number;
}

export interface ReaderAuxiliaryCapsuleChrome {
  readonly continuous: () => boolean;
  readonly continuousProgressText: () => string;
  readonly continuousChrome: (progressText: string) => ReaderPageChromeSnapshot;
  readonly currentTurnPage: () => ReaderPageTurnRenderPage;
  readonly presentedAnchor: () => ReaderAuxiliaryCapsuleChromeAnchor;
  readonly presentedPageChrome: () => ReaderPageChromeSnapshot;
}

export interface ReaderAuxiliaryCapsuleLayoutIdentity {
  readonly width: number;
  readonly height: number;
  readonly scheme: string;
  readonly activeTheme: string;
}

export interface ReaderAuxiliaryCapsuleLayout {
  readonly route: () => ReaderAuxiliaryCapsuleRoute;
  readonly identity: () => ReaderAuxiliaryCapsuleLayoutIdentity;
  readonly paginationSignature: () => string;
  readonly readingLayout: () => ReaderReadingLayoutSnapshot;
  readonly epoch: () => number;
  readonly paletteRevision: () => number;
  readonly appearanceGeneration: () => number;
  readonly suspendAdjacent: () => void;
  readonly invalidateTextures: () => void;
}

export interface ReaderAuxiliaryCapsuleActivity {
  readonly automatic: () => Readonly<ReaderAutoPageState>;
  readonly speech: () => ReaderTtsState;
  readonly inputCurrent: () => boolean;
  readonly pageTurnIdle: () => boolean;
  readonly setSpeechDesiredPlaying: (desired: boolean) => void;
  readonly toggleAutoPage: () => void;
  readonly pauseAutoPage: () => void;
  readonly toggleSpeech: () => void;
}

export interface ReaderAuxiliaryCapsulePorts {
  readonly presentation: ReaderAuxiliaryCapsulePresentation;
  readonly control: ReaderAuxiliaryCapsuleControl;
  readonly chrome: ReaderAuxiliaryCapsuleChrome;
  readonly layout: ReaderAuxiliaryCapsuleLayout;
  readonly activity: ReaderAuxiliaryCapsuleActivity;
}

/** Owns the native capsule launch, moving footer and visibility handoff.
 * Only a current transaction can drive an ArkUI frame or restore controls. */
export class ReaderAuxiliarySessionHost {
  private readonly controller: ReaderSessionLaunchController = new ReaderSessionLaunchController(READER_SESSION_LAUNCH_CURVES);
  private sessionLaunchFramePending: boolean = false;
  private pendingSessionLaunchGeneration: number = 0;
  private sessionLaunchExitGeneration: number = 0;
  private sessionLaunchExitAnimator: AnimatorResult | undefined = undefined;
  private sessionLaunchDeadlineTimer: number = -1;
  private nativeLaunchToken: number = 0;
  private nativeLaunchTimer: number = -1;
  private readonly verification: ReaderControlCapsuleVerification;
  private readonly view: ReaderAuxiliarySessionView;
  private readonly control: ReaderAuxiliarySessionControlSurface;
  private readonly environment: ReaderAuxiliarySessionEnvironment;
  private readonly capsule: ReaderAuxiliaryCapsulePorts | undefined;
  private readonly capsuleMeasurements: ReadingAuxiliaryCapsuleMeasurements = new ReadingAuxiliaryCapsuleMeasurements();
  private readonly morphMeasurements: ReaderSessionMorphMeasurements = new ReaderSessionMorphMeasurements();
  private layoutKey: string = '';
  private minimumProfile: ReaderControlPlaybackLaunchProfile | undefined = undefined;
  private preparedControlSource: ReaderControlLaunchSource | undefined = undefined;
  private flightSourceSample: ReaderSessionLaunchSample | undefined = undefined;
  private flightSpeechState: ReaderTtsState = createReaderTtsState(false);
  private flightAutoStatus: ReaderAutoPageStatus = 'stopped';
  private flightControlState: ReaderControlSessionState = createReaderControlSessionState();
  private staticOrigin: ReaderStaticCapsuleOrigin | undefined = undefined;
  private flightChromeAnchor: string = '';
  private flightChrome: ReaderPageChromeSnapshot = new ReaderPageChromeSnapshot('', '', '', '', true, 96, 24);
  private topExit: number = 0;
  private dockExit: number = 0;
  private launchMotionWaiters: (() => void)[] = [];

  constructor(verification: ReaderControlCapsuleVerification, view: ReaderAuxiliarySessionView,
    control: ReaderAuxiliarySessionControlSurface, environment: ReaderAuxiliarySessionEnvironment,
    capsule?: ReaderAuxiliaryCapsulePorts) {
    this.verification = verification;
    this.view = view;
    this.control = control;
    this.environment = environment;
    this.capsule = capsule;
  }

  get sourceMinimum(): ReaderControlPlaybackLaunchProfile | undefined { return this.minimumProfile; }

  get sourceSample(): ReaderSessionLaunchSample | undefined { return this.flightSourceSample; }

  admitControlSource(source: ReaderControlLaunchSource): void {
    if (source.generation !== this.view.read()?.generation) return;
    this.preparedControlSource = source;
    this.view.publishControlSource(source);
  }

  get sourceTtsState(): ReaderTtsState { return this.flightSpeechState; }
  get sourceAutoStatus(): ReaderAutoPageStatus { return this.flightAutoStatus; }
  get sourceControl(): ReaderControlSessionState { return this.flightControlState; }

  private capsulePorts(): ReaderAuxiliaryCapsulePorts {
    if (this.capsule === undefined) throw new Error('READING_CAPSULE_PORTS_NOT_CONNECTED');
    return this.capsule;
  }

  shouldShowSessionCapsule(): boolean {
    return this.view.read() !== undefined || this.sessionCapsuleSnapshot() !== undefined;
  }

  sessionCapsuleType(): ReaderSessionCapsuleType {
    return this.view.read()?.geometry.type ?? this.sessionCapsuleSnapshot()?.type ?? 'autoPage';
  }

  sessionCapsuleState(): ReaderSessionCapsuleState {
    return this.view.read() !== undefined ? this.sessionLaunchBusinessStatus() :
      this.sessionCapsuleSnapshot()?.sessionState ?? 'paused';
  }

  sessionLaunchBusinessStatus(): ReaderSessionCapsuleState {
    const launch = this.view.read();
    if (launch === undefined) return 'paused';
    if (launch.businessStatus === 'preparing') return 'preparing';
    const activity = this.capsulePorts().activity;
    if (launch.geometry.type === 'autoPage') return activity.automatic().status === 'running' ? 'playing' : 'paused';
    return activity.speech().status === 'playing' ? 'playing' :
      activity.speech().status === 'preparing' || activity.speech().status === 'resuming' ? 'preparing' : 'paused';
  }

  sessionCapsuleCountdown(): number {
    return this.sessionCapsuleSnapshot()?.countdown ?? 0;
  }

  sessionCapsuleSnapshot(): ReaderSessionCapsuleSnapshot | undefined {
    const freeze = this.capsulePorts().presentation.freeze();
    if (freeze.frozen) return freeze.snapshot;
    return this.liveSessionCapsuleSnapshot();
  }

  liveSessionCapsuleSnapshot(ignoreClosingControl: boolean = false): ReaderSessionCapsuleSnapshot | undefined {
    const ports = this.capsulePorts();
    return deriveReaderSessionCapsule({
      mounted: this.environment.mounted(),
      exitRequested: this.environment.exiting(),
      // The visible page remains mounted while a hidden neighbour is measured.
      pageReady: ports.presentation.phase() === 'ready' ||
        (ports.presentation.phase() !== 'failed' && ports.presentation.hasPaintedBody()),
      controlObscured: ports.presentation.obscured(),
      interactionBlocked: ports.presentation.blocked(),
      controlVisible: !ignoreClosingControl && ports.control.visible() &&
        !ports.control.closingForCapsule() && !ports.control.shellExitArmed(),
      autoPageStatus: ports.activity.automatic().status,
      autoPageRemainingSeconds: ports.activity.automatic().remainingSeconds,
      ttsStatus: ports.activity.speech().status,
    });
  }

  toggleSessionCapsule(): void {
    const activity = this.capsulePorts().activity;
    if (!activity.inputCurrent() || !activity.pageTurnIdle()) return;
    const launch = this.view.read();
    if (launch !== undefined) {
      if (launch.ownership !== 'stage') return;
      const desired = launch.businessStatus === 'preparing' ? !launch.desiredPlaying : this.sessionLaunchBusinessStatus() !== 'playing';
      this.desirePlaying(launch.generation, desired);
      if (launch.geometry.type === 'tts') activity.setSpeechDesiredPlaying(desired);
      if (launch.businessStatus === 'preparing') return;
      if (launch.geometry.type === 'autoPage') {
        if (desired && activity.automatic().status === 'paused') activity.toggleAutoPage();
        else if (!desired && activity.automatic().status === 'running') activity.pauseAutoPage();
      } else {
        if (desired && (activity.speech().status === 'paused' || activity.speech().status === 'interrupted')) activity.toggleSpeech();
        else if (!desired && activity.speech().status === 'playing') activity.toggleSpeech();
      }
      return;
    }
    const snapshot = this.sessionCapsuleSnapshot();
    if (snapshot?.type === 'autoPage') activity.toggleAutoPage();
    else if (snapshot?.type === 'tts') activity.toggleSpeech();
  }

  private currentCapsuleMeasurement(type: ReaderSessionCapsuleType): ReadingCapsuleMeasurement | undefined {
    const receipt = this.capsulePorts().presentation.measurement();
    return receipt?.kind === type && receipt.identity === this.sessionCapsuleMeasurementIdentity(type) ? receipt : undefined;
  }

  activeSessionCapsuleWidth(): number {
    const type = this.sessionCapsuleType();
    const receipt = this.currentCapsuleMeasurement(type);
    const minimum = this.sessionCapsuleMetrics(type).width;
    return receipt !== undefined && receipt.width > 0 ? Math.max(receipt.width, minimum) : minimum;
  }

  activeSessionCapsuleHeight(): number {
    const type = this.sessionCapsuleType();
    const minimum = this.sessionCapsuleMetrics(type).targetHeight;
    const receipt = this.currentCapsuleMeasurement(type);
    return receipt !== undefined && receipt.height > 0 ? Math.max(receipt.height, minimum) : minimum;
  }

  sessionCapsuleMetrics(type: ReaderSessionCapsuleType = 'autoPage'): ReaderSessionCapsuleMetrics {
    this.environment.viewportRevision();
    return measureReaderSessionCapsule(this.environment.uiContext(), type, ReaderWindowCoordinator.metrics().systemFontScale);
  }

  sessionCapsuleLayout(): ReaderPageChromeLayoutSnapshot {
    return resolveReaderPageChromeLayout(this.capsulePorts().layout.readingLayout(), new ReaderPageChromeMeasurements(
      0, 0, 0, 0, 0, 0, 0, 0, true, this.activeSessionCapsuleWidth(), this.activeSessionCapsuleHeight()));
  }

  sessionCapsuleMeasurementIdentity(type: ReaderSessionCapsuleType): string {
    const ports = this.capsulePorts();
    const generation = type === 'tts' ? ports.activity.speech().sessionGeneration : ports.activity.automatic().generation;
    return JSON.stringify([type, generation, this.sessionLaunchLayoutKey(), ports.layout.appearanceGeneration()]);
  }

  private capsuleMeasurementCurrent(identity: string, type: ReaderSessionCapsuleType): boolean {
    return this.capsulePorts().presentation.active() && this.view.read() === undefined &&
      this.sessionCapsuleSnapshot()?.type === type && identity === this.sessionCapsuleMeasurementIdentity(type);
  }

  onSessionCapsuleMeasured(identity: string, type: ReaderSessionCapsuleType, width: number, height: number): void {
    const view = this.capsulePorts().presentation;
    this.publishCapsuleMeasurement(this.capsuleMeasurements.observe(type, identity, width, height,
      (key: string, kind: ReaderSessionCapsuleType): boolean => this.capsuleMeasurementCurrent(key, kind),
      (): boolean => view.pageChromeFrozen(), (): ReadingCapsuleMeasurement | undefined => view.measurement()));
  }

  flushCapsuleMeasurement(): void {
    this.publishCapsuleMeasurement(this.capsuleMeasurements.flush(
      (key: string, kind: ReaderSessionCapsuleType): boolean => this.capsuleMeasurementCurrent(key, kind),
      (): ReadingCapsuleMeasurement | undefined => this.capsulePorts().presentation.measurement()));
  }

  retirePendingCapsuleMeasurement(): void { this.capsuleMeasurements.retirePending(); }

  private publishCapsuleMeasurement(receipt: ReadingCapsuleMeasurement | undefined): void {
    if (receipt === undefined) return;
    this.capsulePorts().presentation.publishMeasurement(receipt);
    this.view.renderChanged();
  }

  sessionLaunchLayoutKey(): string {
    this.environment.viewportRevision();
    const layout = this.capsulePorts().layout;
    const route = layout.route();
    const sizeAndPalette = layout.identity();
    return `${route.lifecycle}|${route.sourceId}|${route.bookId}|${sizeAndPalette.width}|${sizeAndPalette.height}|` +
      `${layout.paginationSignature()}|${sizeAndPalette.scheme}|${sizeAndPalette.activeTheme}|${ReaderWindowCoordinator.metrics().revision}`;
  }

  private sessionLaunchMeasurementKey(): string {
    const control = this.capsulePorts().control;
    const layout = control.layout(this.environment.viewportRevision());
    const launchLayout = this.sessionLaunchLayoutKey();
    const revisions = control.revisions();
    return `${launchLayout}|${revisions.open}|${revisions.moduleVisit}|` +
      `${layout.fullPanelWidth}|${layout.fullPanelHeight}|${layout.topBarTop}|${layout.dockBottomGap}|${layout.minimumKey}`;
  }

  admitSessionMorphSourceMeasurement(measurement: ReaderSessionMorphSourceMeasurement): void {
    if (this.view.read()?.ownership === 'stage') return;
    this.morphMeasurements.admit(measurement, (): string => this.sessionLaunchMeasurementKey());
  }

  noteShellExitDistances(topExit: number, dockExit: number): void {
    this.topExit = topExit;
    this.dockExit = dockExit;
  }

  /** Start from the exact visible native source before either business actor
   * dispatches. A stale geometry witness leaves the source available. */
  beginSessionCapsuleMorph(type: ReaderSessionCapsuleType): boolean {
    const launch = this.view.read();
    if (launch?.ownership === 'stage') return launch.geometry.type === type;
    if (launch?.ownership === 'handoffPending') return false;
    if (launch !== undefined) this.finish();

    const ports = this.capsulePorts();
    if (!this.environment.ready() || !ports.control.visible() || ports.presentation.obscured()) return false;
    ports.control.cancelNavigation();
    const kind = readerSessionMorphSourceKindForPage(ports.control.currentPage());
    if (kind === undefined || (type === 'tts') !== (kind === 'quickTts' || kind === 'fullTtsPlayback')) return false;
    const minimum = ports.control.playbackMinimum(type, this.environment.viewportRevision());
    if (minimum.required && minimum.receipt === undefined) return false;
    const source = this.morphMeasurements.current(kind, (): string => this.sessionLaunchMeasurementKey());
    if (source === undefined) {
      hilog.warn(0x0000, 'ReaderSessionLaunch', 'session launch retained source: measurement not current');
      return false;
    }
    const capsule = this.sessionCapsuleMetrics(type);
    const receipt = this.currentCapsuleMeasurement(type);
    const width = receipt !== undefined && receipt.width > 0 ? Math.max(receipt.width, capsule.width) : capsule.width;
    const target = resolveReaderPageChromeLayout(ports.layout.readingLayout(), new ReaderPageChromeMeasurements(
      0, 0, 0, 0, 0, 0, 0, 0, true, width, capsule.targetHeight));
    const geometry = buildReaderSessionLaunchGeometry({
      source, fixedIsland: true, targetLeft: target.sessionX,
      targetTop: target.sessionY + (capsule.targetHeight - capsule.paintHeight) / 2,
      capsuleWidth: width, capsuleHeight: capsule.paintHeight,
      topBarExitDistance: this.topExit, dockExitDistance: this.dockExit,
    });
    if (geometry === undefined || this.topExit <= 0 || this.dockExit <= 0) return false;
    const route = ports.layout.route();
    const identity: ReaderSessionLaunchIdentity = {
      lifecycle: route.lifecycle, bookIdentity: `${route.sourceId}:${route.bookId}`,
      moduleVisit: ports.control.revisions().moduleVisit, viewportRevision: this.environment.viewportRevision(),
      scrollRevision: source.revision, layoutRevision: ports.layout.epoch(),
      paletteRevision: ports.layout.paletteRevision(), fontRevision: ports.layout.appearanceGeneration(),
      sourceRevision: source.revision, sourceActorId: source.actorId,
    };
    if (ports.chrome.continuous()) {
      const chrome = ports.chrome.continuousChrome(ports.chrome.continuousProgressText());
      this.flightChrome = new ReaderPageChromeSnapshot(chrome.topStartText, chrome.topEndText,
        chrome.bottomStartText, chrome.bottomEndText, true, width, capsule.targetHeight, chrome.batteryPercent);
    } else {
      const page = ports.chrome.currentTurnPage();
      this.flightChrome = new ReaderPageChromeSnapshot(page.chromeTopStartText, page.chromeTopEndText,
        page.chromeBottomStartText, page.chromeBottomEndText, true, width, capsule.targetHeight, page.chromeBatteryPercent);
    }
    this.flightSpeechState = ports.activity.speech();
    this.flightAutoStatus = ports.activity.automatic().status;
    this.flightControlState = copyReaderControlSessionState(ports.control.visualSession());
    const request: ReaderAuxiliarySessionLaunch = {
      identity, geometry, originLayoutKey: this.sessionLaunchLayoutKey(),
      controlLocation: readerControlContentLocation(this.flightControlState),
      minimum: (generation: number): ReaderControlPlaybackLaunchProfile => ({
        generation, kind, requiresNaturalProfile: minimum.required, receipt: minimum.receipt,
      }),
    };
    if (!this.begin(request)) return false;
    ports.layout.suspendAdjacent();
    ports.layout.invalidateTextures();
    ports.control.invalidateBackdrop();
    this.present();
    return true;
  }

  sessionLaunchRenderWorkBlocked(): boolean {
    const launch = this.view.read();
    return launch !== undefined && launch.ownership !== 'released' && !launch.sample.settled && !launch.sample.finished;
  }

  waitForLaunchMotion(): Promise<void> {
    if (!this.sessionLaunchRenderWorkBlocked()) return Promise.resolve();
    return new Promise<void>((resolve: () => void): void => {
      this.launchMotionWaiters.push(resolve);
    });
  }

  private flushLaunchMotionWaiters(): void {
    if (this.sessionLaunchRenderWorkBlocked() || this.launchMotionWaiters.length === 0) return;
    const waiters = this.launchMotionWaiters.splice(0, this.launchMotionWaiters.length);
    for (const resolve of waiters) resolve();
  }

  sessionLaunchAllowsControlInput(): boolean {
    const ownership = this.view.read()?.ownership;
    return ownership !== 'stage' && ownership !== 'handoffPending';
  }

  sessionChromeForPresentation(continuousProgressText: string): ReaderPageChromeSnapshot {
    const ports = this.capsulePorts();
    if (ports.chrome.continuous() && !ports.presentation.pageChromeFrozen()) {
      return ports.chrome.continuousChrome(continuousProgressText);
    }
    const page = ports.chrome.presentedAnchor();
    const anchor = `${page.chapterIndex}|${page.pageStart}|${page.clockText}|${page.renderRevision}`;
    if (anchor !== this.flightChromeAnchor && !ports.presentation.pageChromeFrozen()) {
      this.flightChromeAnchor = anchor;
      this.flightChrome = ports.chrome.presentedPageChrome();
    }
    return this.flightChrome;
  }

  reconcileCapsuleLayout(): void {
    const retired = this.reconcileLayout();
    if (retired !== undefined) this.rememberStaticSessionCapsuleOrigin(retired.geometry.type, this.flightControlState);
  }

  rememberBackgroundCapsuleOrigin(): void {
    const launch = this.view.read();
    if (launch?.ownership === 'stage' && this.liveSessionCapsuleSnapshot(true)?.type === launch.geometry.type) {
      this.rememberStaticSessionCapsuleOrigin(launch.geometry.type, this.flightControlState);
    }
  }

  rememberStaticSessionCapsuleOrigin(type: ReaderSessionCapsuleType, controls: ReaderControlSessionState): void {
    const location = readerControlContentLocation(controls);
    if (location.level !== 'secondary' || location.module !== type) return;
    this.staticOrigin = { route: this.capsulePorts().layout.route(), location };
  }

  clearStaticCapsuleOrigin(type?: ReaderSessionCapsuleType): void {
    if (type === undefined || this.staticOrigin?.location.module === type) this.staticOrigin = undefined;
  }

  consumeStaticCapsuleOrigin(): ReaderControlLocation | undefined {
    const origin = this.staticOrigin;
    this.staticOrigin = undefined;
    if (origin === undefined) return undefined;
    const route = this.capsulePorts().layout.route();
    return origin.route.lifecycle === route.lifecycle && origin.route.sourceId === route.sourceId &&
      origin.route.bookId === route.bookId &&
      this.liveSessionCapsuleSnapshot()?.type === origin.location.module ? origin.location : undefined;
  }

  rememberCapsuleOnControlDismiss(type: ReaderSessionCapsuleType | undefined, controls: () => ReaderControlSessionState): void {
    this.clearStaticCapsuleOrigin();
    const activeType = type ?? this.liveSessionCapsuleSnapshot(true)?.type;
    if (activeType !== undefined) this.rememberStaticSessionCapsuleOrigin(activeType, controls());
  }

  restoreCapsuleControl(durationMs: number): void {
    const hidden = dismissReaderControlSession(this.flightControlState, 0);
    const restored = resumeReaderControlSessionTarget(hidden, readerControlContentLocation(this.flightControlState), durationMs);
    if (restored.transition !== undefined) {
      // Keep the module pose on the original open clock during handoff.
      restored.transition.kind = 'open';
      restored.transition.intent = 'forward';
    }
    this.capsulePorts().control.publishRestoredSession(restored);
  }

  layoutCurrent(): boolean { return this.layoutKey === this.control.layoutKey(); }

  begin(request: ReaderAuxiliarySessionLaunch): boolean {
    this.layoutKey = request.originLayoutKey;
    this.view.setStageOpacity(1);
    this.sessionLaunchExitGeneration += 1;
    const admission = this.controller.begin(request.identity, request.geometry, readerMotionNowMs(), this.environment.reducedMotion());
    this.flightSourceSample = admission?.sample;
    this.view.publish(admission);
    const launch = this.view.read();
    if (launch === undefined) return false;
    if (readerTransitionsEnabled()) readerBeginTransition({ kind: 'launch', action: request.geometry.type,
      subject: 'reader-session-launch', scope: 'reader-session-launch',
      nodes: readerTransitionLaunchNodes(request.identity.sourceActorId), staticMotion: this.environment.reducedMotion() });
    this.verification.begin(launch, request.controlLocation, this.environment.reducedMotion());
    this.minimumProfile = request.minimum(launch.generation);
    return true;
  }

  present(): void {
    AppStorage.setOrCreate<boolean>('readerSessionChromeOverlayActive', true);
    this.view.renderChanged();
    const launch = this.view.read();
    if (launch === undefined) return;
    if (launch.sourceTransfer !== 'presenting') this.armSourceTransferDeadline(launch.generation);
    else if (!launch.sample.controlsPresented) this.control.hide();
    this.environment.updateWindow();
    const current = this.view.read();
    if (current !== undefined) this.scheduleFrame(current.generation);
  }

  acknowledgeAutomatic(generation: number, pause: () => void): boolean {
    if (!this.controller.mayStartBusiness(generation)) {
      pause();
      this.controller.acknowledgeBusiness(generation, 'paused');
      this.view.publish(this.controller.snapshot());
      return false;
    }
    this.controller.acknowledgeBusiness(generation, 'playing');
    this.view.publish(this.controller.snapshot());
    const launch = this.view.read();
    if (launch !== undefined) this.verification.ownerState('business-ack', launch);
    return true;
  }

  desirePlaying(generation: number, desired: boolean): void {
    this.controller.setDesiredPlaying(generation, desired);
    this.view.publish(this.controller.snapshot());
  }

  acknowledgeSpeech(previous: ReaderSessionLaunchTransaction, status: 'playing' | 'paused',
    speechFacts: (launch: ReaderSessionLaunchTransaction) => ReaderControlCapsuleSpeechFacts | undefined): void {
    if (!this.controller.acknowledgeBusiness(previous.generation, status)) return;
    const acknowledged = this.controller.snapshot();
    if (acknowledged === undefined) return;
    if (acknowledged !== previous) this.view.publish(acknowledged);
    this.verification.ownerState('business-ack', acknowledged, speechFacts(acknowledged));
  }

  reduceMotion(): void {
    const launch = this.view.read();
    if (!this.environment.reducedMotion() || launch === undefined) return;
    if (launch.ownership === 'handoffPending') {
      this.finishHandoff(launch.generation);
      return;
    }
    if (launch.ownership !== 'stage') {
      this.finish();
      return;
    }
    if (!launch.sample.finished) this.verification.finish(launch.generation, 'reduce-motion');
    const updated = this.controller.setReduceMotion(true);
    this.view.publish(updated);
    if (updated?.sourceTransfer !== 'presenting') return;
    this.control.hide();
    AppStorage.setOrCreate<boolean>('readerSessionChromeOverlayActive', true);
    this.view.renderChanged();
    this.environment.updateWindow();
  }

  private finishHandoff(generation: number): void {
    const launch = this.view.read();
    if (launch?.generation !== generation || launch.ownership !== 'handoffPending') return;
    // The live controls own the endpoint. The retired source rectangle never
    // turns into a readiness receipt for a later layout.
    this.control.restore(0);
    this.finish();
  }

  cancel(reason: ReaderSessionLaunchCancelReason): void {
    const current = this.view.read();
    if (current?.ownership !== 'stage') return;
    if (current.sourceTransfer !== 'presenting') {
      if (reason === 'stop' || reason === 'failure') this.environment.retireBusinessStart(current.geometry.type);
      this.finish();
      return;
    }
    const launch = this.controller.cancel(reason);
    if (launch === undefined) return;
    this.publishLaunchFrame(launch);
    this.verification.ownerState('cancel-request', launch, this.environment.speechFacts(launch),
      launch.geometry.type === 'autoPage' ? this.environment.automaticStatus() : undefined);
    this.verification.finish(launch.generation, reason);
    if (reason === 'stop' || reason === 'failure') this.environment.retireBusinessStart(launch.geometry.type);
    if (launch.ownership === 'released') { this.finish(); return; }
    if (reason === 'stop') {
      this.view.beginFooterExit(launch);
      if (launch.sample.finished) {
        AppStorage.setOrCreate<boolean>('readerSessionChromeOverlayActive', true);
        this.view.renderChanged();
      }
    }
    if (launch.ownership === 'handoffPending') {
      if (readerTransitionsEnabled()) readerBeginTransition({ kind: 'launch', action: launch.geometry.type,
        subject: 'reader-session-launch-handoff', scope: 'reader-session-launch-handoff',
        nodes: readerTransitionLaunchNodes(launch.identity.sourceActorId), launchHandoff: true });
      if (!this.layoutCurrent()) {
        this.finishHandoff(launch.generation);
        return;
      }
      const duration = readerControlMotionMs(READER_CONTROL_OPEN_MS, this.environment.reducedMotion());
      this.armDeadline(duration, (): void => this.finishHandoff(launch.generation));
      this.control.restore(duration);
      this.environment.updateWindow();
    } else this.fadeExit(launch.generation);
  }

  private fallbackSourceTransfer(generation: number): void {
    const launch = this.view.read();
    if (launch?.generation !== generation || launch.ownership !== 'stage' || launch.sourceTransfer === 'presenting') return;
    const type = launch.geometry.type;
    this.rememberStaticSessionCapsuleOrigin(type, this.flightControlState);
    this.control.hide();
    this.finish();
  }

  onOriginalSourceRetired(generation: number, actorId: string): void {
    void Promise.resolve().then((): void => this.confirmOriginalRetired(generation, actorId));
  }

  onSourceReady(generation: number): void {
    if (!this.environment.mounted()) return;
    const current = this.view.read();
    if (current?.generation !== generation || current.ownership !== 'handoffPending') return;
    if (!this.layoutCurrent()) {
      this.finishHandoff(generation);
      return;
    }
    if (!this.controller.confirmHandoffReady(generation)) return;
    this.view.publish(this.controller.snapshot());
    const launch = this.view.read();
    if (launch !== undefined) this.verification.ownerState('handoff-ready', launch, this.environment.speechFacts(launch),
      launch.geometry.type === 'autoPage' ? this.environment.automaticStatus() : undefined);
    this.fadeExit(generation);
  }

  reconcileLayout(): ReaderSessionLaunchTransaction | undefined {
    const launch = this.view.read();
    if (launch === undefined || this.layoutCurrent()) return undefined;
    if (launch.ownership === 'handoffPending') {
      this.finishHandoff(launch.generation);
    } else if (launch.ownership === 'stage' && !launch.sample.finished) {
      this.cancel('sourceChanged');
    } else {
      this.finish();
      if (launch.ownership === 'stage') return launch;
    }
    return undefined;
  }

  finish(released?: ReaderSessionLaunchTransaction): void {
    this.clearDeadline();
    this.verification.discardHandoffFade();
    this.cancelExitAnimator();
    const launch = released ?? this.view.read();
    if (launch !== undefined) {
      this.verification.ownerState('retired', launch, this.environment.speechFacts(launch),
        launch.geometry.type === 'autoPage' ? this.environment.automaticStatus() : undefined);
      this.verification.finish(launch.generation, launch.cancelReason ?? 'retired');
    }
    this.sessionLaunchExitGeneration += 1;
    this.controller.dispose();
    this.view.publish(undefined);
    this.flushLaunchMotionWaiters();
    this.flightSourceSample = undefined;
    this.minimumProfile = undefined;
    this.preparedControlSource = undefined;
    this.sessionLaunchFramePending = false;
    this.cancelNativeLaunch();
    this.view.setStageOpacity(1);
    this.view.clearFooterExit();
    AppStorage.setOrCreate<boolean>('readerSessionChromeOverlayActive', false);
    if (launch !== undefined) this.view.renderChanged();
    if (this.environment.mounted() && !this.environment.exiting()) {
      this.environment.updateWindow();
      this.environment.drainPageTurn();
    }
  }

  private publishLaunchFrame(launch: ReaderSessionLaunchTransaction): void {
    this.view.publish(launch);
    this.flushLaunchMotionWaiters();
  }

  private clearNativeLaunchTimer(): void {
    if (this.nativeLaunchTimer >= 0) {
      clearTimeout(this.nativeLaunchTimer);
      this.nativeLaunchTimer = -1;
    }
  }

  private cancelNativeLaunch(): void {
    this.nativeLaunchToken += 1;
    this.clearNativeLaunchTimer();
  }

  private cancelExitAnimator(): void {
    const animator = this.sessionLaunchExitAnimator;
    this.sessionLaunchExitAnimator = undefined;
    animator?.cancel();
  }

  private clearDeadline(): void {
    this.cancelNativeLaunch();
    if (this.sessionLaunchDeadlineTimer >= 0) clearTimeout(this.sessionLaunchDeadlineTimer);
    this.sessionLaunchDeadlineTimer = -1;
  }

  private armDeadline(durationMs: number, action: () => void): void {
    this.clearDeadline();
    this.sessionLaunchDeadlineTimer = setTimeout(action, durationMs + SESSION_LAUNCH_CALLBACK_GRACE_MS);
  }

  private armSourceTransferDeadline(generation: number): void {
    this.clearDeadline();
    this.sessionLaunchDeadlineTimer = setTimeout((): void => {
      this.sessionLaunchDeadlineTimer = -1;
      this.fallbackSourceTransfer(generation);
    }, READER_SESSION_SOURCE_TRANSFER_DEADLINE_MS);
  }

  private scheduleFrame(generation: number): void {
    const active = this.view.read();
    if ((this.sessionLaunchFramePending && this.pendingSessionLaunchGeneration === generation) ||
      !this.controller.isCurrent(generation) || (active?.sourceTransfer === 'presenting' && active.sample.finished)) return;
    this.sessionLaunchFramePending = true;
    this.pendingSessionLaunchGeneration = generation;
    const queuedMs = this.verification.queuedFrameTime(generation);
    this.environment.uiContext().postFrameCallback(new ReaderUIFrameCallback((frameTimeNs: number): void => {
      const enteredMs = queuedMs === undefined ? undefined : readerMotionNowMs();
      if (this.pendingSessionLaunchGeneration !== generation) return;
      this.sessionLaunchFramePending = false;
      if (!this.environment.ready() || !this.controller.isCurrent(generation)) return;
      if (!this.layoutCurrent()) {
        this.cancel('sourceChanged'); return;
      }
      const previous = this.view.read();
      const tick = readerMotionNowMs();
      if (previous === undefined) return;
      if (this.environment.observing())
        this.verification.read(this.environment.uiContext(), previous, frameTimeNs, queuedMs, enteredMs, tick);
      if (previous.sourceTransfer !== 'presenting') {
        this.advanceSourceTransfer(previous, tick);
        return;
      }
      const next = this.controller.advance(generation, tick);
      if (next === undefined) return;
      this.publishLaunchFrame(next);
      this.verification.update(next, tick, previous);
      if (previous?.sample.settled !== true && next.sample.settled && this.environment.observing()) {
        const endpointQueuedMs = this.verification.queuedFrameTime(generation);
        this.environment.uiContext().postFrameCallback(new ReaderUIFrameCallback((endpointNs: number): void => {
          const endpointEnteredMs = endpointQueuedMs === undefined ? undefined : readerMotionNowMs();
          const current = this.view.read();
          if (current?.generation !== generation || current.ownership !== 'stage') return;
          this.verification.read(this.environment.uiContext(), current, endpointNs,
            endpointQueuedMs, endpointEnteredMs);
          this.verification.finish(generation, 'visual-settled');
        }));
      }
      if (!previous?.sample.settled && next.sample.settled) this.environment.drainPageTurn();
      if (previous?.sample.controlsPresented && !next.sample.controlsPresented) {
        this.control.hide();
        this.verification.ownerState('panel-hidden', next);
      }
      if (previous?.sample.controlsPresented !== next.sample.controlsPresented || next.sample.finished) {
        this.environment.updateWindow();
      }
      if (!next.sample.finished) this.scheduleFrame(generation);
    }));
  }

  private confirmOriginalRetired(generation: number, actorId: string): void {
    const launch = this.view.read();
    if (launch?.generation !== generation || launch.sourceTransfer !== 'retiringSource' ||
      launch.identity.sourceActorId !== actorId || !this.environment.ready() || !this.layoutCurrent()) return;
    this.advanceSourceTransfer(launch, readerMotionNowMs());
  }

  private advanceSourceTransfer(previous: ReaderSessionLaunchTransaction, tick: number): void {
    const context = this.environment.uiContext();
    const source = this.preparedControlSource;
    const proxyReady = this.receivesLayout(context, READER_LAUNCH_PROXY) && (!previous.sample.sourceNeeded ||
      (source !== undefined && source.generation === previous.generation && source.current() &&
        this.receivesLayout(context, READER_LAUNCH_SHARP)));
    const sourceRetired = previous.sourceTransfer === 'retiringSource' &&
      this.originalHasRetired(context, previous.identity.sourceActorId);
    const outcome = this.controller.confirmSourceTransfer(previous.generation, tick, proxyReady, sourceRetired);
    if (outcome === 'fallback') {
      this.fallbackSourceTransfer(previous.generation);
      return;
    }
    const admitted = this.controller.snapshot();
    if (admitted === undefined || admitted.generation !== previous.generation || outcome === 'stale') return;
    if (admitted !== previous) {
      this.publishLaunchFrame(admitted);
      this.verification.update(admitted, tick, previous);
    }
    if (outcome === 'present') {
      this.clearDeadline();
      if (!admitted.sample.controlsPresented) {
        this.control.hide();
        this.environment.updateWindow();
        this.environment.drainPageTurn();
      }
      if (!this.environment.observing() && !readerTransitionFrameSamplingEnabled() && !this.environment.reducedMotion()) {
        this.startNativeLaunchChain(previous.generation, tick);
        return;
      }
    }
    this.scheduleFrame(previous.generation);
  }

  private startNativeLaunchChain(generation: number, startTickMs: number): void {
    const token = ++this.nativeLaunchToken;
    this.clearNativeLaunchTimer();
    const stillActive = (): boolean => token === this.nativeLaunchToken && this.environment.ready() &&
      this.controller.isCurrent(generation) && this.layoutCurrent();
    const runPhase = (
      targetElapsedMs: number,
      durationMs: number,
      curve: Curve | curves.ICurve,
      onPhaseDone: () => void,
    ): void => {
      if (!stillActive()) return;
      let done = false;
      const complete = (): void => {
        if (done) return;
        done = true;
        this.clearNativeLaunchTimer();
        if (stillActive()) onPhaseDone();
      };
      const advance = (): void => {
        if (!stillActive()) return;
        const next = this.controller.advance(generation, startTickMs + targetElapsedMs);
        if (next !== undefined) this.publishLaunchFrame(next);
      };
      this.nativeLaunchTimer = setTimeout(complete, durationMs + 80);
      try {
        this.environment.uiContext().animateTo({ duration: durationMs, curve, onFinish: complete }, advance);
      } catch (_) {
        advance();
        complete();
      }
    };
    const phase1Ms = READER_SESSION_LAUNCH_CONTROL_RELEASE_MS;
    const phase2Ms = READER_SESSION_LAUNCH_FLIGHT_MS - READER_SESSION_LAUNCH_CONTROL_RELEASE_MS;
    const phase3Ms = READER_SESSION_LAUNCH_DURATION_MS - READER_SESSION_LAUNCH_FLIGHT_MS;
    const standardCurve = curves.cubicBezierCurve(0.2, 0, 0, 1);
    runPhase(READER_SESSION_LAUNCH_CONTROL_RELEASE_MS, phase1Ms, standardCurve, (): void => {
      this.control.hide();
      this.environment.updateWindow();
      runPhase(READER_SESSION_LAUNCH_FLIGHT_MS, phase2Ms, Curve.EaseOut, (): void => {
        runPhase(READER_SESSION_LAUNCH_DURATION_MS, phase3Ms, standardCurve, (): void => {
          this.environment.drainPageTurn();
          this.environment.updateWindow();
        });
      });
    });
  }

  private receivesLayout(context: UIContext, id: string): boolean {
    try {
      const node = context.getAttachedFrameNodeById(id);
      if (node === null || node.isDisposed() || !node.isAttached()) return false;
      const size = node.getMeasuredSize();
      return Number(size.width) > 0 && Number(size.height) > 0;
    } catch (_) { return false; }
  }

  private originalHasRetired(context: UIContext, id: string): boolean {
    try {
      let node: FrameNode | null = context.getAttachedFrameNodeById(id);
      let depth = 0;
      while (node !== null && depth < 64) {
        if (node.isDisposed() || !node.isAttached() || !node.isVisible() || node.getOpacity() <= 0) return true;
        node = node.getParent();
        depth += 1;
      }
      return depth === 0;
    } catch (_) { return false; }
  }

  private fadeExit(generation: number): void {
    const exit = ++this.sessionLaunchExitGeneration;
    const launch = this.view.read();
    const viewportRevision = this.environment.viewportRevision();
    const ownsExit = (): boolean => exit === this.sessionLaunchExitGeneration &&
      this.view.read()?.generation === generation;
    const canObserveFade = (): boolean => this.environment.ready() &&
      this.environment.viewportRevision() === viewportRevision && ownsExit() &&
      this.view.read()?.ownership === 'exitPending';
    const reducedMotion = this.environment.reducedMotion();
    const ui = this.environment.ready() ? this.environment.uiContext() : undefined;
    const observingFade = !reducedMotion && ui !== undefined && launch?.generation === generation && canObserveFade() &&
      this.verification.beginHandoffFade(ui, launch);
    const finish = (): void => {
      if (!ownsExit()) return;
      const released = this.controller.finishExit(generation);
      if (released && ui !== undefined && observingFade && canObserveFade()) {
        this.verification.finishHandoffFade(ui, generation);
      }
      this.finish(released ? this.controller.snapshot() : undefined);
    };
    if (ui === undefined) { finish(); return; }
    const parameters = reducedMotion ? readerMotionReducedFadeParam(finish) :
      motionAnimateParam('reader.session.capsule.exit', finish);
    this.armDeadline(parameters.duration ?? 0, finish);
    if (reducedMotion) this.view.finalizeFooterExit();
    const applyExit = (): void => {
      this.view.setStageOpacity(0);
      if (!reducedMotion) this.view.finalizeFooterExit();
    };
    if ((observingFade || readerTransitionFrameSamplingEnabled()) && !reducedMotion && launch?.cancelReason === 'openControl' && parameters.duration !== undefined) {
      // Render the exit curve on the still-mounted capsule while the restored
      // controls own input. Each opacity is written to the actual stage.
      try {
        const animator = ui.createAnimator({
          duration: parameters.duration, easing: 'ease-out', delay: 0, fill: 'forwards',
          direction: 'normal', iterations: 1, begin: this.view.stageOpacity(), end: 0,
        });
        this.sessionLaunchExitAnimator = animator;
        animator.onFrame = (value: number): void => {
          if (this.sessionLaunchExitAnimator === animator && ownsExit()) this.view.setStageOpacity(value);
        };
        animator.onFinish = (): void => {
          if (this.sessionLaunchExitAnimator !== animator || !ownsExit()) return;
          this.sessionLaunchExitAnimator = undefined;
          applyExit();
          ui.postFrameCallback(new ReaderUIFrameCallback((): void => finish()));
        };
        animator.play();
      } catch (_) {
        this.sessionLaunchExitAnimator = undefined;
        ui.animateTo(parameters, applyExit);
      }
    } else {
      ui.animateTo(parameters, applyExit);
    }
    if (observingFade && canObserveFade()) {
      const context = ui;
      const observeFrame = (frameTimeNs: number): void => {
        if (canObserveFade() && this.verification.readHandoffFade(context, generation, frameTimeNs)) {
          context.postFrameCallback(new ReaderUIFrameCallback(observeFrame));
        }
      };
      context.postFrameCallback(new ReaderUIFrameCallback(observeFrame));
    }
  }
}
