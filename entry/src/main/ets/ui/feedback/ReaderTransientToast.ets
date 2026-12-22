import { readerKeyboardHostBottom } from '../layout/ReaderKeyboardGeometry';
import { readerFloatingTabOccupiedHeight } from '../layout/ReaderFloatingBarMetrics';
import { readerLayoutCarrierResponseRegion } from '../layout/ReaderPageNativeAttributes';
import { readerWindowMetrics } from '../foundation/ReaderWindowEnvironment';
import { readerInteractiveSafeBottom, readerInteractiveSafeLeft, readerInteractiveSafeRight } from '../foundation/ReaderWindowMetrics';
import { MESSAGE_ACTION, MESSAGE_BODY, MESSAGE_TITLE } from '../foundation/ReaderMessageStyle';
import { readerLineHeightFp, type ReaderTextStyle } from '../foundation/ReaderTypography';
import { readerAppColor } from '../foundation/ReaderAppColors';
import { readerUiSymbol } from '../foundation/ReaderActionIconResources';
import { ReaderSymbolIcon } from '../foundation/ReaderSymbolIcon';
import type { ReaderUiSymbolKind } from '../foundation/ReaderUiSymbolCatalog';
import { readerMotionAnimateParam } from '../foundation/ReaderMotionPolicy';
import { ReaderPressFeedback } from '../foundation/ReaderPressFeedback';
import { readerPressAnimation, readerPressOpacity, readerPressPointer, readerPressScale } from '../foundation/ReaderPressMotion';
import { ReaderPostLayoutFrame } from '../layout/ReaderPostLayoutFrame';
import { readerSurfaceElevation } from '../surfaces/ReaderSurfaceSpecs';
import { announceReaderTransientToast } from './ReaderTransientAnnouncement';
import {
  READER_TRANSIENT_TOAST_REVISION_KEY,
  READER_TRANSIENT_HOST_STORAGE_KEY,
  registerReaderTransientHost,
  unregisterReaderTransientHost,
  retireReaderTransientToast,
  isReaderTransientHostAuthorized,
  invokeReaderTransientAction,
  readerTransientTextObserver,
  readReaderTransientToastForWindow,
  createReaderTransientToastState,
  type ReaderTransientTextObserver,
  type ReaderTransientToastState,
} from './ReaderTransientFeedback';

const TRANSIENT_TOAST_MIN_BOTTOM_OFFSET_VP = 98;
const TRANSIENT_TOAST_DOCK_ACTION_HEIGHT_VP = 44;
const TRANSIENT_TOAST_DOCK_VERTICAL_PADDING_VP = 24;
const TRANSIENT_TOAST_CLEARANCE_GAP_VP = 12;

/**
 * App-owned short feedback surface.
 *
 * Domain code publishes a generation-scoped fact through AppStorage. This
 * host owns only presentation and timeout cleanup, so an old timer can never
 * dismiss a newer message. It is mounted once by Index above every route.
 */
@Component
export struct ReaderTransientToast {
  @StorageProp(READER_TRANSIENT_TOAST_REVISION_KEY)
  @Watch('toastChanged') private toastRevision: number = 0;
  @State private toast: ReaderTransientToastState = createReaderTransientToastState();
  @Prop priority: number = 0;
  @Prop bounded: boolean = false;
  @Prop bottomOffset: number = 0;
  @Prop route: string = '';
  @StorageProp(READER_TRANSIENT_HOST_STORAGE_KEY) @Watch('toastChanged') private activeHost: number = 0;
  private hostId: number = -1;
  private hostWindowId: number | undefined = undefined;
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @State private pressPointer: number = -1;
  @StorageProp('readerAppForeground') @Watch('foregroundChanged') private foreground: boolean = true;
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;
  @State private displayed: boolean = false;
  @State private toastOpacity: number = 0;
  @State private toastOffsetY: number = 12;
  @State private editingHostHeight: number = -1;
  @State private editingHostY: number = 0;
  private handledGeneration: number = -1;
  private exitingGeneration: number = -1;
  private textLayoutGeneration: number = -1;
  private dismissTimer: number = -1;

  aboutToAppear(): void {
    let windowId: number | undefined = undefined;
    try { windowId = this.getUIContext().getWindowId(); } catch (_) { windowId = undefined; }
    this.hostWindowId = windowId;
    this.hostId = registerReaderTransientHost(this.priority, windowId);
    this.syncToast();
  }

  aboutToDisappear(): void {
    this.pressPointer = -1;
    this.clearDismissTimer();
    if (this.exitingGeneration >= 0 && this.exitingGeneration === this.handledGeneration) {
      retireReaderTransientToast(this.exitingGeneration);
      this.exitingGeneration = -1;
    }
    unregisterReaderTransientHost(this.hostId);
    this.hostId = -1;
  }

  toastChanged(): void {
    this.pressPointer = -1;
    this.syncToast();
  }

  foregroundChanged(): void {
    if (!this.foreground) {
      this.pressPointer = -1;
      this.clearDismissTimer();
      if (isReaderTransientHostAuthorized(this.hostId, this.toast)) {
        retireReaderTransientToast(this.handledGeneration);
      }
      this.exitingGeneration = -1;
      this.displayed = false;
      this.toastOpacity = 0;
      return;
    }
    this.syncToast();
  }

  build() {
    Stack({ alignContent: Alignment.Bottom }) {
      if (this.displayed) {
        Row() {
          Stack({ alignContent: Alignment.Center }) {
            if (this.hasCustomMark()) {
              Text(this.toast.mark?.trim() ?? '')
                .fontFamily(MESSAGE_TITLE.fontFamily)
                .fontWeight(MESSAGE_TITLE.fontWeight)
                // Domain-provided marks remain explicit text; built-in tone
                // marks use the shared SymbolGlyph renderer below.
                .fontSize('14vp')
                .fontColor(readerAppColor(this.markInkRole(), this.appThemeScheme))
                .textAlign(TextAlign.Center)
                .width(22)
                .height(22);
            } else {
              ReaderSymbolIcon({
                symbol: readerUiSymbol(this.defaultMarkSymbol()),
                iconSize: 14,
                iconColor: readerAppColor(this.markInkRole(), this.appThemeScheme),
              });
            }
          }
          .width(22)
          .height(22)
          .borderRadius(11)
          .backgroundColor(readerAppColor(this.markBackgroundRole(), this.appThemeScheme));

          Column() {
            if (this.toast.title.trim().length > 0) {
              Text(this.toast.title)
                .fontFamily(MESSAGE_ACTION.fontFamily)
                .fontWeight(MESSAGE_ACTION.fontWeight)
                .fontSize(MESSAGE_ACTION.fontSizeFp)
                .lineHeight(readerLineHeightFp(MESSAGE_ACTION.lineHeightFp, MESSAGE_ACTION.fontSizeFp))
                .fontColor(readerAppColor(this.toastInkRole(), this.appThemeScheme))
                .wordBreak(WordBreak.BREAK_WORD);
            }
            Text(this.toast.message, this.toastMessageTextOptions())
              .id(this.toastVerificationId(true))
              .fontFamily(this.toastMessageStyle().fontFamily)
              .fontWeight(this.toastMessageStyle().fontWeight)
              .fontSize(this.toastMessageStyle().fontSizeFp)
              .lineHeight(readerLineHeightFp(this.toastMessageStyle().lineHeightFp, this.toastMessageStyle().fontSizeFp))
              .fontColor(readerAppColor(this.toastInkRole(), this.appThemeScheme))
              .margin({ top: this.toast.title.length > 0 ? 2 : 0 })
              .wordBreak(WordBreak.BREAK_WORD)
              .onAreaChange(this.toastTextLayout(this.toast.generation));
          }
          .layoutWeight(1)
          .margin({ left: 10 })
          .alignItems(HorizontalAlign.Start);

          if ((this.toast.actionLabel?.trim().length ?? 0) > 0) {
            Button(this.toast.actionLabel ?? '', { type: ButtonType.Capsule, stateEffect: false })
              .scale(readerPressScale(this.pressPointer >= 0, this.reduceMotion))
              .opacity(readerPressOpacity(this.pressPointer >= 0, this.reduceMotion))
              .animation(readerPressAnimation(this.reduceMotion))
              .constraintSize({ minHeight: 30 })
              .padding({ left: 12, right: 12 })
              .margin({ left: 6, right: 0 })
              .fontFamily(MESSAGE_ACTION.fontFamily)
              .fontWeight(FontWeight.Bold)
              .fontSize(13)
              .fontColor(readerAppColor(this.toastInkRole(), this.appThemeScheme))
              .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_MESSAGE_TAG', this.appThemeScheme),
                this.appThemeScheme, 'native'))
              .responseRegion({ x: 0, y: -7, width: '100%', height: 44 })
              .onTouch((event: TouchEvent): void => {
                this.pressPointer = readerPressPointer(event, this.pressPointer, this.hasAction());
              })
              .onClick((): void => this.triggerAction());
          }
        }
        .width('100%')
        .id(this.toastVerificationId(false))
        .constraintSize({ maxWidth: 560 })
        .padding({ left: 14, right: 14, top: 12, bottom: 12 })
        .borderRadius(20)
        .backgroundColor(readerAppColor(this.toastBackgroundRole(), this.appThemeScheme))
        .border(this.toast.tone === 'error' ? undefined :
          { width: 1, color: readerAppColor('TOK_MESSAGE_FEEDBACK_BORDER', this.appThemeScheme) })
        .shadow(readerSurfaceElevation('dialog', this.appThemeScheme))
        .opacity(this.toastOpacity)
        .translate({ y: this.toastOffsetY })
        .hitTestBehavior(this.hasAction() ? HitTestMode.Default : HitTestMode.None);
      }
    }
    .width('100%')
    .height(this.bounded ? undefined : '100%')
    .onAreaChange((_old: Area, next: Area): void => {
      if (this.bounded || this.hostId < 0) return;
      const height = Number(next.height), y = Number(next.globalPosition.y);
      if (Number.isFinite(height) && height >= 0 && Math.abs(height - this.editingHostHeight) > .1) this.editingHostHeight = height;
      if (Number.isFinite(y) && Math.abs(y - this.editingHostY) > .1) this.editingHostY = y;
    })
    .padding({
      left: 15 + (this.bounded ? 0 : readerInteractiveSafeLeft(readerWindowMetrics(), true)),
      right: 15 + (this.bounded ? 0 : readerInteractiveSafeRight(readerWindowMetrics(), true)),
      bottom: this.toastBottomInset(),
    })
    .zIndex(1000)
    .visibility(this.displayed ? Visibility.Visible : Visibility.Hidden)
    .hitTestBehavior(this.hasAction() ? HitTestMode.Default : HitTestMode.None)
    .responseRegion(readerLayoutCarrierResponseRegion());
  }

  private hasAction(): boolean {
    return this.displayed && (this.toast.actionLabel?.trim().length ?? 0) > 0;
  }

  private hasCustomMark(): boolean {
    return (this.toast.mark?.trim().length ?? 0) > 0;
  }

  private defaultMarkSymbol(): ReaderUiSymbolKind {
    return this.toast.tone === 'success' ? 'check' : this.toast.tone === 'error' ? 'error' : 'info';
  }

  private triggerAction(): void {
    const generation = this.handledGeneration;
    if (!this.displayed || generation < 0 || this.toast.generation !== generation) return;
    this.clearDismissTimer();
    invokeReaderTransientAction(generation, this.hostId);
    const next = readReaderTransientToastForWindow(this.hostWindowId);
    if (!(next.visible === true && next.generation !== generation)) {
      this.displayed = false;
      this.toastOpacity = 0;
    }
  }

  private toastBackgroundRole(): 'TOK_DANGER' | 'TOK_MESSAGE_FEEDBACK' {
    return this.toast.tone === 'error' ? 'TOK_DANGER' : 'TOK_MESSAGE_FEEDBACK';
  }

  private toastInkRole(): 'TOK_ON_PRIMARY' | 'TOK_MESSAGE_FEEDBACK_INK' {
    return this.toast.tone === 'error' ? 'TOK_ON_PRIMARY' : 'TOK_MESSAGE_FEEDBACK_INK';
  }

  private markBackgroundRole(): 'TOK_ON_PRIMARY' | 'TOK_MESSAGE_FEEDBACK_MARK' {
    return this.toast.tone === 'error' ? 'TOK_ON_PRIMARY' : 'TOK_MESSAGE_FEEDBACK_MARK';
  }

  private markInkRole(): 'TOK_DANGER' | 'TOK_MESSAGE_FEEDBACK_MARK_INK' {
    return this.toast.tone === 'error' ? 'TOK_DANGER' : 'TOK_MESSAGE_FEEDBACK_MARK_INK';
  }

  private toastMessageStyle(): ReaderTextStyle {
    return this.toast.title.trim().length > 0 ? MESSAGE_BODY : MESSAGE_ACTION;
  }

  private activeTextObserver(generation: number): ReaderTransientTextObserver | undefined {
    if (!this.foreground || !this.displayed || !isReaderTransientHostAuthorized(this.hostId, this.toast) ||
      !this.toast.visible || generation !== this.toast.generation || generation !== this.handledGeneration) return undefined;
    return readerTransientTextObserver(generation, this.hostId);
  }

  private toastVerificationId(text: boolean): string {
    const generation = this.toast.generation;
    if (this.activeTextObserver(generation) === undefined) return '';
    return `reader-transient-feedback-${text ? 'text-' : ''}${generation}`;
  }

  private toastMessageTextOptions(): TextOptions | undefined {
    try {
      const options = this.activeTextObserver(this.toast.generation)?.textOptions(this.toast.message);
      return options === undefined ? undefined : options as TextOptions;
    } catch (_) { return undefined; }
  }

  private toastTextLayout(generation: number): (_old: Area, next: Area) => void {
    return (_old: Area, next: Area): void => {
      const observer = this.activeTextObserver(generation);
      if (observer === undefined || this.textLayoutGeneration === generation ||
        !(Number(next.width) > 0 && Number(next.height) > 0)) return;
      const host = this.hostId;
      const duration = this.toast.duration;
      const context = this.getUIContext();
      let retry = true;
      const observe = (): void => {
        if (host !== this.hostId || this.activeTextObserver(generation) !== observer) return;
        try {
          if (!observer.onLayout(generation, host, duration) && retry) {
            retry = false;
            context.postFrameCallback(new ReaderPostLayoutFrame(context, observe));
          }
        } catch (_) { /* Per-frame text layout observer is diagnostic; context may be destroyed. */ }
      };
      try {
        context.postFrameCallback(new ReaderPostLayoutFrame(context, observe));
        this.textLayoutGeneration = generation;
      } catch (_) { /* Cannot post frame callback on a destroyed context; observer is diagnostic-only. */ }
    };
  }

  private routeBottomClearance(): number {
    if (this.route.length === 0) return 0;
    const metrics = readerWindowMetrics();
    const safeBottom = readerInteractiveSafeBottom(metrics, false);
    const tabBar = readerFloatingTabOccupiedHeight(metrics) + TRANSIENT_TOAST_CLEARANCE_GAP_VP;
    const bottomDock = TRANSIENT_TOAST_DOCK_ACTION_HEIGHT_VP + TRANSIENT_TOAST_DOCK_VERTICAL_PADDING_VP +
      safeBottom + TRANSIENT_TOAST_CLEARANCE_GAP_VP;
    // Only primary tab routes that mount the bottom tab bar reserve its height.
    // Other routes keep the 52vp base inset instead of being lifted to 98vp.
    let clearance = this.route === 'bookshelf' || this.route === 'discover' || this.route === 'settings' ?
      Math.max(TRANSIENT_TOAST_MIN_BOTTOM_OFFSET_VP, tabBar) : 0;
    if (this.route === 'detail' || this.route === 'downloads' || this.route === 'bookshelfMultiSelect' ||
      this.route === 'source' || this.route === 'sourceTools') {
      clearance = Math.max(clearance, bottomDock);
    }
    if (this.route === 'detail') {
      clearance = Math.max(clearance, TRANSIENT_TOAST_MIN_BOTTOM_OFFSET_VP);
    }
    return clearance;
  }

  private toastBottomInset(): number {
    if (this.bounded) return this.bottomOffset > 0 ? this.bottomOffset : 16;
    const routeClearance = this.routeBottomClearance();
    const minimum = Math.max(52, routeClearance);
    if (this.metricsRevision < 0) return this.bottomOffset > 0 ? Math.max(this.bottomOffset, routeClearance) : minimum;
    const metrics = readerWindowMetrics();
    const height = this.editingHostHeight >= 0 ? this.editingHostHeight : metrics.windowRect.height;
    const keyboardLift = height - readerKeyboardHostBottom(metrics, this.editingHostY, height) + 16;
    return this.bottomOffset > 0 ? Math.max(this.bottomOffset, keyboardLift) : Math.max(minimum, keyboardLift);
  }

  private syncToast(): void {
    void this.activeHost;
    void this.toastRevision;
    const windowToast = readReaderTransientToastForWindow(this.hostWindowId);
    this.toast = windowToast;
    if (this.hostId < 0 || !isReaderTransientHostAuthorized(this.hostId, windowToast) || !this.foreground || !windowToast.visible || windowToast.message.trim().length === 0) {
      this.displayed = false;
      this.toastOpacity = 0;
      this.clearDismissTimer();
      return;
    }
    if (!Number.isSafeInteger(windowToast.generation) || windowToast.generation <= this.handledGeneration) return;
    this.handledGeneration = windowToast.generation;
    this.clearDismissTimer();
    this.displayed = true;
    this.toastOpacity = 0;
    this.toastOffsetY = this.reduceMotion ? 0 : 10;
    try {
      this.getUIContext().animateTo(readerMotionAnimateParam('message.feedback.enter', this.reduceMotion), (): void => {
        this.toastOpacity = 1;
        this.toastOffsetY = 0;
      });
    } catch (_) {
      this.toastOpacity = 1;
      this.toastOffsetY = 0;
    }
    const generation = windowToast.generation;
    announceReaderTransientToast(() => this.getUIContext(), this.hostId, generation);
    const duration = Math.max(1, Number.isFinite(windowToast.duration) ? windowToast.duration : 2000);
    this.dismissTimer = setTimeout((): void => this.dismiss(generation), duration);
  }

  private dismiss(generation: number): void {
    const current = readReaderTransientToastForWindow(this.hostWindowId);
    if (!isReaderTransientHostAuthorized(this.hostId, current)) {
      this.clearDismissTimer();
      this.exitingGeneration = -1;
      this.displayed = false;
      this.toastOpacity = 0;
      return;
    }
    if (current.generation !== generation) return;
    this.clearDismissTimer();
    this.exitingGeneration = generation;
    this.pressPointer = -1;
    const finish = (): void => {
      retireReaderTransientToast(generation);
      if (this.exitingGeneration === generation) this.exitingGeneration = -1;
      if (this.handledGeneration === generation) this.displayed = false;
    };
    try {
      this.getUIContext().animateTo(readerMotionAnimateParam('message.feedback.exit', this.reduceMotion, finish), (): void => {
        this.toastOpacity = 0;
      });
    } catch (_) {
      finish();
      if (this.handledGeneration === generation) this.toastOpacity = 0;
    }
  }

  private clearDismissTimer(): void {
    if (this.dismissTimer >= 0) clearTimeout(this.dismissTimer);
    this.dismissTimer = -1;
  }

}
