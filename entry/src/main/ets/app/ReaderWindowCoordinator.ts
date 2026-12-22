import { display, window, KeyboardAvoidMode } from '@kit.ArkUI';
import type { Configuration } from '@kit.AbilityKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { deviceInfo, type BusinessError } from '@kit.BasicServicesKit';
import { ReaderBrightnessWriter, type ReaderBrightnessWindow } from './ReaderBrightnessWriter';
import {
  registerOverlayChromeAcquirer,
  type ReaderWindowChromeStyleSpec,
  type ReaderWindowChromeTone,
} from '../common/ReaderOverlayChromePort';
import {
  ReaderOverlayChromeLease,
  ReaderWindowChromeCoordinator,
  type ReaderOverlayChromeLeaseContext,
  type ReaderWindowChromeDesiredState,
  type ReaderWindowChromeOwner,
} from './ReaderWindowChromeCoordinator';
export { ReaderOverlayChromeLease, type ReaderOverlayChromeLeaseContext, type ReaderWindowChromeOwner };
import { ReaderStatusBarMeasurement } from './ReaderStatusBarMeasurement';
import { ReaderTopSafeAreaMeasurement, type ReaderTopAvoidAreas, type ReaderTopSafeAreaPhase }
  from './ReaderTopSafeAreaMeasurement';
import { ReaderBottomSafeAreaMeasurement, type ReaderBottomAvoidAreas, type ReaderBottomSafeAreaPhase }
  from './ReaderBottomSafeAreaMeasurement';
import { ReaderHorizontalSafeAreaMeasurement, type ReaderHorizontalAvoidAreas, type ReaderHorizontalSafeAreaPhase }
  from './ReaderHorizontalSafeAreaMeasurement';
import { ReaderNativeAlertWindow } from '../ui/platform/ReaderNativeAlertWindow';
import { ReaderDocumentPickerActivity } from '../platform/ReaderDocumentPickerActivity';
import { bindReaderWindowMetricsSource } from '../ui/foundation/ReaderWindowEnvironment';
import { findReaderTheme } from '../ui/foundation/ReaderThemeRegistry';
import {
  ReaderInsetsVp,
  ReaderKeyboardAreaVp,
  ReaderRectVp,
  ReaderDisplayCornerVp,
  ReaderWindowMetricsSnapshot,
  createDefaultReaderWindowMetrics,
  nextReaderWindowRevision,
  readerWindowRevisionChanges,
  type ReaderFoldStatus,
} from '../ui/foundation/ReaderWindowMetrics';

export { type ReaderWindowChromeTone };
export type ReaderWindowOrientationPolicy = 'system' | 'portrait' | 'landscape';
export type ReaderWindowKeyboardAvoidance = 'system' | 'local';

/** One mounted reader's authority; an obsolete callback cannot reclaim a window. */
export class ReaderWindowPolicyOwner {
  private readonly current: () => boolean;
  constructor(current: () => boolean) { this.current = current; }
  accepts(): boolean { try { return this.current(); } catch (_error) { return false; } }
}

/** Semantic reader-owned window behavior; raw Harmony enums stay in this host. */
export class ReaderWindowPolicy {
  orientation: ReaderWindowOrientationPolicy;
  keepScreenOn: boolean;
  hideStatusBar: boolean;
  hideNavigationBar: boolean;
  extendIntoCutout: boolean;
  keyboardAvoidance: ReaderWindowKeyboardAvoidance;

  constructor(
    orientation: ReaderWindowOrientationPolicy = 'system',
    keepScreenOn: boolean = false,
    hideStatusBar: boolean = false,
    hideNavigationBar: boolean = false,
    extendIntoCutout: boolean = false,
    keyboardAvoidance: ReaderWindowKeyboardAvoidance = 'system',
  ) {
    this.orientation = orientation;
    this.keepScreenOn = keepScreenOn;
    this.hideStatusBar = hideStatusBar;
    this.hideNavigationBar = hideNavigationBar;
    this.extendIntoCutout = extendIntoCutout;
    this.keyboardAvoidance = keyboardAvoidance;
  }
}

/** One atomic system-bar visual: the painted underlay and matching foreground. */
export class ReaderWindowChromeStyle implements ReaderWindowChromeStyleSpec {
  underlayColor: string;
  tone: ReaderWindowChromeTone;
  /** Exact opaque foreground from the owning surface's semantic palette. */
  contentColor: string;
  /** Non-empty only when the reader paints the matching full paper below chrome. */
  paperThemeId: string;
  /** Image readers paint through both system bands; their content background stays opaque. */
  transparentSystemBars: boolean;
  /** A bottom sheet may paint a different navigation band from the top scrim. */
  navigationUnderlayColor?: string;
  navigationContentColor?: string;

  constructor(underlayColor: string, tone: ReaderWindowChromeTone, contentColor?: string,
    paperThemeId: string = '', transparentSystemBars: boolean = false) {
    this.underlayColor = underlayColor;
    this.tone = tone;
    // Keep tone as a compatibility fallback while reader-owned chrome passes
    // the active theme's exact ink color.
    this.contentColor = contentColor ?? (tone === 'light' ? '#FFFFFFFF' : '#FF000000');
    this.paperThemeId = findReaderTheme(paperThemeId)?.id ?? '';
    this.transparentSystemBars = transparentSystemBars;
  }
}

class ReaderWindowChromeRequest {
  owner: ReaderWindowChromeOwner;
  style: ReaderWindowChromeStyle;

  constructor(owner: ReaderWindowChromeOwner, style: ReaderWindowChromeStyle) {
    this.owner = owner;
    this.style = style;
  }
}

interface ReaderWindowChromeDiagnostic {
  result: 'applied' | 'write-failed';
  owner: ReaderWindowChromeOwner;
  revision: number;
  currentWindow: boolean;
  expectedStatusBg: string;
  expectedForeground: string;
  underlayColor: string;
  paperThemeId: string;
  nativeReadback: 'known' | 'unavailable' | 'failed' | 'not-read';
  nativeBackground: string;
  nativeForeground: string;
  errorCode: string;
  readbackErrorCode: string;
  metricsRevisionAtRequest: number;
  statusRectAtRequest: ReaderRectVp;
  windowRectAtRequest: ReaderRectVp;
}

interface ReaderWindowPolicyStep {
  name: string;
  write: () => void | Promise<void>;
  supported?: boolean;
}

interface ReaderWindowStepResult {
  applied: boolean;
  failure?: Error;
}

const APP_CHROME_STYLE = new ReaderWindowChromeStyle('#F8F4EC', 'dark', '#FF2B241D', '', true);

/**
 * The single HarmonyOS window boundary for Reader.
 *
 * It owns Window callbacks and system-bar writes. UI components consume a vp
 * snapshot and request one semantic underlay/tone style; they never retain Window or
 * inspect px avoid areas themselves.
 */
class ReaderWindowSession {
  chromeFlushRunning: boolean = false;
  chromeRequestedEpoch: number = -1;
  windowPolicyTail: Promise<void> = Promise.resolve();
}

class RegisteredWindowEntry {
  readonly windowId: number;
  readonly win: window.Window;
  readonly configuration: Configuration | undefined;
  readonly appOrientation: window.Orientation | undefined;

  constructor(
    windowId: number,
    win: window.Window,
    configuration: Configuration | undefined,
    appOrientation: window.Orientation | undefined,
  ) {
    this.windowId = windowId;
    this.win = win;
    this.configuration = configuration;
    this.appOrientation = appOrientation;
  }
}

class ReaderWindowCoordinatorState {
  mainWindow: window.Window | undefined = undefined;
  mainWindowId: number | undefined = undefined;
  readonly windowStack: RegisteredWindowEntry[] = [];
  readonly fallbackWindowIds: WeakMap<window.Window, number> = new WeakMap();
  nextFallbackWindowId: number = 9007199254740000;
  metricsSnapshot: ReaderWindowMetricsSnapshot = createDefaultReaderWindowMetrics();
  windowLayoutRevision: number = 0;
  windowAvoidanceRevision: number = 0;
  configurationFontScale: number | undefined = undefined;
  uiConfigurationRevision: number = 0;
  statusBarMeasurement: ReaderStatusBarMeasurement = new ReaderStatusBarMeasurement();
  horizontalSafeAreaMeasurement: ReaderHorizontalSafeAreaMeasurement = new ReaderHorizontalSafeAreaMeasurement();
  statusBarHiddenApplied: boolean = false;
  // A visibility Promise acknowledges the request, not the visible avoid area.
  // Retain this window geometry's measured band until the reveal is observed.
  statusBarRevealPending: boolean = false;
  topSafeAreaRevealPending: boolean = false;
  topSafeAreaAwaitingWrite: boolean = false;
  navigationBarHiddenApplied: boolean = false;
  navigationIndicatorHiddenApplied: boolean = false;
  bottomSafeAreaRevealPending: boolean = false;
  bottomSafeAreaAwaitingWrite: boolean = false;
  horizontalSafeAreaRevealPending: boolean = false;
  windowRectListener: ((options: window.RectChangeOptions) => void) | undefined = undefined;
  windowStatusListener: ((status: window.WindowStatusType) => void) | undefined = undefined;
  displayChangeListener: ((id: number) => void) | undefined = undefined;
  foldStatusListener: ((status: display.FoldStatus) => void) | undefined = undefined;
  foldDisplayModeListener: ((mode: display.FoldDisplayMode) => void) | undefined = undefined;
  windowSizeListener: ((size: window.Size) => void) | undefined = undefined;
  avoidAreaListener: ((options: window.AvoidAreaOptions) => void) | undefined = undefined;
  readonly metricsListeners: Set<(snapshot: ReaderWindowMetricsSnapshot) => void> = new Set();
  readonly keyEventListeners: Set<(keyCode: string) => boolean> = new Set();
  desiredChrome: ReaderWindowChromeRequest = new ReaderWindowChromeRequest('app', APP_CHROME_STYLE);
  desiredChromeRevision: number = 0;
  appliedChromeRevision: number = -1;
  limitedChromeRevision: number = -1;
  session: ReaderWindowSession = new ReaderWindowSession();
  readerChromeActive: boolean = false;
  detailChromeAllowed: boolean = false;
  appliedStatusBarContentColor: string = '';
  appOrientation: window.Orientation = window.Orientation.UNSPECIFIED;
  appKeepScreenOn: boolean = false;
  windowPolicyRevision: number = 0;
  desiredWindowPolicyOwner: 'app' | 'reader' = 'app';
  desiredReaderWindowPolicy: ReaderWindowPolicy = new ReaderWindowPolicy();
  desiredReaderWindowOwner: ReaderWindowPolicyOwner | undefined = undefined;
  // Capture lazily: install() precedes loadContent(), when UIContext may not exist.
  appKeyboardAvoidMode: KeyboardAvoidMode | undefined = undefined;
  readonly keyboardAvoidBaselines: WeakMap<window.Window, KeyboardAvoidMode> = new WeakMap();
  appliedPolicyRevision: number = -1;
  // A known unsupported step settles the policy without a complete native ACK.
  limitedPolicyRevision: number = -1;
  /**
   * Install/detach race guard. detach() and every install() bump this epoch;
   * each await inside install() re-checks it, so an async install that has been
   * superseded (window destroyed, new window installed, or detach) aborts
   * before registering stale listeners on a dead window or clobbering the new
   * coordinator state.
   */
  installEpoch: number = 0;
}

export class ReaderWindowCoordinator {
  private static readonly state: ReaderWindowCoordinatorState = new ReaderWindowCoordinatorState();
  private static readonly brightnessWriter: ReaderBrightnessWriter = new ReaderBrightnessWriter(
    (): Promise<ReaderBrightnessWindow> => {
      const win = ReaderWindowCoordinator.state.mainWindow;
      return win === undefined ? Promise.reject(new Error('Reader main window is unavailable')) :
        Promise.resolve(win);
    });
  private static readonly topSafeAreaMeasurement: ReaderTopSafeAreaMeasurement = new ReaderTopSafeAreaMeasurement();
  private static readonly bottomSafeAreaMeasurement: ReaderBottomSafeAreaMeasurement = new ReaderBottomSafeAreaMeasurement();
  private static readonly chromeCoordinator: ReaderWindowChromeCoordinator<ReaderWindowChromeStyle> =
    new ReaderWindowChromeCoordinator<ReaderWindowChromeStyle>(APP_CHROME_STYLE,
      (desired: ReaderWindowChromeDesiredState<ReaderWindowChromeStyle>): void => {
        ReaderWindowCoordinator.requestChrome(new ReaderWindowChromeRequest(desired.owner, desired.style));
      });

  static resolveWindowId(win: window.Window): number {
    try {
      const id = win.getWindowProperties().id;
      if (typeof id === 'number' && Number.isSafeInteger(id) && id >= 0) {
        return id;
      }
    } catch (_) { /* Fallback below assigns a stable synthetic window key. */ }
    const existing = ReaderWindowCoordinator.state.fallbackWindowIds.get(win);
    if (existing !== undefined) return existing;
    const assigned = ReaderWindowCoordinator.state.nextFallbackWindowId;
    ReaderWindowCoordinator.state.nextFallbackWindowId = assigned > 1000000 ? assigned - 1 : 9007199254740000;
    ReaderWindowCoordinator.state.fallbackWindowIds.set(win, assigned);
    return assigned;
  }

  private static pushWindowEntry(entry: RegisteredWindowEntry): void {
    const stack = ReaderWindowCoordinator.state.windowStack;
    for (let i = stack.length - 1; i >= 0; i -= 1) {
      if (stack[i].windowId === entry.windowId || stack[i].win === entry.win) {
        stack.splice(i, 1);
      }
    }
    stack.push(entry);
  }

  static async install(win: window.Window, configuration?: Configuration, appOrientation?: window.Orientation): Promise<boolean> {
    const windowId = ReaderWindowCoordinator.resolveWindowId(win);
    ReaderWindowCoordinator.pushWindowEntry(new RegisteredWindowEntry(windowId, win, configuration, appOrientation));
    return ReaderWindowCoordinator.activateWindow(windowId, win, configuration, appOrientation);
  }

  private static async activateWindow(
    windowId: number,
    win: window.Window,
    configuration?: Configuration,
    appOrientation?: window.Orientation,
  ): Promise<boolean> {
    ReaderWindowCoordinator.detach();
    ReaderWindowCoordinator.state.installEpoch += 1;
    ReaderWindowCoordinator.chromeCoordinator.beginInstallEpoch(ReaderWindowCoordinator.state.installEpoch);
    const epoch = ReaderWindowCoordinator.state.installEpoch;
    const properties = win.getWindowProperties();
    ReaderWindowCoordinator.state.mainWindow = win;
    ReaderWindowCoordinator.state.mainWindowId = windowId;
    ReaderWindowCoordinator.state.appKeyboardAvoidMode =
      ReaderWindowCoordinator.state.keyboardAvoidBaselines.get(win);
    ReaderWindowCoordinator.state.configurationFontScale = ReaderWindowCoordinator.validConfigurationFontScale(configuration?.fontSizeScale);
    // Listener reinstall can reuse the same live window. Only the Ability's
    // actual destruction path retires its native dialog attachments.
    ReaderNativeAlertWindow.bind(windowId);
    ReaderDocumentPickerActivity.bind(windowId);
    ReaderDocumentPickerActivity.setForeground(AppStorage.get<boolean>('readerAppForeground') !== false);
    ReaderWindowCoordinator.state.desiredWindowPolicyOwner = 'app';
    ReaderWindowCoordinator.state.detailChromeAllowed = false;
    ReaderWindowCoordinator.state.topSafeAreaRevealPending = true;
    ReaderWindowCoordinator.state.topSafeAreaAwaitingWrite = true;
    ReaderWindowCoordinator.state.bottomSafeAreaRevealPending = true;
    ReaderWindowCoordinator.state.bottomSafeAreaAwaitingWrite = true;
    ReaderWindowCoordinator.state.horizontalSafeAreaRevealPending = true;
    ReaderWindowCoordinator.state.appOrientation = appOrientation ?? window.Orientation.UNSPECIFIED;
    ReaderWindowCoordinator.state.appKeepScreenOn = properties.isKeepScreenOn;
    ReaderWindowCoordinator.registerWindowListeners(win);
    ReaderWindowCoordinator.refreshPolicyMetrics();
    const systemBarsSupported = !ReaderWindowCoordinator.isTwoInOneDevice();
    if (appOrientation === undefined && systemBarsSupported) {
      try { ReaderWindowCoordinator.state.appOrientation = win.getPreferredOrientation(); }
      catch (error) { ReaderWindowCoordinator.reportWindowStepFailure('initial-orientation-read', error as BusinessError); }
    }
    await ReaderWindowCoordinator.attemptWindowStep('fullscreen', (): Promise<void> => win.setWindowLayoutFullScreen(true));
    if (!ReaderWindowCoordinator.installStillCurrent(epoch, win)) return false;
    await ReaderWindowCoordinator.attemptWindowStep('initial-system-bars',
      (): Promise<void> => win.setWindowSystemBarEnable(['status', 'navigation']), systemBarsSupported);
    if (!ReaderWindowCoordinator.installStillCurrent(epoch, win)) return false;
    ReaderWindowCoordinator.state.topSafeAreaAwaitingWrite = false;
    ReaderWindowCoordinator.state.bottomSafeAreaAwaitingWrite = false;
    if (appOrientation !== undefined) {
      try { await ReaderWindowCoordinator.requestAppWindowPolicy(); }
      catch (_) { /* Individual failed writes have been recorded and remain retryable. */ }
      if (!ReaderWindowCoordinator.installStillCurrent(epoch, win)) return false;
    }
    ReaderWindowCoordinator.refreshPolicyMetrics();
    ReaderWindowCoordinator.publishUiConfigurationRevision();
    ReaderWindowCoordinator.requestAppChrome();
    return true;
  }

  /**
   * True when `win` is still the installed main window and no newer install
   * or detach claimed the coordinator during an await boundary.
   */
  private static installStillCurrent(epoch: number, win: window.Window): boolean {
    return epoch === ReaderWindowCoordinator.state.installEpoch &&
      win === ReaderWindowCoordinator.state.mainWindow;
  }

  static detach(): void {
    ReaderWindowCoordinator.brightnessWriter.reset();
    ReaderWindowCoordinator.state.statusBarMeasurement = new ReaderStatusBarMeasurement();
    ReaderWindowCoordinator.state.statusBarHiddenApplied = false;
    ReaderWindowCoordinator.state.statusBarRevealPending = false;
    ReaderWindowCoordinator.topSafeAreaMeasurement.reset();
    ReaderWindowCoordinator.state.topSafeAreaRevealPending = false;
    ReaderWindowCoordinator.state.topSafeAreaAwaitingWrite = false;
    ReaderWindowCoordinator.bottomSafeAreaMeasurement.reset();
    ReaderWindowCoordinator.state.horizontalSafeAreaMeasurement.reset();
    ReaderWindowCoordinator.state.navigationBarHiddenApplied = false;
    ReaderWindowCoordinator.state.navigationIndicatorHiddenApplied = false;
    ReaderWindowCoordinator.state.bottomSafeAreaRevealPending = false;
    ReaderWindowCoordinator.state.bottomSafeAreaAwaitingWrite = false;
    ReaderWindowCoordinator.state.horizontalSafeAreaRevealPending = false;
    const win = ReaderWindowCoordinator.state.mainWindow;
    if (win !== undefined) {
      const baseline = ReaderWindowCoordinator.state.appKeyboardAvoidMode ??
        ReaderWindowCoordinator.state.keyboardAvoidBaselines.get(win);
      if (baseline !== undefined) {
        try {
          win.getUIContext().setKeyboardAvoidMode(baseline);
          ReaderWindowCoordinator.state.keyboardAvoidBaselines.delete(win);
        } catch (_error) {
          // Retain the original baseline for this window so a later re-attach
          // does not capture the reader's NONE mode as the app baseline.
          ReaderWindowCoordinator.state.keyboardAvoidBaselines.set(win, baseline);
        }
      }
    }
    ReaderWindowCoordinator.state.appKeyboardAvoidMode = undefined;
    ReaderWindowCoordinator.state.detailChromeAllowed = false;
    ReaderWindowCoordinator.state.desiredReaderWindowOwner = undefined;
    if (win !== undefined && ReaderWindowCoordinator.state.windowSizeListener !== undefined) {
      try { win.off('windowSizeChange', ReaderWindowCoordinator.state.windowSizeListener); } catch (_error) { /* Teardown ignores detached window listener. */ }
    }
    if (win !== undefined && ReaderWindowCoordinator.state.avoidAreaListener !== undefined) {
      try { win.off('avoidAreaChange', ReaderWindowCoordinator.state.avoidAreaListener); } catch (_error) { /* Teardown ignores detached avoid-area listener. */ }
    }
    if (win !== undefined && ReaderWindowCoordinator.state.windowRectListener !== undefined) {
      try { win.off('windowRectChange', ReaderWindowCoordinator.state.windowRectListener); } catch (_error) { /* Teardown ignores unsupported rect listener. */ }
      try { win.off('rectChangeInGlobalDisplay', ReaderWindowCoordinator.state.windowRectListener); } catch (_error) { /* Teardown ignores unsupported global rect listener. */ }
    }
    if (win !== undefined && ReaderWindowCoordinator.state.windowStatusListener !== undefined) {
      try { win.off('windowStatusChange', ReaderWindowCoordinator.state.windowStatusListener); } catch (_error) { /* Teardown ignores unsupported windowStatusChange listener. */ }
    }
    if (ReaderWindowCoordinator.state.displayChangeListener !== undefined) {
      try { display.off('change', ReaderWindowCoordinator.state.displayChangeListener); } catch (_error) { /* Teardown ignores detached display listener. */ }
    }
    if (ReaderWindowCoordinator.state.foldStatusListener !== undefined) {
      try { display.off('foldStatusChange', ReaderWindowCoordinator.state.foldStatusListener); } catch (_error) { /* Teardown ignores detached fold-status listener. */ }
    }
    if (ReaderWindowCoordinator.state.foldDisplayModeListener !== undefined) {
      try { display.off('foldDisplayModeChange', ReaderWindowCoordinator.state.foldDisplayModeListener); } catch (_error) { /* Teardown ignores detached fold-display-mode listener. */ }
    }
    ReaderWindowCoordinator.state.windowRectListener = undefined;
    ReaderWindowCoordinator.state.windowStatusListener = undefined;
    ReaderWindowCoordinator.state.displayChangeListener = undefined;
    ReaderWindowCoordinator.state.foldStatusListener = undefined;
    ReaderWindowCoordinator.state.foldDisplayModeListener = undefined;
    ReaderWindowCoordinator.state.installEpoch += 1;
    ReaderWindowCoordinator.state.session = new ReaderWindowSession();
    ReaderWindowCoordinator.state.mainWindow = undefined;
    ReaderWindowCoordinator.state.mainWindowId = undefined;
    ReaderWindowCoordinator.state.configurationFontScale = undefined;
    ReaderWindowCoordinator.state.windowPolicyRevision += 1;
    ReaderWindowCoordinator.state.windowSizeListener = undefined;
    ReaderWindowCoordinator.state.avoidAreaListener = undefined;
    ReaderWindowCoordinator.state.appliedPolicyRevision = -1;
    ReaderWindowCoordinator.state.limitedPolicyRevision = -1;
    ReaderWindowCoordinator.state.appliedChromeRevision = -1;
    ReaderWindowCoordinator.state.limitedChromeRevision = -1;
    ReaderWindowCoordinator.state.readerChromeActive = false;
    ReaderWindowCoordinator.state.appliedStatusBarContentColor = '';
    ReaderWindowCoordinator.chromeCoordinator.detach(ReaderWindowCoordinator.state.installEpoch);
    if (win !== undefined) ReaderWindowCoordinator.publishUiConfigurationRevision();
  }

  static destroyWindow(expectedWindowId: number): void {
    if (typeof expectedWindowId !== 'number' || !Number.isSafeInteger(expectedWindowId) || expectedWindowId < 0) {
      return;
    }
    const stack = ReaderWindowCoordinator.state.windowStack;
    for (let i = stack.length - 1; i >= 0; i -= 1) {
      if (stack[i].windowId === expectedWindowId) {
        stack.splice(i, 1);
      }
    }
    if (ReaderWindowCoordinator.state.mainWindowId !== expectedWindowId) {
      ReaderNativeAlertWindow.destroy(expectedWindowId);
      ReaderDocumentPickerActivity.destroy(expectedWindowId);
      return;
    }
    ReaderNativeAlertWindow.destroy(expectedWindowId);
    ReaderDocumentPickerActivity.destroy(expectedWindowId);
    ReaderWindowCoordinator.detach();
    if (stack.length > 0) {
      const surviving = stack[stack.length - 1];
      void ReaderWindowCoordinator.activateWindow(
        surviving.windowId,
        surviving.win,
        surviving.configuration,
        surviving.appOrientation,
      ).catch((_error: Error): void => {});
    }
  }

  static metrics(): ReaderWindowMetricsSnapshot {
    return ReaderWindowCoordinator.state.metricsSnapshot;
  }

  static subscribeMetrics(listener: (snapshot: ReaderWindowMetricsSnapshot) => void): () => void {
    ReaderWindowCoordinator.state.metricsListeners.add(listener);
    let active = true;
    return (): void => {
      if (!active) return;
      active = false;
      ReaderWindowCoordinator.state.metricsListeners.delete(listener);
    };
  }

  static subscribeKeyEvents(handler: (keyCode: string) => boolean): () => void {
    ReaderWindowCoordinator.state.keyEventListeners.add(handler);
    let active = true;
    return (): void => {
      if (!active) return;
      active = false;
      ReaderWindowCoordinator.state.keyEventListeners.delete(handler);
    };
  }

  static dispatchKeyEvent(keyCode: string): boolean {
    for (const handler of Array.from(ReaderWindowCoordinator.state.keyEventListeners)) {
      try {
        if (handler(keyCode)) return true;
      } catch (_) {
        // Key event handler failures must stay isolated from sibling handlers.
      }
    }
    return false;
  }

  static setKeepScreenOn(keepOn: boolean, owner?: ReaderWindowPolicyOwner): Promise<void> {
    if (ReaderWindowCoordinator.state.mainWindow === undefined) return Promise.resolve();
    if (owner !== undefined && !owner.accepts()) return Promise.resolve();
    const base = ReaderWindowCoordinator.state.desiredReaderWindowPolicy;
    const next = new ReaderWindowPolicy(
      base.orientation,
      keepOn,
      base.hideStatusBar,
      base.hideNavigationBar,
      base.extendIntoCutout,
      base.keyboardAvoidance,
    );
    return ReaderWindowCoordinator.requestReaderWindowPolicy(
      next,
      owner ?? ReaderWindowCoordinator.state.desiredReaderWindowOwner,
    );
  }

  static isTabletDevice(): boolean {
    return deviceInfo.deviceType === 'tablet';
  }

  private static isTwoInOneDevice(): boolean { return deviceInfo.deviceType === '2in1'; }

  static brightness(): ReaderBrightnessWriter {
    return ReaderWindowCoordinator.brightnessWriter;
  }

  static requestAppChrome(): void {
    ReaderWindowCoordinator.state.readerChromeActive = false;
    ReaderWindowCoordinator.chromeCoordinator.requestAppChrome();
  }

  static setReaderChromeAllowed(allowed: boolean, expectedWindowId?: number): void {
    if (expectedWindowId !== undefined &&
      ReaderWindowCoordinator.state.mainWindowId !== undefined &&
      ReaderWindowCoordinator.state.mainWindowId !== expectedWindowId) {
      return;
    }
    ReaderWindowCoordinator.state.readerChromeActive = allowed;
    ReaderWindowCoordinator.chromeCoordinator.setReaderChromeAllowed(allowed);
    if (allowed) {
      ReaderWindowCoordinator.pruneStaleAppOverlayChrome();
    }
    if (!allowed && ReaderWindowCoordinator.state.desiredWindowPolicyOwner === 'reader') {
      void ReaderWindowCoordinator.requestAppWindowPolicy().catch((_error: Error): void => {});
    }
  }

  static isReaderChromeActive(): boolean {
    return ReaderWindowCoordinator.state.readerChromeActive;
  }

  static setDetailChromeAllowed(allowed: boolean, expectedWindowId?: number): void {
    if (expectedWindowId !== undefined &&
      ReaderWindowCoordinator.state.mainWindowId !== undefined &&
      ReaderWindowCoordinator.state.mainWindowId !== expectedWindowId) {
      return;
    }
    ReaderWindowCoordinator.state.detailChromeAllowed = allowed;
  }

  static isDetailChromeAllowed(): boolean {
    return ReaderWindowCoordinator.state.detailChromeAllowed;
  }

  static isAppOverlayChromeActive(token: string, leaseId: number): boolean {
    const entry = ReaderWindowCoordinator.chromeCoordinator.overlayEntry(token, leaseId);
    if (entry === undefined) return false;
    if (entry.accepts === undefined) return true;
    try { return entry.accepts(); } catch (_error) { return false; }
  }

  static updateAppChromeStyle(style: ReaderWindowChromeStyle): void {
    ReaderWindowCoordinator.chromeCoordinator.updateAppChromeStyle(style);
  }

  static requestReaderChrome(style: ReaderWindowChromeStyle): void {
    if (ReaderWindowCoordinator.chromeCoordinator.isReaderChromeAllowed()) {
      ReaderWindowCoordinator.state.readerChromeActive = true;
      ReaderWindowCoordinator.pruneStaleAppOverlayChrome();
    }
    ReaderWindowCoordinator.chromeCoordinator.requestReaderChrome(style);
  }

  static requestOverlayChrome(inheritedReaderStyle: ReaderWindowChromeStyle): void {
    // Current reader overlays do not paint an independent full system-bar band.
    // They inherit the exact reading underlay/tone pair instead of overriding
    // only the icon tone and disconnecting it from the pixels below the bar.
    if (ReaderWindowCoordinator.chromeCoordinator.isReaderChromeAllowed()) {
      ReaderWindowCoordinator.state.readerChromeActive = true;
      ReaderWindowCoordinator.pruneStaleAppOverlayChrome();
    }
    ReaderWindowCoordinator.chromeCoordinator.requestOverlayChrome(inheritedReaderStyle);
  }

  private static toWindowChromeStyle(spec: ReaderWindowChromeStyleSpec): ReaderWindowChromeStyle {
    if (spec instanceof ReaderWindowChromeStyle) return spec;
    const style = new ReaderWindowChromeStyle(
      spec.underlayColor, spec.tone, spec.contentColor, spec.paperThemeId, spec.transparentSystemBars,
    );
    style.navigationUnderlayColor = spec.navigationUnderlayColor;
    style.navigationContentColor = spec.navigationContentColor;
    return style;
  }

  static acquireAppOverlayChrome(token: string, style: ReaderWindowChromeStyleSpec,
    context?: ReaderOverlayChromeLeaseContext): ReaderOverlayChromeLease {
    const normalized = ReaderWindowCoordinator.toWindowChromeStyle(style);
    const inner = ReaderWindowCoordinator.chromeCoordinator.acquireAppOverlayChrome(
      token,
      normalized,
      context,
    );
    if (inner.claimed) {
      ReaderWindowCoordinator.refreshOverlayForeground();
    }
    return new ReaderOverlayChromeLease(
      inner.token,
      inner.leaseId,
      inner.installEpoch,
      inner.claimed,
      (): void => {
        inner.release();
        ReaderWindowCoordinator.refreshOverlayForeground();
      },
      (_token: string, _leaseId: number, _epoch: number, nextStyle: ReaderWindowChromeStyleSpec): void => {
        inner.updateStyle(ReaderWindowCoordinator.toWindowChromeStyle(nextStyle));
        ReaderWindowCoordinator.refreshOverlayForeground();
      },
    );
  }

  static pruneStaleAppOverlayChrome(): void {
    ReaderWindowCoordinator.chromeCoordinator.pruneStaleLeases();
    ReaderWindowCoordinator.refreshOverlayForeground();
  }

  /**
   * Serialize orientation, keep-screen and system-bar writes through the
   * Ability-owned main window. A superseded request never starts; an already
   * running request is followed by the newest revision, so the last intent is
   * also the final device state.
   */
  static requestReaderWindowPolicy(policy: ReaderWindowPolicy, owner?: ReaderWindowPolicyOwner): Promise<void> {
    if (!ReaderWindowCoordinator.chromeCoordinator.isReaderChromeAllowed()) return Promise.resolve();
    if (owner !== undefined && !owner.accepts()) return Promise.resolve();
    const sameOwner = ReaderWindowCoordinator.state.desiredReaderWindowOwner === owner;
    // Opening controls can leave both visibility and geometry unchanged.
    // Retry a pending theme write even when the window policy is deduplicated;
    // applied and unsupported styles perform no native write here.
    if (!policy.hideStatusBar) void ReaderWindowCoordinator.flushChrome();
    if (sameOwner && ReaderWindowCoordinator.state.desiredWindowPolicyOwner === 'reader' &&
      ReaderWindowCoordinator.sameWindowPolicy(
        ReaderWindowCoordinator.state.desiredReaderWindowPolicy, policy) &&
      ReaderWindowCoordinator.currentPolicySettled()) {
      return Promise.resolve();
    }
    ReaderWindowCoordinator.state.desiredWindowPolicyOwner = 'reader';
    ReaderWindowCoordinator.state.desiredReaderWindowOwner = owner;
    ReaderWindowCoordinator.state.desiredReaderWindowPolicy = policy;
    ReaderWindowCoordinator.beginTopSafeAreaPolicyChange(policy.hideStatusBar);
    ReaderWindowCoordinator.beginBottomSafeAreaPolicyChange(policy.hideNavigationBar);
    const revision = ReaderWindowCoordinator.nextWindowPolicyRevision();
    return ReaderWindowCoordinator.enqueueWindowPolicy(revision,
      (win: window.Window): Promise<boolean> => ReaderWindowCoordinator.applyWindowPolicy(win, revision,
        ReaderWindowCoordinator.orientationValue(policy.orientation), policy.keepScreenOn,
        policy.hideStatusBar, policy.hideNavigationBar));
  }

  /** Restore the app policy captured when the Ability installed the window. */
  static requestAppWindowPolicy(owner?: ReaderWindowPolicyOwner): Promise<void> {
    if (owner !== undefined && (ReaderWindowCoordinator.state.desiredWindowPolicyOwner !== 'reader' ||
      ReaderWindowCoordinator.state.desiredReaderWindowOwner !== owner)) return Promise.resolve();
    if (ReaderWindowCoordinator.state.desiredWindowPolicyOwner === 'app' &&
      ReaderWindowCoordinator.currentPolicySettled()) {
      return Promise.resolve();
    }
    ReaderWindowCoordinator.state.desiredWindowPolicyOwner = 'app';
    ReaderWindowCoordinator.state.desiredReaderWindowOwner = undefined;
    ReaderWindowCoordinator.beginTopSafeAreaPolicyChange(false);
    ReaderWindowCoordinator.beginBottomSafeAreaPolicyChange(false);
    const revision = ReaderWindowCoordinator.nextWindowPolicyRevision();
    return ReaderWindowCoordinator.enqueueWindowPolicy(revision,
      (win: window.Window): Promise<boolean> => ReaderWindowCoordinator.applyWindowPolicy(win, revision,
        ReaderWindowCoordinator.state.appOrientation, ReaderWindowCoordinator.state.appKeepScreenOn, false, false));
  }

  /** Reapply the latest semantic policy after foreground/window restoration. */
  static reapplyWindowPolicy(expectedWindow?: window.Window): void {
    if (expectedWindow !== undefined && expectedWindow !== ReaderWindowCoordinator.state.mainWindow) return;
    // Native state may have changed while the Ability was in the background.
    // Revoke only the applied receipt; the ordinary request path still owns
    // serialization and supersedes this restore when a newer intent arrives.
    ReaderWindowCoordinator.state.appliedPolicyRevision = -1;
    ReaderWindowCoordinator.state.limitedPolicyRevision = -1;
    const restore = ReaderWindowCoordinator.state.desiredWindowPolicyOwner === 'reader' ?
      ReaderWindowCoordinator.requestReaderWindowPolicy(ReaderWindowCoordinator.state.desiredReaderWindowPolicy,
        ReaderWindowCoordinator.state.desiredReaderWindowOwner) :
      ReaderWindowCoordinator.requestAppWindowPolicy();
    // Individual steps record the failure. The next explicit admission owns
    // the retry; foreground recovery only consumes the rejection here.
    void restore.catch((_error: Error): void => {});
  }

  private static applyKeyboardAvoidance(win: window.Window): void {
    if (win !== ReaderWindowCoordinator.state.mainWindow) return;
    const reader = ReaderWindowCoordinator.state.desiredWindowPolicyOwner === 'reader';
    // An App-only foreground/install must not ask for UIContext before content exists.
    if (!reader && ReaderWindowCoordinator.state.appKeyboardAvoidMode === undefined) return;
    const context = win.getUIContext();
    if (ReaderWindowCoordinator.state.appKeyboardAvoidMode === undefined) {
      const baseline = context.getKeyboardAvoidMode();
      ReaderWindowCoordinator.state.appKeyboardAvoidMode = baseline;
      ReaderWindowCoordinator.state.keyboardAvoidBaselines.set(win, baseline);
    }
    const mode = reader &&
      ReaderWindowCoordinator.state.desiredReaderWindowPolicy.keyboardAvoidance === 'local' ? KeyboardAvoidMode.NONE :
      ReaderWindowCoordinator.state.appKeyboardAvoidMode;
    if (context.getKeyboardAvoidMode() !== mode) context.setKeyboardAvoidMode(mode);
  }

  static reapplyChrome(expectedWindow?: window.Window): void {
    if (expectedWindow !== undefined && expectedWindow !== ReaderWindowCoordinator.state.mainWindow) return;
    if (ReaderWindowCoordinator.state.appliedChromeRevision === ReaderWindowCoordinator.state.desiredChromeRevision) {
      ReaderWindowCoordinator.state.appliedChromeRevision = -1;
    }
    void ReaderWindowCoordinator.flushChrome();
  }

  /** Ability Configuration owns app font scale; Display owns px/vp density.
   * A configuration receipt must identify the exact currently installed window. */
  static refreshConfiguration(configuration?: Configuration, expectedWindow?: window.Window): void {
    const win = ReaderWindowCoordinator.state.mainWindow;
    if (win === undefined || (expectedWindow !== undefined && expectedWindow !== win) ||
      (configuration !== undefined && expectedWindow !== win)) return;
    const scale = ReaderWindowCoordinator.validConfigurationFontScale(configuration?.fontSizeScale);
    if (scale !== undefined) ReaderWindowCoordinator.state.configurationFontScale = scale;
    ReaderWindowCoordinator.refreshPolicyMetrics();
    ReaderWindowCoordinator.publishUiConfigurationRevision();
  }

  private static validConfigurationFontScale(value: number | undefined): number | undefined {
    return value !== undefined && Number.isFinite(value) && value > 0 ? value : undefined;
  }

  private static publishUiConfigurationRevision(): void {
    const revision = ReaderWindowCoordinator.state.uiConfigurationRevision >= Number.MAX_SAFE_INTEGER ?
      1 : ReaderWindowCoordinator.state.uiConfigurationRevision + 1;
    ReaderWindowCoordinator.state.uiConfigurationRevision = revision;
    AppStorage.setOrCreate<number>('readerUiConfigurationRevision', revision);
  }

  private static registerWindowListeners(win: window.Window): void {
    const epoch = ReaderWindowCoordinator.state.installEpoch;
    const refreshCurrent = (): void => {
      if (ReaderWindowCoordinator.state.mainWindow === win && ReaderWindowCoordinator.state.installEpoch === epoch) {
        ReaderWindowCoordinator.refreshPolicyMetrics();
      }
    };
    ReaderWindowCoordinator.state.windowSizeListener = (_size: window.Size): void => {
      refreshCurrent();
    };
    ReaderWindowCoordinator.state.avoidAreaListener = (_options: window.AvoidAreaOptions): void => {
      refreshCurrent();
    };
    try { win.on('windowSizeChange', ReaderWindowCoordinator.state.windowSizeListener); }
    catch (error) { ReaderWindowCoordinator.reportWindowStepFailure('window-size-listener', error as BusinessError); }
    try { win.on('avoidAreaChange', ReaderWindowCoordinator.state.avoidAreaListener); }
    catch (error) { ReaderWindowCoordinator.reportWindowStepFailure('avoid-area-listener', error as BusinessError); }
    ReaderWindowCoordinator.state.windowRectListener = (_options: window.RectChangeOptions): void => {
      refreshCurrent();
    };
    ReaderWindowCoordinator.state.displayChangeListener = (_id: number): void => {
      refreshCurrent();
    };
    // Position-only moves and same-size rotation need a refresh too. Snapshot
    // equality below deduplicates overlapping size/rect/avoid notifications.
    try { win.on('windowRectChange', ReaderWindowCoordinator.state.windowRectListener); } catch (error) { hilog.warn(0x5244, 'Reader', 'windowRectChange listener unavailable: %{private}s', String(error)); }
    try { win.on('rectChangeInGlobalDisplay', ReaderWindowCoordinator.state.windowRectListener); } catch (error) { hilog.warn(0x5244, 'Reader', 'rectChangeInGlobalDisplay listener unavailable: %{private}s', String(error)); }
    ReaderWindowCoordinator.state.windowStatusListener = (_status: window.WindowStatusType): void => {
      refreshCurrent();
    };
    try { win.on('windowStatusChange', ReaderWindowCoordinator.state.windowStatusListener); }
    catch (error) {
      ReaderWindowCoordinator.state.windowStatusListener = undefined;
      hilog.warn(0x5244, 'Reader', 'windowStatusChange listener unavailable: %{private}s', String(error));
    }
    try { display.on('change', ReaderWindowCoordinator.state.displayChangeListener); } catch (error) { hilog.warn(0x5244, 'Reader', 'display.change listener unavailable: %{private}s', String(error)); }
    if (ReaderWindowCoordinator.isDeviceFoldable()) {
      ReaderWindowCoordinator.state.foldStatusListener = (_status: display.FoldStatus): void => {
        refreshCurrent();
      };
      try {
        display.on('foldStatusChange', ReaderWindowCoordinator.state.foldStatusListener);
      } catch (error) {
        ReaderWindowCoordinator.state.foldStatusListener = undefined;
        hilog.warn(0x5244, 'Reader', 'display.foldStatusChange listener unavailable: %{private}s', String(error));
      }
      ReaderWindowCoordinator.state.foldDisplayModeListener = (_mode: display.FoldDisplayMode): void => {
        refreshCurrent();
      };
      try {
        display.on('foldDisplayModeChange', ReaderWindowCoordinator.state.foldDisplayModeListener);
      } catch (error) {
        ReaderWindowCoordinator.state.foldDisplayModeListener = undefined;
        hilog.warn(0x5244, 'Reader', 'display.foldDisplayModeChange listener unavailable: %{private}s', String(error));
      }
    }
  }

  private static nextWindowPolicyRevision(): number {
    ReaderWindowCoordinator.state.windowPolicyRevision =
      ReaderWindowCoordinator.state.windowPolicyRevision >= Number.MAX_SAFE_INTEGER ?
        1 : ReaderWindowCoordinator.state.windowPolicyRevision + 1;
    return ReaderWindowCoordinator.state.windowPolicyRevision;
  }

  private static currentPolicySettled(): boolean {
    const revision = ReaderWindowCoordinator.state.windowPolicyRevision;
    return ReaderWindowCoordinator.state.appliedPolicyRevision === revision ||
      ReaderWindowCoordinator.state.limitedPolicyRevision === revision;
  }

  private static windowPolicyStillCurrent(win: window.Window, epoch: number, revision: number): boolean {
    const owner = ReaderWindowCoordinator.state.desiredReaderWindowOwner;
    return ReaderWindowCoordinator.installStillCurrent(epoch, win) &&
      revision === ReaderWindowCoordinator.state.windowPolicyRevision &&
      (ReaderWindowCoordinator.state.desiredWindowPolicyOwner === 'app' ||
        (ReaderWindowCoordinator.chromeCoordinator.isReaderChromeAllowed() && (owner === undefined || owner.accepts())));
  }

  private static enqueueWindowPolicy(
    revision: number,
    apply: (win: window.Window) => Promise<boolean>,
  ): Promise<void> {
    const session = ReaderWindowCoordinator.state.session;
    const operation = session.windowPolicyTail
      .catch((_error: Error): void => {})
      .then(async (): Promise<void> => {
        if (ReaderWindowCoordinator.state.session !== session) return;
        const win = ReaderWindowCoordinator.state.mainWindow;
        const epoch = ReaderWindowCoordinator.state.installEpoch;
        if (revision !== ReaderWindowCoordinator.state.windowPolicyRevision) return;
        if (win === undefined) throw new Error('Reader main window is unavailable');
        if (!ReaderWindowCoordinator.windowPolicyStillCurrent(win, epoch, revision)) return;
        try {
          const applied = await apply(win);
          if (ReaderWindowCoordinator.state.session !== session ||
            !ReaderWindowCoordinator.windowPolicyStillCurrent(win, epoch, revision)) return;
          ReaderWindowCoordinator.state.appliedPolicyRevision = applied ? revision : -1;
          ReaderWindowCoordinator.state.limitedPolicyRevision = applied ? -1 : revision;
        } finally {
          // Successful siblings can change the real window even when another
          // write failed. Publish their geometry before rejecting to the caller.
          if (ReaderWindowCoordinator.state.session === session &&
            ReaderWindowCoordinator.windowPolicyStillCurrent(win, epoch, revision)) {
            ReaderWindowCoordinator.state.topSafeAreaAwaitingWrite = false;
            ReaderWindowCoordinator.state.bottomSafeAreaAwaitingWrite = false;
            ReaderWindowCoordinator.refreshPolicyMetrics();
          }
        }
      });
    session.windowPolicyTail = operation.catch((_error: Error): void => {});
    return operation;
  }

  private static async applyWindowPolicy(win: window.Window, revision: number,
    orientation: window.Orientation, keepScreenOn: boolean, hideStatusBar: boolean,
    hideNavigationBar: boolean): Promise<boolean> {
    const epoch = ReaderWindowCoordinator.state.installEpoch;
    const orientationAndBarsSupported = !ReaderWindowCoordinator.isTwoInOneDevice();
    const steps: ReaderWindowPolicyStep[] = [
      { name: 'keyboard-avoidance', write: (): void => ReaderWindowCoordinator.applyKeyboardAvoidance(win) },
      { name: 'orientation', supported: orientationAndBarsSupported,
        write: (): Promise<void> => win.setPreferredOrientation(orientation) },
      { name: 'status', supported: orientationAndBarsSupported,
        write: (): Promise<void> => ReaderWindowCoordinator.applyStatusBarPolicy(win, epoch, hideStatusBar) },
      { name: 'navigation', supported: orientationAndBarsSupported,
        write: (): Promise<void> => ReaderWindowCoordinator.applyBottomBarPolicy(win, epoch, 'navigation', hideNavigationBar) },
      { name: 'navigation-indicator', supported: orientationAndBarsSupported,
        write: (): Promise<void> => ReaderWindowCoordinator.applyBottomBarPolicy(win, epoch, 'navigationIndicator', hideNavigationBar) },
      { name: 'keep-screen-on', write: (): Promise<void> => win.setWindowKeepScreenOn(keepScreenOn) },
    ];
    let firstFailure: Error | undefined = undefined;
    let applied = true;
    for (const step of steps) {
      if (!ReaderWindowCoordinator.windowPolicyStillCurrent(win, epoch, revision)) return false;
      const result = await ReaderWindowCoordinator.attemptWindowStep(step.name, step.write, step.supported);
      applied = applied && result.applied;
      firstFailure ??= result.failure;
    }
    if (firstFailure !== undefined) throw firstFailure;
    return applied;
  }

  private static async applyStatusBarPolicy(win: window.Window, epoch: number, hidden: boolean): Promise<void> {
    const previousReveal = ReaderWindowCoordinator.state.statusBarRevealPending;
    ReaderWindowCoordinator.state.statusBarRevealPending = !hidden &&
      (previousReveal || ReaderWindowCoordinator.state.statusBarHiddenApplied);
    try {
      await win.setSpecificSystemBarEnabled('status', !hidden, false);
      if (ReaderWindowCoordinator.installStillCurrent(epoch, win)) ReaderWindowCoordinator.state.statusBarHiddenApplied = hidden;
    } catch (error) {
      if (ReaderWindowCoordinator.installStillCurrent(epoch, win)) ReaderWindowCoordinator.state.statusBarRevealPending = previousReveal;
      throw error;
    }
  }

  private static beginTopSafeAreaPolicyChange(hidden: boolean): void {
    if (hidden || ReaderWindowCoordinator.state.statusBarHiddenApplied) {
      ReaderWindowCoordinator.state.topSafeAreaRevealPending = true;
      ReaderWindowCoordinator.state.horizontalSafeAreaRevealPending = true;
    }
    ReaderWindowCoordinator.state.topSafeAreaAwaitingWrite = ReaderWindowCoordinator.state.topSafeAreaRevealPending;
  }

  private static beginBottomSafeAreaPolicyChange(hidden: boolean): void {
    if (hidden || ReaderWindowCoordinator.state.navigationBarHiddenApplied || ReaderWindowCoordinator.state.navigationIndicatorHiddenApplied) {
      ReaderWindowCoordinator.state.bottomSafeAreaRevealPending = true;
      ReaderWindowCoordinator.state.horizontalSafeAreaRevealPending = true;
    }
    ReaderWindowCoordinator.state.bottomSafeAreaAwaitingWrite = ReaderWindowCoordinator.state.bottomSafeAreaRevealPending;
  }

  private static async applyBottomBarPolicy(win: window.Window, epoch: number,
    bar: 'navigation' | 'navigationIndicator', hidden: boolean): Promise<void> {
    await win.setSpecificSystemBarEnabled(bar, !hidden, false);
    if (!ReaderWindowCoordinator.installStillCurrent(epoch, win)) return;
    // A superseded policy can still change the bars of this same native window.
    if (bar === 'navigation') ReaderWindowCoordinator.state.navigationBarHiddenApplied = hidden;
    else ReaderWindowCoordinator.state.navigationIndicatorHiddenApplied = hidden;
  }

  private static topSafeAreaPhase(): ReaderTopSafeAreaPhase {
    const hidden = ReaderWindowCoordinator.state.desiredWindowPolicyOwner === 'reader' &&
      ReaderWindowCoordinator.state.desiredReaderWindowPolicy.hideStatusBar;
    if (hidden || ReaderWindowCoordinator.state.statusBarHiddenApplied ||
      ReaderWindowCoordinator.state.topSafeAreaAwaitingWrite) return 'hidden';
    return ReaderWindowCoordinator.state.topSafeAreaRevealPending ? 'revealing' : 'stable';
  }

  private static bottomSafeAreaPhase(): ReaderBottomSafeAreaPhase {
    const hidden = ReaderWindowCoordinator.state.desiredWindowPolicyOwner === 'reader' &&
      ReaderWindowCoordinator.state.desiredReaderWindowPolicy.hideNavigationBar;
    if (hidden || ReaderWindowCoordinator.state.navigationBarHiddenApplied || ReaderWindowCoordinator.state.navigationIndicatorHiddenApplied ||
      ReaderWindowCoordinator.state.bottomSafeAreaAwaitingWrite) return 'hidden';
    return ReaderWindowCoordinator.state.bottomSafeAreaRevealPending ? 'revealing' : 'stable';
  }

  private static async attemptWindowStep(name: string, write: () => void | Promise<void>,
    supported: boolean = true): Promise<ReaderWindowStepResult> {
    if (!supported) {
      ReaderWindowCoordinator.logWindowStep(name, 'unsupported', '2in1');
      return { applied: false };
    }
    try {
      await write();
      return { applied: true };
    } catch (error) {
      const code = ReaderWindowCoordinator.reportWindowStepFailure(name, error as BusinessError);
      if (code === '801') return { applied: false };
      return { applied: false, failure: (error as Error | undefined) ?? new Error('Native window step failed') };
    }
  }

  private static reportWindowStepFailure(name: string, error: BusinessError): string {
    const code = ReaderWindowCoordinator.chromeErrorCode(error);
    ReaderWindowCoordinator.logWindowStep(name, code === '801' ? 'unsupported' : 'failed', code);
    return code;
  }

  private static logWindowStep(name: string, outcome: 'unsupported' | 'failed', code: string): void {
    try { hilog.warn(0x5244, 'Reader', 'Window step %{public}s %{public}s: %{public}s', name, outcome, code); }
    catch (_) { /* A diagnostic sink never owns a native window write. */ }
  }

  private static refreshPolicyMetrics(): void {
    try { ReaderWindowCoordinator.refreshMetrics(); }
    catch (error) { ReaderWindowCoordinator.reportWindowStepFailure('metrics', error as BusinessError); }
  }

  private static orientationValue(policy: ReaderWindowOrientationPolicy): window.Orientation {
    if (policy === 'portrait') {
      return window.Orientation.PORTRAIT;
    }
    if (policy === 'landscape') {
      return window.Orientation.LANDSCAPE;
    }
    return window.Orientation.AUTO_ROTATION_UNSPECIFIED;
  }

  private static refreshMetrics(): void {
    const win = ReaderWindowCoordinator.state.mainWindow;
    if (win === undefined) {
      return;
    }
    const properties = win.getWindowProperties();
    const displayInfo = ReaderWindowCoordinator.windowDisplay(properties.displayId);
    const density = Number.isFinite(displayInfo.densityPixels) && displayInfo.densityPixels > 0 ?
      displayInfo.densityPixels : 1;
    const scaledDensity = Number.isFinite(displayInfo.scaledDensity) && displayInfo.scaledDensity > 0 ?
      displayInfo.scaledDensity : density;
    const globalRect = properties.globalDisplayRect ?? properties.windowRect;
    const windowRect = ReaderWindowCoordinator.rectVp(properties.windowRect, density);
    const globalRectVp = ReaderWindowCoordinator.rectVp(globalRect, density);
    const systemArea = ReaderWindowCoordinator.avoidInsetsVp(window.AvoidAreaType.TYPE_SYSTEM, density);
    const cutoutArea = ReaderWindowCoordinator.avoidInsetsVp(window.AvoidAreaType.TYPE_CUTOUT, density);
    const gestureArea =
      ReaderWindowCoordinator.avoidInsetsVp(window.AvoidAreaType.TYPE_SYSTEM_GESTURE, density);
    const navigationArea =
      ReaderWindowCoordinator.avoidInsetsVp(window.AvoidAreaType.TYPE_NAVIGATION_INDICATOR, density);
    const systemInsets = systemArea ?? new ReaderInsetsVp();
    const cutoutInsets = cutoutArea ?? new ReaderInsetsVp();
    const gestureInsets = gestureArea ?? new ReaderInsetsVp();
    const navigationInsets = navigationArea ?? new ReaderInsetsVp();
    const keyboardArea = ReaderWindowCoordinator.keyboardAreaVp(density);
    const keyboardInsets = ReaderWindowCoordinator.keyboardInsetsVp(keyboardArea, windowRect);
    const systemFontScale = ReaderWindowCoordinator.state.configurationFontScale ?? scaledDensity / density;
    const previous = ReaderWindowCoordinator.state.metricsSnapshot;
    // Reuse windowSafeAreaKey and the physical display orientation across all
    // safe-area measurements: full-screen hide/reveal retains the measured band
    // while fold, display resize, floating or split-screen moves invalidate it.
    const safeAreaKey = ReaderWindowCoordinator.windowSafeAreaKey(win, density, displayInfo, globalRectVp);
    const landscape = displayInfo.width > displayInfo.height;
    const statusMeasurementKey = safeAreaKey;
    const measuredStatusBarRect = ReaderWindowCoordinator.statusBarRectVp(density);
    // Some HarmonyOS builds publish a non-zero SYSTEM top inset before the
    // status-bar rectangle API catches up (and briefly publish an empty
    // rectangle during a hide/show transition). Preserve that platform fact
    // as a complete rectangle so downstream reading geometry can reflow from
    // the same revision instead of falling back to a fixed authored top lane.
    const statusBarRectWithInset = measuredStatusBarRect.height > 0 || systemInsets.top <= 0 ?
      measuredStatusBarRect : new ReaderRectVp(0, 0, windowRect.width, systemInsets.top);
    if (measuredStatusBarRect.height > 0 && !ReaderWindowCoordinator.state.statusBarHiddenApplied &&
      !(ReaderWindowCoordinator.state.desiredWindowPolicyOwner === 'reader' &&
      ReaderWindowCoordinator.state.desiredReaderWindowPolicy.hideStatusBar)) {
      ReaderWindowCoordinator.state.statusBarRevealPending = false;
    }
    const statusBarRect = ReaderWindowCoordinator.state.statusBarMeasurement.observeRect(statusMeasurementKey,
      landscape, statusBarRectWithInset,
      ReaderWindowCoordinator.state.statusBarHiddenApplied || ReaderWindowCoordinator.state.statusBarRevealPending ||
      (ReaderWindowCoordinator.state.desiredWindowPolicyOwner === 'reader' &&
      ReaderWindowCoordinator.state.desiredReaderWindowPolicy.hideStatusBar));
    const statusBarHeight = statusBarRect.height;
    const topPhase = ReaderWindowCoordinator.topSafeAreaPhase();
    const topAreas: ReaderTopAvoidAreas = { system: systemArea?.top, cutout: cutoutArea?.top,
      gesture: gestureArea?.top, navigation: navigationArea?.top };
    const stableTop = ReaderWindowCoordinator.topSafeAreaMeasurement.observe(
      safeAreaKey, landscape,
      topAreas, topPhase, topPhase === 'stable' ? undefined : ReaderWindowCoordinator.independentTopAreas(density));
    if (topPhase === 'revealing' && stableTop.restored) ReaderWindowCoordinator.state.topSafeAreaRevealPending = false;
    const bottomPhase = ReaderWindowCoordinator.bottomSafeAreaPhase();
    const bottomAreas: ReaderBottomAvoidAreas = { system: systemArea?.bottom, cutout: cutoutArea?.bottom,
      gesture: gestureArea?.bottom, navigation: navigationArea?.bottom };
    const stableBottom = ReaderWindowCoordinator.bottomSafeAreaMeasurement.observe(
      safeAreaKey, landscape,
      bottomAreas, bottomPhase, bottomPhase === 'stable' ? undefined : ReaderWindowCoordinator.independentBottomAreas(density));
    if (bottomPhase === 'revealing' && stableBottom.restored) ReaderWindowCoordinator.state.bottomSafeAreaRevealPending = false;
    const horizontalPhase: ReaderHorizontalSafeAreaPhase = (topPhase === 'hidden' || bottomPhase === 'hidden')
      ? 'hidden'
      : ((topPhase === 'revealing' || bottomPhase === 'revealing' ||
          ReaderWindowCoordinator.state.horizontalSafeAreaRevealPending) ? 'revealing' : 'stable');
    const leftAreas: ReaderHorizontalAvoidAreas = { system: systemArea?.left, cutout: cutoutArea?.left,
      gesture: gestureArea?.left, navigation: navigationArea?.left };
    const rightAreas: ReaderHorizontalAvoidAreas = { system: systemArea?.right, cutout: cutoutArea?.right,
      gesture: gestureArea?.right, navigation: navigationArea?.right };
    const independentHorizontal = horizontalPhase === 'stable' ? undefined : ReaderWindowCoordinator.independentHorizontalAreas(density);
    const stableHorizontal = ReaderWindowCoordinator.state.horizontalSafeAreaMeasurement.observe(
      safeAreaKey, landscape, leftAreas, rightAreas, horizontalPhase,
      independentHorizontal?.left,
      independentHorizontal?.right,
    );
    if (horizontalPhase === 'revealing' && stableHorizontal.restored) {
      ReaderWindowCoordinator.state.horizontalSafeAreaRevealPending = false;
    }
    const statusBarCutoutRect = ReaderWindowCoordinator.topAvoidRectVp(window.AvoidAreaType.TYPE_CUTOUT, density);
    const corners = ReaderWindowCoordinator.topCornersVp(displayInfo, globalRectVp, density);
    const foldable = ReaderWindowCoordinator.isDeviceFoldable();
    const foldStatus = foldable ? ReaderWindowCoordinator.currentFoldStatus() : 'unknown';
    const foldCreaseRects = foldable ? ReaderWindowCoordinator.foldCreaseRectsVp(displayInfo, globalRectVp, density) : [];
    const revision = nextReaderWindowRevision(previous.revision);
    const next = new ReaderWindowMetricsSnapshot(
      windowRect,
      globalRectVp,
      systemInsets,
      cutoutInsets,
      gestureInsets,
      navigationInsets,
      keyboardInsets,
      density,
      systemFontScale,
      revision,
      true,
      statusBarHeight,
      statusBarRect, statusBarCutoutRect, corners[0], corners[1], keyboardArea, stableBottom.interactive, stableBottom.visual,
      stableTop.interactive, stableTop.visual, foldable, foldStatus, foldCreaseRects,
      stableHorizontal.interactiveLeft, stableHorizontal.visualLeft,
      stableHorizontal.interactiveRight, stableHorizontal.visualRight,
    );
    const changes = readerWindowRevisionChanges(previous, next);
    if (!changes.layout && !changes.avoidance) return;
    ReaderWindowCoordinator.state.metricsSnapshot = next;
    AppStorage.setOrCreate<number>('readerWindowMetricsRevision', revision);
    if (changes.layout) {
      ReaderWindowCoordinator.state.windowLayoutRevision =
        nextReaderWindowRevision(ReaderWindowCoordinator.state.windowLayoutRevision);
      AppStorage.setOrCreate<number>('readerWindowLayoutRevision', ReaderWindowCoordinator.state.windowLayoutRevision);
    }
    if (changes.avoidance) {
      ReaderWindowCoordinator.state.windowAvoidanceRevision =
        nextReaderWindowRevision(ReaderWindowCoordinator.state.windowAvoidanceRevision);
      AppStorage.setOrCreate<number>('readerWindowAvoidanceRevision', ReaderWindowCoordinator.state.windowAvoidanceRevision);
    }
    if (!previous.ready || previous.systemFontScale !== systemFontScale) {
      AppStorage.setOrCreate<number>('readerSystemFontScale', systemFontScale);
    }
    const published = ReaderWindowCoordinator.state.metricsSnapshot;
    for (const listener of Array.from(ReaderWindowCoordinator.state.metricsListeners)) {
      try {
        listener(published);
      } catch (_) {
        // Metrics subscribers must not interrupt window geometry publication.
      }
    }
  }

  private static windowDisplay(displayId?: number): display.Display {
    if (displayId !== undefined) {
      try { return display.getDisplayByIdSync(displayId); } catch (_) { /* Display can disconnect before the window moves. */ }
    }
    return display.getDefaultDisplaySync();
  }

  private static windowSafeAreaKey(win: window.Window, density: number, info: display.Display, bounds: ReaderRectVp): string {
    let status = window.WindowStatusType.UNDEFINED;
    try { status = win.getWindowStatus(); } catch (_) { /* Existing window geometry remains available. */ }
    const layout = status === window.WindowStatusType.UNDEFINED ? window.WindowStatusType.FULL_SCREEN : status;
    const displayKey = `${info.id}:${density}:${info.width}:${info.height}:${info.rotation}:${layout}`;
    // Full-screen hide/reveal can change the reported app rect. A floating or
    // split window's position, however, determines whether it reaches the band.
    return status === window.WindowStatusType.FLOATING || status === window.WindowStatusType.SPLIT_SCREEN ?
      `${displayKey}:${bounds.left}:${bounds.top}:${bounds.width}:${bounds.height}` : displayKey;
  }

  private static independentTopAreas(density: number): ReaderTopAvoidAreas {
    return {
      system: ReaderWindowCoordinator.avoidInsetsVp(window.AvoidAreaType.TYPE_SYSTEM, density, true)?.top,
      gesture: ReaderWindowCoordinator.avoidInsetsVp(window.AvoidAreaType.TYPE_SYSTEM_GESTURE, density, true)?.top,
      navigation: ReaderWindowCoordinator.avoidInsetsVp(window.AvoidAreaType.TYPE_NAVIGATION_INDICATOR, density, true)?.top,
    };
  }

  private static independentBottomAreas(density: number): ReaderBottomAvoidAreas {
    return {
      system: ReaderWindowCoordinator.avoidInsetsVp(window.AvoidAreaType.TYPE_SYSTEM, density, true)?.bottom,
      gesture: ReaderWindowCoordinator.avoidInsetsVp(window.AvoidAreaType.TYPE_SYSTEM_GESTURE, density, true)?.bottom,
      navigation: ReaderWindowCoordinator.avoidInsetsVp(window.AvoidAreaType.TYPE_NAVIGATION_INDICATOR, density, true)?.bottom,
    };
  }

  private static independentHorizontalAreas(density: number): {
    left: ReaderHorizontalAvoidAreas;
    right: ReaderHorizontalAvoidAreas;
  } {
    const sys = ReaderWindowCoordinator.avoidInsetsVp(window.AvoidAreaType.TYPE_SYSTEM, density, true);
    const ges = ReaderWindowCoordinator.avoidInsetsVp(window.AvoidAreaType.TYPE_SYSTEM_GESTURE, density, true);
    const nav = ReaderWindowCoordinator.avoidInsetsVp(window.AvoidAreaType.TYPE_NAVIGATION_INDICATOR, density, true);
    return {
      left: { system: sys?.left, gesture: ges?.left, navigation: nav?.left },
      right: { system: sys?.right, gesture: ges?.right, navigation: nav?.right },
    };
  }




  private static keyboardAreaVp(density: number): ReaderKeyboardAreaVp {
    const win = ReaderWindowCoordinator.state.mainWindow;
    if (win === undefined) return new ReaderKeyboardAreaVp();
    try {
      const area = win.getWindowAvoidArea(window.AvoidAreaType.TYPE_KEYBOARD);
      const rects = [area.leftRect, area.topRect, area.rightRect, area.bottomRect]
        .filter((rect: window.Rect): boolean => rect.width > 0 && rect.height > 0)
        .map((rect: window.Rect): ReaderRectVp => ReaderWindowCoordinator.rectVp(rect, density));
      return new ReaderKeyboardAreaVp(true, area.visible && rects.length > 0, rects);
    } catch (_error) { return new ReaderKeyboardAreaVp(); }
  }

  private static keyboardInsetsVp(area: ReaderKeyboardAreaVp, viewport: ReaderRectVp): ReaderInsetsVp {
    if (!area.available || !area.visible) return new ReaderInsetsVp();
    const insets = new ReaderInsetsVp();
    for (const rect of area.rects) {
      // A floating rectangle is not a window-edge inset. Its full location
      // remains available to editing hosts through keyboardArea.
      if (rect.top <= 0) insets.top = Math.max(insets.top, rect.height);
      if (rect.left <= 0 && rect.height >= viewport.height) insets.left = Math.max(insets.left, rect.width);
      if (rect.left + rect.width >= viewport.width && rect.height >= viewport.height)
        insets.right = Math.max(insets.right, rect.width);
      if (rect.top + rect.height >= viewport.height) insets.bottom = Math.max(insets.bottom, rect.height);
    }
    return insets;
  }



  private static isDeviceFoldable(): boolean {
    if (typeof display.isFoldable !== 'function') return false;
    try {
      return display.isFoldable();
    } catch (_) {
      return false;
    }
  }

  private static currentFoldStatus(): ReaderFoldStatus {
    if (typeof display.getFoldStatus !== 'function') return 'unknown';
    try {
      const status = display.getFoldStatus();
      if (status === display.FoldStatus.FOLD_STATUS_EXPANDED ||
        status === display.FoldStatus.FOLD_STATUS_EXPANDED_WITH_SECOND_EXPANDED) {
        return 'expanded';
      }
      if (status === display.FoldStatus.FOLD_STATUS_FOLDED) return 'folded';
      if (status === display.FoldStatus.FOLD_STATUS_HALF_FOLDED) return 'halfFolded';
      return 'unknown';
    } catch (_) {
      return 'unknown';
    }
  }

  private static foldCreaseRectsVp(info: display.Display, globalRect: ReaderRectVp,
    density: number): ReaderRectVp[] {
    if (typeof display.getCurrentFoldCreaseRegion !== 'function') return [];
    try {
      const region = display.getCurrentFoldCreaseRegion();
      if (region === undefined || region.displayId !== info.id) return [];
      const rects: ReaderRectVp[] = [];
      for (const rect of region.creaseRects) {
        rects.push(new ReaderRectVp(
          (rect.left + (info.x ?? 0)) / density - globalRect.left,
          (rect.top + (info.y ?? 0)) / density - globalRect.top,
          Math.max(0, rect.width / density),
          Math.max(0, rect.height / density),
        ));
      }
      return rects;
    } catch (_error) {
      /* Fold crease region may be unavailable on non-foldable or uninitialized displays. */
      return [];
    }
  }

  private static topAvoidRectVp(type: window.AvoidAreaType, density: number): ReaderRectVp {
    try {
      const win = ReaderWindowCoordinator.state.mainWindow;
      return win === undefined ? new ReaderRectVp() : ReaderWindowCoordinator.rectVp(win.getWindowAvoidArea(type).topRect, density);
    } catch (_error) { return new ReaderRectVp(); }
  }

  private static statusBarRectVp(density: number): ReaderRectVp {
    const win = ReaderWindowCoordinator.state.mainWindow;
    // API22 is optional at runtime. API21 or an unsupported window keeps the
    // existing visible-area + exact-geometry measured fallback, never a model table.
    if (win !== undefined && typeof win.getWindowAvoidAreaIgnoringVisibility === 'function') {
      try {
        const rect = win.getWindowAvoidAreaIgnoringVisibility(window.AvoidAreaType.TYPE_SYSTEM).topRect;
        if (rect.height > 0) return ReaderWindowCoordinator.rectVp(rect, density);
      } catch (_error) { /* Ignore avoid-area fallback failure on unsupported/unmounted windows. */ }
    }
    return ReaderWindowCoordinator.topAvoidRectVp(window.AvoidAreaType.TYPE_SYSTEM, density);
  }

  private static topCornersVp(info: display.Display, globalRect: ReaderRectVp,
    density: number): ReaderDisplayCornerVp[] {
    const result: ReaderDisplayCornerVp[] = [new ReaderDisplayCornerVp(), new ReaderDisplayCornerVp()];
    if (typeof info.getRoundedCorner !== 'function') return result;
    try {
      for (const corner of info.getRoundedCorner()) {
        if (corner.type !== display.CornerType.TOP_LEFT && corner.type !== display.CornerType.TOP_RIGHT) continue;
        const index = corner.type === display.CornerType.TOP_LEFT ? 0 : 1;
        result[index] = new ReaderDisplayCornerVp(
          (corner.position.x + (info.x ?? 0)) / density - globalRect.left,
          (corner.position.y + (info.y ?? 0)) / density - globalRect.top,
          Math.max(0, corner.radius / density));
      }
    } catch (_error) { /* Display cutout metadata is optional across device classes. */ }
    return result;
  }


  private static sameWindowPolicy(a: ReaderWindowPolicy, b: ReaderWindowPolicy): boolean {
    return a.orientation === b.orientation &&
      a.keepScreenOn === b.keepScreenOn &&
      a.hideStatusBar === b.hideStatusBar &&
      a.hideNavigationBar === b.hideNavigationBar &&
      a.extendIntoCutout === b.extendIntoCutout &&
      a.keyboardAvoidance === b.keyboardAvoidance;
  }

  private static avoidInsetsVp(type: window.AvoidAreaType, density: number,
    ignoreVisibility: boolean = false): ReaderInsetsVp | undefined {
    const win = ReaderWindowCoordinator.state.mainWindow;
    if (win === undefined || (ignoreVisibility && typeof win.getWindowAvoidAreaIgnoringVisibility !== 'function')) return undefined;
    try {
      const area = ignoreVisibility ? win.getWindowAvoidAreaIgnoringVisibility(type) : win.getWindowAvoidArea(type);
      return new ReaderInsetsVp(
        area.leftRect.width / density,
        area.topRect.height / density,
        area.rightRect.width / density,
        area.bottomRect.height / density,
      );
    } catch (_error) { return undefined; }
  }

  private static rectVp(rect: window.Rect, density: number): ReaderRectVp {
    return new ReaderRectVp(
      rect.left / density,
      rect.top / density,
      rect.width / density,
      rect.height / density,
    );
  }

  private static requestChrome(request: ReaderWindowChromeRequest): void {
    const sameStyle = ReaderWindowCoordinator.state.desiredChrome.owner === request.owner &&
      ReaderWindowCoordinator.state.desiredChrome.style.underlayColor === request.style.underlayColor &&
      ReaderWindowCoordinator.state.desiredChrome.style.tone === request.style.tone &&
      ReaderWindowCoordinator.state.desiredChrome.style.contentColor === request.style.contentColor &&
      (ReaderWindowCoordinator.state.desiredChrome.style.navigationUnderlayColor ?? ReaderWindowCoordinator.state.desiredChrome.style.underlayColor) ===
        (request.style.navigationUnderlayColor ?? request.style.underlayColor) &&
      (ReaderWindowCoordinator.state.desiredChrome.style.navigationContentColor ?? ReaderWindowCoordinator.state.desiredChrome.style.contentColor) ===
        (request.style.navigationContentColor ?? request.style.contentColor) &&
      ReaderWindowCoordinator.state.desiredChrome.style.paperThemeId === request.style.paperThemeId &&
      ReaderWindowCoordinator.state.desiredChrome.style.transparentSystemBars === request.style.transparentSystemBars;
    if (sameStyle && ReaderWindowCoordinator.currentChromeSettled()) return;
    if (!sameStyle) {
      ReaderWindowCoordinator.state.desiredChrome = request;
      ReaderWindowCoordinator.state.desiredChromeRevision += 1;
    }
    AppStorage.setOrCreate<string>('readerWindowChromeUnderlayColor', request.style.underlayColor);
    AppStorage.setOrCreate<string>('readerWindowChromeThemeId', request.owner === 'app' ? '' : request.style.paperThemeId);
    void ReaderWindowCoordinator.flushChrome();
  }

  private static currentChromeSettled(): boolean {
    const revision = ReaderWindowCoordinator.state.desiredChromeRevision;
    return ReaderWindowCoordinator.state.appliedChromeRevision === revision ||
      ReaderWindowCoordinator.state.limitedChromeRevision === revision;
  }

  private static isTranslucentScrimOverlayOwner(owner: string): boolean {
    return owner === 'bottom-sheet' || owner === 'dialog' || owner === 'book-removal' ||
      owner === 'json-import' || owner === 'local-import' || owner === 'local-recovery';
  }

  private static nativeStatusBarColor(request: ReaderWindowChromeRequest): string {
    if (request.style.transparentSystemBars) return '#00000000';
    // An opaque native bar hides the authored paper texture even when its RGB
    // base matches. Only a validated reader paper owner supplies that backing;
    // application/legacy callers retain their original opaque status color.
    return request.owner !== 'app' && findReaderTheme(request.style.paperThemeId) !== undefined ?
      '#00000000' : request.style.underlayColor;
  }

  private static effectiveStatusBarContentColor(request: ReaderWindowChromeRequest): string {
    if (request.owner !== 'overlay' || !request.style.transparentSystemBars || request.style.tone !== 'dark') {
      return request.style.contentColor;
    }
    const active = ReaderWindowCoordinator.chromeCoordinator.activeOverlayEntry();
    if (active === undefined || !ReaderWindowCoordinator.isTranslucentScrimOverlayOwner(active.owner)) {
      return request.style.contentColor;
    }
    // A translucent sheet/dialog scrim over dark-cover book detail stays visually dark;
    // walk top-down below the active overlay in the single chromeCoordinator stack,
    // skipping stale entries and stopping at any opaque intervening layer.
    const entries = ReaderWindowCoordinator.chromeCoordinator.overlayEntries();
    let matchIndex = entries.length - 1;
    while (matchIndex >= 0 && entries[matchIndex].leaseId !== active.leaseId) {
      matchIndex -= 1;
    }
    if (matchIndex < 0) return request.style.contentColor;
    for (let i = matchIndex - 1; i >= 0; i -= 1) {
      const record = entries[i];
      let accepted = true;
      if (record.accepts !== undefined) {
        try { accepted = record.accepts(); } catch (_error) { accepted = false; }
      }
      if (!accepted) continue;
      if (record.owner === 'book-detail' && record.style.tone === 'light') {
        return record.style.contentColor;
      }
      if (!record.style.transparentSystemBars) {
        break;
      }
    }
    return request.style.contentColor;
  }

  private static refreshOverlayForeground(): void {
    const request = ReaderWindowCoordinator.state.desiredChrome;
    if (request.owner !== 'overlay' || !request.style.transparentSystemBars || request.style.tone !== 'dark') {
      return;
    }
    const nextColor = ReaderWindowCoordinator.effectiveStatusBarContentColor(request);
    if (nextColor !== ReaderWindowCoordinator.state.appliedStatusBarContentColor) {
      ReaderWindowCoordinator.state.desiredChromeRevision += 1;
      void ReaderWindowCoordinator.flushChrome();
    }
  }

  private static async flushChrome(): Promise<void> {
    const session = ReaderWindowCoordinator.state.session;
    session.chromeRequestedEpoch = ReaderWindowCoordinator.state.installEpoch;
    if (session.chromeFlushRunning) {
      return;
    }
    session.chromeFlushRunning = true;
    try {
      while (ReaderWindowCoordinator.state.session === session &&
        ReaderWindowCoordinator.state.mainWindow !== undefined &&
        session.chromeRequestedEpoch === ReaderWindowCoordinator.state.installEpoch &&
        !ReaderWindowCoordinator.currentChromeSettled()) {
        const win = ReaderWindowCoordinator.state.mainWindow;
        const epoch = ReaderWindowCoordinator.state.installEpoch;
        const revision = ReaderWindowCoordinator.state.desiredChromeRevision;
        const request = ReaderWindowCoordinator.state.desiredChrome;
        const metricsAtRequest = ReaderWindowCoordinator.state.metricsSnapshot;
        // Apply the exact opaque foreground paired with the underlay. Reader
        // chrome supplies its theme ink; legacy callers use the constructor
        // tone fallback above.
        const contentColor = ReaderWindowCoordinator.effectiveStatusBarContentColor(request);
        try {
          await win.setWindowSystemBarProperties({
            statusBarColor: ReaderWindowCoordinator.nativeStatusBarColor(request),
            navigationBarColor: request.style.transparentSystemBars ? '#00000000' : (request.style.navigationUnderlayColor ?? request.style.underlayColor),
            statusBarContentColor: contentColor,
            navigationBarContentColor: request.style.navigationContentColor ?? request.style.contentColor,
          });
        } catch (error) {
          const code = ReaderWindowCoordinator.chromeErrorCode(error as BusinessError);
          ReaderWindowCoordinator.reportChromeWrite(win, epoch, revision, request, metricsAtRequest, false, code, contentColor);
          if (ReaderWindowCoordinator.state.session !== session ||
            !ReaderWindowCoordinator.installStillCurrent(epoch, win) ||
            revision !== ReaderWindowCoordinator.state.desiredChromeRevision) continue;
          // Unsupported settles this style only for this window installation.
          // Other failures remain pending for an explicit retry.
          if (code === '801') ReaderWindowCoordinator.state.limitedChromeRevision = revision;
          return;
        }
        ReaderWindowCoordinator.reportChromeWrite(win, epoch, revision, request, metricsAtRequest, true, 'none', contentColor);
        if (ReaderWindowCoordinator.state.session === session &&
          ReaderWindowCoordinator.installStillCurrent(epoch, win)) {
          ReaderWindowCoordinator.state.appliedChromeRevision = revision;
          ReaderWindowCoordinator.state.appliedStatusBarContentColor = contentColor;
        }
      }
    } finally {
      session.chromeFlushRunning = false;
    }
  }

  private static chromeErrorCode(error: BusinessError | undefined | null): string {
    // Native messages may contain unrelated runtime details. Record only a
    // finite numeric platform code, never message/stack or arbitrary strings.
    try {
      const code = error?.code;
      return typeof code === 'number' && Number.isFinite(code) ? `${code}` : 'unknown';
    } catch (_error) {
      return 'unknown';
    }
  }

  private static reportChromeWrite(win: window.Window, epoch: number, revision: number,
    request: ReaderWindowChromeRequest, metrics: ReaderWindowMetricsSnapshot,
    succeeded: boolean, errorCode: string = 'none', expectedForeground: string = request.style.contentColor): void {
    // One record per actual write completion, never per layout/frame. The
    // synchronous API12 readback is a window property, not compositor pixels.
    // A missing API, destroyed window or logging failure cannot affect policy.
    try {
      const diagnostic: ReaderWindowChromeDiagnostic = {
        result: succeeded ? 'applied' : 'write-failed', owner: request.owner, revision: revision,
        currentWindow: ReaderWindowCoordinator.installStillCurrent(epoch, win),
        expectedStatusBg: ReaderWindowCoordinator.nativeStatusBarColor(request),
        expectedForeground, underlayColor: request.style.underlayColor,
        paperThemeId: request.owner === 'app' ? '' : request.style.paperThemeId,
        nativeReadback: succeeded ? 'unavailable' : 'not-read',
        nativeBackground: 'unknown', nativeForeground: 'unknown',
        errorCode: errorCode, readbackErrorCode: 'none',
        metricsRevisionAtRequest: metrics.revision,
        statusRectAtRequest: metrics.statusBarRect, windowRectAtRequest: metrics.windowRect,
      };
      if (succeeded && typeof win.getWindowSystemBarProperties === 'function') {
        try {
          const properties = win.getWindowSystemBarProperties();
          diagnostic.nativeReadback = 'known';
          diagnostic.nativeBackground = properties?.statusBarColor ?? 'unknown';
          diagnostic.nativeForeground = properties?.statusBarContentColor ?? 'unknown';
        } catch (error) {
          diagnostic.nativeReadback = 'failed';
          diagnostic.readbackErrorCode = ReaderWindowCoordinator.chromeErrorCode(error as BusinessError);
        }
      }
      if (succeeded) {
        hilog.info(0x5244, 'Reader', 'READER_WINDOW_CHROME %{public}s', JSON.stringify(diagnostic));
      } else {
        hilog.warn(0x5244, 'Reader', 'READER_WINDOW_CHROME %{public}s', JSON.stringify(diagnostic));
      }
    } catch (_error) {
      // Diagnostics must not prevent the latest requested color from draining.
    }
  }
}

// Bind only a getter. Metrics storage, revision publication and every window
// lifecycle/policy operation remain on this coordinator.
bindReaderWindowMetricsSource((): ReaderWindowMetricsSnapshot => ReaderWindowCoordinator.metrics());
registerOverlayChromeAcquirer((
  token: string,
  spec: ReaderWindowChromeStyleSpec,
  context?: ReaderOverlayChromeLeaseContext,
): ReaderOverlayChromeLease => ReaderWindowCoordinator.acquireAppOverlayChrome(token, spec, context));
