import { readerKeyboardHostBottom } from '../layout/ReaderKeyboardGeometry';
import { readerInteractiveSafeLeft, readerInteractiveSafeRight, readerInteractiveSafeTop } from '../foundation/ReaderWindowMetrics';
import { readerPageAreaLength } from '../layout/ReaderPageShell';
import { readerReadableFontScale } from '../foundation/ReaderSurfaceResolvers';
import inputMethod from '@ohos.inputMethod';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { readerWindowMetrics } from '../foundation/ReaderWindowEnvironment';
import { readerAppColor, type ReaderAppColorRole } from '../foundation/ReaderAppColors';
import { readerUiSymbol } from '../foundation/ReaderActionIconResources';
import { ReaderSymbolIcon } from '../foundation/ReaderSymbolIcon';
import type { ReaderUiSymbolKind } from '../foundation/ReaderUiSymbolCatalog';
import { ReaderPressFeedback } from '../foundation/ReaderPressFeedback';
import { readerPressAnimation, readerPressOpacity, readerPressPointer, readerPressScale, readerPressTarget,
  ReaderPressTarget } from '../foundation/ReaderPressMotion';
import { readerMotionAnimateParam } from '../foundation/ReaderMotionPolicy';
import { ReaderActionAccessibility } from '../controls/ReaderActionAccessibility';
import { consumeReaderControlKeyboardBack } from '../foundation/ReaderKeyboardBack';
import { ReaderPageState } from '../feedback/ReaderPageState';
import { ReaderTransientFeedback } from '../feedback/ReaderTransientFeedback';
import { ReaderTransientToast } from '../feedback/ReaderTransientToast';
import { ReaderNativeAlertOwner, type ReaderNativeAlertOptions } from './ReaderNativeAlertOwner';
import { requireArkWebExecutionHost, validateInteractiveCompletion, type ArkWebInteractiveNavigation,
  type ArkWebInteractiveNavigationError, type ArkWebLoginClearOutcome, type ArkWebPresentation,
  type ArkWebSurface } from '../../common/network/ArkWebExecutionPort';
import { httpUrlHostname, redactedHttpUrl } from '../../common/network/HttpUrlSanitizer';
import { READER_FONT_NOTO_SANS_SC_UI_REGULAR, READER_FONT_NOTO_SANS_SC_UI_MEDIUM,
  READER_FONT_NOTO_SANS_SC_UI_BOLD } from '../foundation/ReaderFontFamilies';

/** Window-relative vp rectangle of the visible wide settings detail pane. */
export interface ArkWebInteractiveBounds {
  left: number;
  top: number;
  width: number;
  height: number;
}

@Component
struct ArkWebBrowserActionButton {
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @State private pressPointer: number = -1;
  @Prop scheme: string = 'day';
  @Prop text: string = '';
  @Prop @Watch('resetPress') actionEnabled: boolean = false;
  @Prop symbol: ReaderUiSymbolKind | undefined = undefined;
  @Prop danger: boolean = false;
  @Prop columns: number = 4;
  @Prop minHeight: number = 44;
  onAction: () => void = (): void => {};

  aboutToDisappear(): void { this.resetPress(); }
  private resetPress(): void { this.pressPointer = -1; }

  build() {
    Button({ type: ButtonType.Capsule, stateEffect: false }) {
      Column({ space: 2 }) {
        if (this.symbol !== undefined) {
          ReaderSymbolIcon({
            symbol: readerUiSymbol(this.symbol), iconSize: 16,
            iconColor: readerAppColor(this.danger ? 'app.sourceUi.danger' : 'app.sourceUi.primary', this.scheme),
          });
        }
        Text(this.text)
          .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM).fontSize(12)
          .fontColor(readerAppColor(this.danger ? 'app.sourceUi.danger' : 'app.sourceUi.primary', this.scheme))
          .textAlign(TextAlign.Center).accessibilityLevel('no');
      }.opacity(this.actionEnabled ? 1 : 0.45);
    }
    .scale(readerPressScale(this.pressPointer >= 0, this.reduceMotion))
    .opacity(readerPressOpacity(this.pressPointer >= 0, this.reduceMotion))
    .animation(readerPressAnimation(this.reduceMotion))
    .width(this.columns === 4 ? '25%' : '50%')
    .constraintSize({ minWidth: 44, minHeight: this.minHeight }).padding({ left: 2, right: 2, top: 3, bottom: 3 })
    .enabled(this.actionEnabled)
    .attributeModifier(new ReaderActionAccessibility(this.text, this.actionEnabled, false, true,
      new ReaderPressFeedback(Color.Transparent, this.scheme, 'native', undefined, this.actionEnabled), 'nativeButton'))
    .onTouch((event: TouchEvent): void => {
      this.pressPointer = readerPressPointer(event, this.pressPointer, this.actionEnabled);
    })
    .onClick(this.onAction);
  }
}

/**
 * Serialized per-job Web surfaces. Only the numeric key is observed; native
 * controllers never pass through an ArkUI State/Prop copy or proxy boundary.
 */
@Component
export struct ArkWebExecutionHost {
  // Supplied only by the DEBUG/cold-start pilot; undefined on the app shell.
  diagnosticResourceProvider: ((url: string) => WebResourceResponse) | undefined = undefined;
  allocateMountToken: () => string = (): string => '';
  onBackBridge: (handler: (() => boolean) | undefined, token: string) => void = (): void => {};
  onInputCaptureChange: (captured: boolean, token: string) => void = (): void => {};
  private mountToken: string = '';
  @Prop interactiveBounds?: ArkWebInteractiveBounds = undefined;
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @StorageProp('readerWindowMetricsRevision') private readerWindowMetricsRevision: number = 0;
  @State private hostWidth: number = 0;
  @State private hostHeight: number = 0;
  @State private hostX: number = 0;
  @State private hostY: number = 0;
  @State private measuredToolbarHeight: number = 0;
  @State private measuredControlsHeight: number = 0;
  private hostArea: ArkWebInteractiveBounds | undefined = undefined;
  private mounted: boolean = false;

  @State private toolbarPress: ReaderPressTarget | undefined = undefined;
  @State @Watch('resetToolbarPress') private interactive: boolean = false;
  @State private title: string = '';
  @State private currentUrl: string = '';
  @State private currentHost: string = '';
  @State private canGoBack: boolean = false;
  @State private canGoForward: boolean = false;
  @State private pageLoading: boolean = false;
  @State private pageProgress: number = 0;
  @State private canClear: boolean = false;
  @State @Watch('resetToolbarPress') private clearing: boolean = false;
  @State private requireCodeInput: boolean = false;
  @State private captchaCodeInput: string = '';
  @State private codeRequiredHint: boolean = false;
  @State private navigationPending: boolean = false;
  @State private navigationError: ArkWebInteractiveNavigationError | undefined = undefined;
  @State private surfaceId: number = 0;
  private currentSurface: ArkWebSurface | undefined = undefined;
  private interactiveBackSurface: ArkWebSurface | undefined = undefined;
  private feedbackHostSurface: ArkWebSurface | undefined = undefined;
  private lastClearOutcome: ArkWebLoginClearOutcome | undefined = undefined;
  private clearOutcome: ArkWebLoginClearOutcome | undefined = undefined;
  private readonly transientFeedback: ReaderTransientFeedback = new ReaderTransientFeedback();
  private readonly alertOwner: ReaderNativeAlertOwner = new ReaderNativeAlertOwner();
  private readonly surfaceListener = (surface: ArkWebSurface | undefined): void => {
    this.transientFeedback.reset();
    this.currentSurface = surface;
    this.interactive = false;
    this.title = '';
    this.currentUrl = '';
    this.currentHost = '';
    this.canGoBack = false;
    this.canGoForward = false;
    this.pageLoading = false;
    this.pageProgress = 0;
    this.canClear = false;
    this.clearing = false;
    this.requireCodeInput = false;
    this.captchaCodeInput = '';
    this.codeRequiredHint = false;
    this.navigationPending = false;
    this.navigationError = undefined;
    this.feedbackHostSurface = undefined;
    this.lastClearOutcome = undefined;
    this.clearOutcome = undefined;
    this.measuredToolbarHeight = 0;
    this.measuredControlsHeight = 0;
    this.surfaceId = surface?.id ?? 0;
  };
  private readonly presentationListener = (presentation: ArkWebPresentation): void => {
    if (this.currentSurface?.id !== presentation.surfaceId) return;
    if (this.interactive !== presentation.visible) {
      if (presentation.visible) this.publishHostArea();
      const updateVisibility = (): void => { this.interactive = presentation.visible; };
      try {
        this.getUIContext().animateTo(readerMotionAnimateParam(presentation.visible ? 'app.navigation.push' :
          'app.navigation.pop', this.reduceMotion), updateVisibility);
      } catch (_) {
        updateVisibility();
      }
    }
    this.title = presentation.title;
    const nextRequireCode = presentation.requireCodeInput === true;
    if (this.requireCodeInput !== nextRequireCode) {
      this.requireCodeInput = nextRequireCode;
      if (!nextRequireCode) {
        this.captchaCodeInput = '';
        this.codeRequiredHint = false;
      }
    }
    if (!presentation.visible) {
      this.captchaCodeInput = '';
      this.codeRequiredHint = false;
      this.pageLoading = false;
      this.pageProgress = 0;
      this.navigationPending = false;
      this.navigationError = undefined;
    } else {
      this.navigationPending = presentation.navigationPending === true;
      this.navigationError = presentation.navigationError;
      if (this.navigationError !== undefined) {
        this.pageLoading = false;
        this.pageProgress = 0;
      }
    }
    const surface = this.currentSurface;
    if (presentation.visible && surface !== undefined) {
      if (!this.mounted || this.mountToken.length === 0) return;
      this.interactiveBackSurface = surface;
      this.onInputCaptureChange(true, this.mountToken);
      this.updateAddress(presentation.currentUrl ?? '');
      this.canClear = presentation.canClear === true;
      this.updateHistory(surface);
      if (presentation.clearOutcome !== undefined && presentation.clearOutcome !== this.lastClearOutcome) {
        this.lastClearOutcome = presentation.clearOutcome;
        this.clearOutcome = presentation.clearOutcome;
        this.showClearFeedback(surface);
      }
    }
  };

  aboutToAppear(): void {
    this.mountToken = this.allocateMountToken();
    this.mounted = true;
    requireArkWebExecutionHost().attachSurfaceHost(this.surfaceListener);
    requireArkWebExecutionHost().attachPresentation(this.presentationListener);
    if (this.mountToken.length > 0) {
      this.onBackBridge((): boolean => this.consumeBack(), this.mountToken);
    }
  }

  aboutToDisappear(): void {
    const token = this.mountToken;
    this.mountToken = '';
    this.mounted = false;
    this.resetToolbarPress();
    this.alertOwner.retire();
    this.hostArea = undefined;
    if (token.length > 0) {
      this.onBackBridge(undefined, token);
      this.onInputCaptureChange(false, token);
    }
    this.interactiveBackSurface = undefined;
    this.feedbackHostSurface = undefined;
    this.transientFeedback.reset();
    this.diagnosticResourceProvider = undefined;
    requireArkWebExecutionHost().detachPresentation(this.presentationListener);
    requireArkWebExecutionHost().detachSurfaceHost(this.surfaceListener);
  }

  private resetToolbarPress(): void { this.toolbarPress = undefined; }

  private observeToolbarPress(event: TouchEvent, key: string): void {
    this.toolbarPress = readerPressTarget(event, this.toolbarPress, key, this.mounted && this.interactive && !this.clearing);
  }

  private consumeBack(): boolean {
    const surface = this.interactiveBackSurface;
    if (surface === undefined) return false;
    // Keep Back in the closing window until the native Web detaches.
    if (!this.interactive || this.clearing || !requireArkWebExecutionHost().isSurfaceCurrent(surface)) return true;
    if (!consumeReaderControlKeyboardBack(readerWindowMetrics(), {
      hideTextInput: (): Promise<void> => inputMethod.getController().hideTextInput(),
      onFailure: (error: Error): void => {
        hilog.warn(0x5244, 'Reader', 'Source login keyboard dismissal failed: %{private}s', error.message);
      },
    })) requireArkWebExecutionHost().cancelInteractive(surface);
    return true;
  }

  private updateAddress(value: string): void {
    const host = httpUrlHostname(value);
    if (host === undefined) return;
    this.currentUrl = redactedHttpUrl(value);
    this.currentHost = host;
  }

  private updateHistory(surface: ArkWebSurface): void {
    const history = requireArkWebExecutionHost().interactiveHistory(surface);
    this.canGoBack = history.canGoBack;
    this.canGoForward = history.canGoForward;
  }

  private navigate(surface: ArkWebSurface, direction: ArkWebInteractiveNavigation): void {
    if (!this.interactive || this.clearing || this.currentSurface !== surface) return;
    if (direction === 'refresh' && (this.pageLoading || this.navigationPending)) return;
    if (direction === 'stop' && !this.pageLoading && !this.navigationPending) return;
    if (requireArkWebExecutionHost().navigateInteractive(surface, direction) && direction === 'stop') {
      this.pageLoading = false;
      this.pageProgress = 0;
    }
    this.updateHistory(surface);
  }

  private clearSession(surface: ArkWebSurface): void {
    const isCurrent = (): boolean => this.mounted && this.interactive && !this.clearing && this.currentSurface === surface;
    if (!isCurrent()) return;
    try {
      this.alertOwner.present(
        (options: ReaderNativeAlertOptions): void => this.getUIContext().showAlertDialog(options),
        'confirmation-cancelable',
        {
          title: '清除登录态',
          message: '清除当前书源的网页 Cookie 与登录状态？',
          primaryButton: { value: '取消', action: (): void => {} },
          secondaryButton: {
            value: '清除',
            style: DialogButtonStyle.HIGHLIGHT,
            action: (): void => {
              if (!this.interactive || this.clearing || this.currentSurface !== surface) return;
              this.clearing = requireArkWebExecutionHost().requestInteractiveSessionClear(surface);
            },
          },
        },
        isCurrent,
      );
    } catch (_) {
      /* UIContext may already be retired. */
    }
  }

  private canFinishInteractive(): boolean {
    return !this.clearing && this.navigationError === undefined && !this.navigationPending;
  }

  private submitInteractiveCompletion(surface: ArkWebSurface): void {
    if (!this.interactive || !this.canFinishInteractive() || this.currentSurface !== surface) return;
    const validation = validateInteractiveCompletion(this.requireCodeInput, this.captchaCodeInput);
    if (!validation.ok) {
      this.codeRequiredHint = true;
      this.transientFeedback.show(() => this.getUIContext(), {
        message: validation.message ?? '请输入验证码后再点击完成',
        tone: 'error',
        key: `captcha-required:${surface.id}`,
      }, () => this.mounted && this.interactive && this.currentSurface === surface &&
        requireArkWebExecutionHost().isSurfaceCurrent(surface));
      return;
    }
    this.codeRequiredHint = false;
    requireArkWebExecutionHost().finishInteractive(surface, validation.code);
  }

  private showClearFeedback(surface: ArkWebSurface): void {
    const outcome = this.clearOutcome;
    // Register the priority toast host before publishing. A host switch would
    // retire a toast published to the old host while the Web was mounting.
    if (outcome === undefined || this.feedbackHostSurface !== surface ||
      this.currentSurface !== surface || !this.interactive) return;
    this.clearOutcome = undefined;
    const message = outcome.report === 'cleared' ? '已清除登录态和旧检测报告' :
      outcome.report === 'unsupported' ? '已清除登录态，旧检测报告暂无法清除' :
      '已清除登录态，未能确认旧检测报告已清除';
    this.transientFeedback.show(() => this.getUIContext(), {
      message, tone: outcome.report === 'cleared' ? 'success' : 'info', key: `source-login-clear:${surface.id}`,
    }, () => this.mounted && this.interactive && this.currentSurface === surface &&
      requireArkWebExecutionHost().isSurfaceCurrent(surface));
  }

  private surfacesForRender(id: number): ArkWebSurface[] {
    return this.currentSurface?.id === id ? [this.currentSurface] : [];
  }

  private fontScale(): number {
    return readerReadableFontScale(this.readerWindowMetricsRevision < 0 ? 1 : readerWindowMetrics().systemFontScale);
  }

  private recordHostArea(area: Area): void {
    if (!this.mounted) return;
    this.hostArea = {
      width: readerPageAreaLength(area.width), height: readerPageAreaLength(area.height),
      left: readerPageAreaLength(area.globalPosition.x), top: readerPageAreaLength(area.globalPosition.y),
    };
    if (this.interactive) this.publishHostArea();
  }

  private publishHostArea(): void {
    const area = this.hostArea;
    if (area === undefined) return;
    if (this.hostWidth !== area.width) this.hostWidth = area.width;
    if (this.hostHeight !== area.height) this.hostHeight = area.height;
    if (this.hostX !== area.left) this.hostX = area.left;
    if (this.hostY !== area.top) this.hostY = area.top;
  }

  private safeLeft(): number {
    const windowLeft = readerInteractiveSafeLeft(readerWindowMetrics(), true);
    return Math.max(0, Math.max(windowLeft, this.interactiveBounds?.left ?? windowLeft) - this.hostX);
  }
  private safeTop(): number {
    const windowTop = readerInteractiveSafeTop(readerWindowMetrics(), true);
    return Math.max(0, Math.max(windowTop, this.interactiveBounds?.top ?? windowTop) - this.hostY);
  }
  private safeWidth(): number {
    const metrics = readerWindowMetrics();
    const windowRight = metrics.windowRect.width - readerInteractiveSafeRight(metrics, true);
    const bounds = this.interactiveBounds;
    const right = bounds === undefined ? windowRight : Math.min(windowRight, bounds.left + bounds.width);
    return Math.max(0, Math.min(this.hostWidth > 0 ? this.hostWidth : metrics.windowRect.width,
      right - this.hostX) - this.safeLeft());
  }
  private safeHeight(): number {
    const metrics = readerWindowMetrics();
    const bottom = readerKeyboardHostBottom(metrics, this.hostY,
      this.hostHeight > 0 ? this.hostHeight : metrics.windowRect.height,
      this.hostX + this.safeLeft(), this.safeWidth());
    const bounds = this.interactiveBounds;
    const paneBottom = bounds === undefined ? bottom : Math.min(bottom, bounds.top + bounds.height - this.hostY);
    return Math.max(0, paneBottom - this.safeTop());
  }
  private toolbarHeight(): number {
    const lines = 14.5 * 1.5 + (this.currentHost.length > 0 ? 10.5 * 1.5 + 2 : 0);
    return Math.min(this.safeHeight(), Math.max(this.measuredToolbarHeight, 48, lines * this.fontScale() + 4));
  }

  private controlsHeight(): number {
    const codeInputHeight = this.requireCodeInput ? 48 : 0;
    return Math.min(Math.max(0, this.safeHeight() - this.toolbarHeight()),
      Math.max(this.measuredControlsHeight, (4 / this.controlsColumns()) * this.controlsActionHeight() + codeInputHeight));
  }

  private controlsColumns(): number {
    const available = Math.max(0, this.safeWidth() - 16);
    const longest = 5 * 12 * this.fontScale() + 4;
    return available >= 4 * Math.max(44, longest) ? 4 : 2;
  }

  private controlsActionHeight(): number {
    const scale = this.fontScale();
    const width = Math.max(0, this.safeWidth() - 16) / this.controlsColumns();
    const charsPerLine = Math.max(1, Math.floor((width - 4) / (12 * scale)));
    const lines = Math.ceil(5 / charsPerLine);
    return Math.max(44, Math.ceil(lines * 18 * scale + 24));
  }

  private toolbarActionWidth(): number {
    return Math.max(60, Math.ceil(2 * 13 * this.fontScale()) + 8);
  }
  private toolbarAreaHandler(surface: ArkWebSurface): (_old: Area, next: Area) => void {
    const revision = this.readerWindowMetricsRevision;
    return (_old: Area, next: Area): void => {
      if (!this.mounted || !this.interactive || this.currentSurface !== surface ||
        revision !== this.readerWindowMetricsRevision) return;
      const height = readerPageAreaLength(next.height);
      if (Number.isFinite(height) && height >= 0 && Math.abs(height - this.measuredToolbarHeight) > 0.1) {
        this.measuredToolbarHeight = height;
      }
    };
  }

  private controlsAreaHandler(surface: ArkWebSurface): (_old: Area, next: Area) => void {
    const revision = this.readerWindowMetricsRevision;
    return (_old: Area, next: Area): void => {
      if (!this.mounted || !this.interactive || this.currentSurface !== surface ||
        revision !== this.readerWindowMetricsRevision) return;
      const height = readerPageAreaLength(next.height);
      if (Number.isFinite(height) && height >= 0 && Math.abs(height - this.measuredControlsHeight) > 0.1) {
        this.measuredControlsHeight = height;
      }
    };
  }

  private color(role: ReaderAppColorRole): string {
    return readerAppColor(role, this.appThemeScheme);
  }

  private browserTransition(): TransitionEffect {
    if (this.reduceMotion) return TransitionEffect.OPACITY.animation(readerMotionAnimateParam('app.navigation.push', true));
    return TransitionEffect.asymmetric(
      TransitionEffect.OPACITY.combine(TransitionEffect.translate({ y: 6 }))
        .animation(readerMotionAnimateParam('app.navigation.push', false)),
      TransitionEffect.OPACITY.animation(readerMotionAnimateParam('app.navigation.pop', false)));
  }

  private blockArkWebRequest(request: WebResourceRequest, surface: ArkWebSurface): boolean {
    let mainFrame = true;
    try { mainFrame = request.isMainFrame(); } catch (_) { /* Unknown frame keeps the conservative denial. */ }
    let method: string | undefined = undefined;
    try { method = request.getRequestMethod(); } catch (_) { /* Unknown methods cannot be replayed. */ }
    return requireArkWebExecutionHost().blockNetworkUrl(request.getRequestUrl(), surface, mainFrame, method);
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      if (this.interactive && this.interactiveBounds === undefined) {
        // Full-screen modal login/captcha must paint the whole host rect,
        // including top status-bar, bottom navigation-bar and landscape cutout
        // safe areas, so the reading page underneath never shows through.
        Row() {}
          .width(this.hostWidth > 0 ? this.hostWidth : '100%')
          .height(this.hostHeight > 0 ? this.hostHeight : '100%')
          .position({ x: 0, y: 0 })
          .backgroundColor(this.color('TOK_PAPER'))
          .expandSafeArea([SafeAreaType.SYSTEM, SafeAreaType.CUTOUT],
            [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM, SafeAreaEdge.START, SafeAreaEdge.END])
          .transition(this.browserTransition())
          .hitTestBehavior(HitTestMode.None);
      }
      if (this.interactive) {
        Row() {}
          .width(this.safeWidth()).height(this.safeHeight())
          .position({ x: this.safeLeft(), y: this.safeTop() })
          .backgroundColor(this.color('TOK_PAPER'))
          .transition(this.browserTransition())
          .hitTestBehavior(HitTestMode.None);
      }
      ForEach(this.surfacesForRender(this.surfaceId), (surface: ArkWebSurface) => {
        Web({
          src: 'about:blank',
          controller: surface.controller,
          incognitoMode: true,
        })
          .opacity(this.interactive ? 1 : 0.001)
          .javaScriptAccess(true)
          .domStorageAccess(true)
          .fileAccess(false)
          .onlineImageAccess(this.interactive)
          .width(this.interactive ? this.safeWidth() : 1)
          .height(this.interactive ? Math.max(0, this.safeHeight() - this.toolbarHeight() - this.controlsHeight()) : 1)
          .position({ x: this.interactive ? this.safeLeft() : 0,
            y: this.interactive ? this.safeTop() + this.toolbarHeight() : 0 })
          .animation({ duration: 0 })
          // Background source execution must not acquire keyboard/navigation
          // focus. Hit-test exclusion alone only excludes pointer events.
          .focusable(this.interactive && !this.clearing && this.navigationError === undefined)
          .focusOnTouch(this.interactive && !this.clearing && this.navigationError === undefined)
          .hitTestBehavior(this.interactive && !this.clearing && this.navigationError === undefined ? HitTestMode.Default : HitTestMode.None)
          .onControllerAttached((): void => {
            requireArkWebExecutionHost().attachController(surface);
          })
          .onDisAppear((): void => {
            if (this.interactiveBackSurface === surface) {
              this.interactiveBackSurface = undefined;
              if (this.mountToken.length > 0) this.onInputCaptureChange(false, this.mountToken);
            }
            requireArkWebExecutionHost().detachController(surface);
          })
          .onOverrideUrlLoading((request): boolean =>
            this.blockArkWebRequest(request, surface))
          .onInterceptRequest((event): WebResourceResponse => {
            // API 23 documents null as "continue loading", but its callback
            // declaration omits null from the return type.
            if (!this.blockArkWebRequest(event.request, surface)) {
              if (this.diagnosticResourceProvider !== undefined) {
                return this.diagnosticResourceProvider(event.request.getRequestUrl());
              }
              return null!;
            }
            const denied = new WebResourceResponse();
            denied.setResponseCode(403);
            denied.setReasonMessage('Blocked by network policy');
            denied.setResponseMimeType('text/plain');
            denied.setResponseData('Network target blocked');
            return denied;
          })
          .onPageBegin((event): void => {
            if (!requireArkWebExecutionHost().observeDiagnosticPageBegin(event.url, surface)) return;
            if (!requireArkWebExecutionHost().isSurfaceCurrent(surface)) return;
            if (httpUrlHostname(event.url) !== undefined) {
              this.updateAddress(event.url);
              this.pageLoading = true;
              this.pageProgress = 0;
            }
          })
          .onNavigationEntryCommitted((event): void => {
            if (!event.isMainFrame || !this.interactive || !requireArkWebExecutionHost().isSurfaceCurrent(surface)) return;
            if (event.isSameDocument) {
              requireArkWebExecutionHost().onSameDocumentNavigation(event.url, surface);
              this.updateAddress(event.url);
              this.pageLoading = false;
            }
            this.updateHistory(surface);
          })
          .onProgressChange((event): void => {
            if (!this.interactive || !this.pageLoading || !requireArkWebExecutionHost().isSurfaceCurrent(surface)) return;
            this.pageProgress = Math.min(100, Math.max(0, event.newProgress));
          })
          .onResourceLoad((event): void => {
            requireArkWebExecutionHost().onResourceLoad(event.url, surface);
          })
          .onErrorReceive((event): void => {
            requireArkWebExecutionHost().onNativeError(event.request.getRequestUrl(), event.request.isMainFrame(),
              event.error.getErrorCode(), event.error.getErrorInfo(), surface);
          })
          .onHttpErrorReceive((event): void => {
            requireArkWebExecutionHost().onNativeHttpError(event.request.getRequestUrl(), event.request.isMainFrame(),
              event.response.getResponseCode(), surface);
          })
          .onPageEnd((event): void => {
            if (!requireArkWebExecutionHost().onPageEnd(event.url, surface) || httpUrlHostname(event.url) === undefined) return;
            this.updateAddress(event.url);
            this.pageLoading = false;
            if (this.interactive) this.updateHistory(surface);
          })

        if (this.interactive) {
          Scroll() {
          Row({ space: 8 }) {
            Button({ type: ButtonType.Capsule, stateEffect: false }) {
              Text('取消')
                .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM)
                .fontSize(13)
                .fontColor(this.color('app.sourceUi.primary'))
                .opacity(this.clearing ? 0.45 : 1)
                .accessibilityLevel('no');
            }
              .scale(readerPressScale(this.toolbarPress?.key === 'cancel', this.reduceMotion))
              .opacity(readerPressOpacity(this.toolbarPress?.key === 'cancel', this.reduceMotion))
              .animation(readerPressAnimation(this.reduceMotion))
              .width(this.toolbarActionWidth()).constraintSize({ minWidth: 44, minHeight: 44 })
              .padding(0).enabled(!this.clearing)
              .attributeModifier(new ReaderActionAccessibility('取消登录', !this.clearing, false, true,
                new ReaderPressFeedback(Color.Transparent, this.appThemeScheme, 'native', undefined, !this.clearing), 'nativeButton'))
              .defaultFocus(true)
              .onTouch((event: TouchEvent): void => this.observeToolbarPress(event, 'cancel'))
              .onClick((): void => requireArkWebExecutionHost().cancelInteractive(surface));
            Column({ space: 2 }) {
              Text(this.title)
                .width('100%')
                .fontFamily(READER_FONT_NOTO_SANS_SC_UI_BOLD)
                .fontSize(14.5).textAlign(TextAlign.Center)
                .fontColor(this.color('TOK_INK'))
                .maxLines(1)
                .textOverflow({ overflow: TextOverflow.Ellipsis });
              if (this.currentHost.length > 0) {
                Row({ space: 4 }) {
                  if (this.currentUrl.startsWith('https://')) {
                    ReaderSymbolIcon({
                      symbol: readerUiSymbol('lock'), iconSize: 11,
                      iconColor: this.color('app.sourceUi.muted'),
                    });
                  }
                  Text(this.currentHost)
                    .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR).fontSize(10.5)
                    .fontColor(this.color('app.sourceUi.muted'))
                    .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
                }.justifyContent(FlexAlign.Center).width('100%');
              }
            }
            .layoutWeight(1)
            .alignItems(HorizontalAlign.Center);
            Button({ type: ButtonType.Capsule, stateEffect: false }) {
              Text('完成')
                .fontFamily(READER_FONT_NOTO_SANS_SC_UI_BOLD).fontSize(13)
                .fontColor(this.color('app.sourceUi.onPrimary')).textAlign(TextAlign.Center)
                .accessibilityLevel('no');
            }
              .scale(readerPressScale(this.toolbarPress?.key === 'finish', this.reduceMotion))
              .opacity(readerPressOpacity(this.toolbarPress?.key === 'finish', this.reduceMotion, this.canFinishInteractive() ? 1 : 0.45))
              .animation(readerPressAnimation(this.reduceMotion))
              .width(this.toolbarActionWidth()).constraintSize({ minWidth: 44, minHeight: 32 })
              .padding({ top: 4, bottom: 4 }).responseRegion([
                { x: 0, y: 0, width: '100%', height: '100%' }, { x: 0, y: -6, width: '100%', height: 44 },
              ])
              .enabled(this.canFinishInteractive())
              .attributeModifier(new ReaderActionAccessibility('完成登录', this.canFinishInteractive(), false, true,
                new ReaderPressFeedback(this.color('app.sourceUi.primary'), this.appThemeScheme, 'native', undefined, this.canFinishInteractive()),
                'nativeButton'))
              .onTouch((event: TouchEvent): void => this.observeToolbarPress(event, 'finish'))
              .onClick((): void => this.submitInteractiveCompletion(surface));
          }
          .width(this.safeWidth())
          .constraintSize({ minHeight: 44 })
          .padding({ left: 12, right: 12, top: 2, bottom: 2 })
          .onAreaChange(this.toolbarAreaHandler(surface))
          .alignItems(VerticalAlign.Center)
          .backgroundColor(this.color('TOK_CARD_BG'))
          .border({ width: { bottom: 1 }, color: this.color('TOK_LINE') });
          }.width(this.safeWidth()).height(this.toolbarHeight())
            .position({ x: this.safeLeft(), y: this.safeTop() }).scrollBar(BarState.Auto).clip(true)
            .transition(this.browserTransition());

          if (this.navigationError !== undefined) {
            Column() {
              Scroll() {
                ReaderPageState({
                  title: this.navigationError.title,
                  message: this.navigationError.message,
                  actionLabel: this.navigationError.retryable ? '重试' : '',
                  actionGeneration: this.navigationError.generation,
                  actionEnabled: !this.clearing,
                  secondaryActionLabel: '取消登录',
                  secondaryActionEnabled: !this.clearing,
                  inkColor: this.color('TOK_INK'),
                  mutedColor: this.color('app.sourceUi.muted'),
                  onAction: (expected: number): void => {
                    if (!this.interactive || this.clearing || this.currentSurface !== surface) return;
                    requireArkWebExecutionHost().retryInteractive(surface, expected);
                  },
                  onSecondaryAction: (): void => {
                    if (!this.interactive || this.clearing || this.currentSurface !== surface) return;
                    requireArkWebExecutionHost().cancelInteractive(surface);
                  },
                });
              }.width('100%').constraintSize({ maxHeight: '100%' }).scrollBar(BarState.Off);
            }
            .width(this.safeWidth())
            .height(Math.max(0, this.safeHeight() - this.toolbarHeight() - this.controlsHeight()))
            .position({ x: this.safeLeft(), y: this.safeTop() + this.toolbarHeight() })
            .justifyContent(FlexAlign.Center)
            .backgroundColor(this.color('TOK_PAPER'))
            .hitTestBehavior(HitTestMode.Default)
            .onTouch((event: TouchEvent): void => { event.stopPropagation(); });
          }

          if (this.pageLoading && this.pageProgress > 0) {
            Row() {}
              .width(this.safeWidth() * this.pageProgress / 100).height(2)
              .position({ x: this.safeLeft(), y: this.safeTop() + this.toolbarHeight() })
              .backgroundColor(readerAppColor('app.sourceUi.primary', this.appThemeScheme))
              .hitTestBehavior(HitTestMode.None);
          }

          Scroll() {
            Column({ space: 6 }) {
              if (this.requireCodeInput) {
                TextInput({ text: this.captchaCodeInput, placeholder: '请输入验证码' })
                  .width('100%')
                  .constraintSize({ minHeight: 40 })
                  .padding({ left: 12, right: 12 })
                  .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR)
                  .fontSize(14)
                  .fontColor(this.color('TOK_INK'))
                  .placeholderColor(this.color('app.sourceUi.muted'))
                  .backgroundColor(this.color('TOK_SURFACE_FIELD'))
                  .borderRadius(8)
                  .border({ width: 1, color: this.color(this.codeRequiredHint ? 'TOK_DANGER' : 'TOK_LINE') })
                  .enabled(!this.clearing && this.navigationError === undefined)
                  .onChange((value: string): void => {
                    this.captchaCodeInput = value;
                    if (this.codeRequiredHint && value.trim().length > 0) this.codeRequiredHint = false;
                  })
                  .onSubmit((): void => this.submitInteractiveCompletion(surface));
              }
              Flex({ direction: FlexDirection.Row, wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center }) {
                ArkWebBrowserActionButton({ scheme: this.appThemeScheme, text: '后退',
                  actionEnabled: this.canGoBack && !this.clearing && !this.pageLoading && !this.navigationPending,
                  symbol: 'chevronLeft',
                  danger: false, columns: this.controlsColumns(), minHeight: this.controlsActionHeight(),
                  onAction: (): void => this.navigate(surface, 'back') });
                ArkWebBrowserActionButton({ scheme: this.appThemeScheme, text: '前进',
                  actionEnabled: this.canGoForward && !this.clearing && !this.pageLoading && !this.navigationPending,
                  symbol: 'chevronRight',
                  danger: false, columns: this.controlsColumns(), minHeight: this.controlsActionHeight(),
                  onAction: (): void => this.navigate(surface, 'forward') });
                if (this.pageLoading || this.navigationPending) {
                  ArkWebBrowserActionButton({ scheme: this.appThemeScheme, text: '停止加载',
                    actionEnabled: !this.clearing,
                    symbol: 'stop',
                    danger: false, columns: this.controlsColumns(), minHeight: this.controlsActionHeight(),
                    onAction: (): void => this.navigate(surface, 'stop') });
                } else {
                  ArkWebBrowserActionButton({ scheme: this.appThemeScheme, text: '刷新',
                    actionEnabled: !this.clearing,
                    symbol: 'refresh',
                    danger: false, columns: this.controlsColumns(), minHeight: this.controlsActionHeight(),
                    onAction: (): void => this.navigate(surface, 'refresh') });
                }
                ArkWebBrowserActionButton({ scheme: this.appThemeScheme, text: '清除登录态',
                  actionEnabled: this.canClear && !this.clearing,
                  symbol: 'trash',
                  danger: true, columns: this.controlsColumns(), minHeight: this.controlsActionHeight(),
                  onAction: (): void => this.clearSession(surface) });
              }
            }
            .width(this.safeWidth()).constraintSize({ minHeight: 44 }).padding({ left: 8, right: 8 })
            .onAreaChange(this.controlsAreaHandler(surface))
            .backgroundColor(this.color('TOK_CARD_BG'))
            .border({ width: { top: 1 }, color: this.color('TOK_LINE') });
          }
          .width(this.safeWidth()).height(this.controlsHeight())
          .position({ x: this.safeLeft(), y: this.safeTop() + this.safeHeight() - this.controlsHeight() })
          .scrollBar(BarState.Auto).clip(true).transition(this.browserTransition());

          ReaderTransientToast({ priority: 10, bounded: true })
            .width(this.safeWidth()).height(this.safeHeight())
            .position({ x: this.safeLeft(), y: this.safeTop() })
            .hitTestBehavior(HitTestMode.None)
            .onAppear((): void => {
              this.feedbackHostSurface = surface;
              this.showClearFeedback(surface);
            })
            .onDisAppear((): void => {
              if (this.feedbackHostSurface === surface) this.feedbackHostSurface = undefined;
            });
        }
      }, (surface: ArkWebSurface): string => `${surface.id}`)
    }
    .width('100%').height('100%')
    .onAreaChange((_old: Area, next: Area): void => this.recordHostArea(next))
    .accessibilityLevel(this.interactive ? 'auto' : 'no-hide-descendants')
    .hitTestBehavior(this.interactive ? HitTestMode.Default : HitTestMode.Transparent)
    .zIndex(10000)
  }
}
