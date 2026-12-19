import { isReaderNativeChromeStyle, type ReaderNavigationPreferences } from '../../common/HarmonyCapabilityPolicy';
import { ReaderFloatingGlassButton, readerFloatingGlassPaint } from '../controls/ReaderFloatingGlassButton';
import { readerMoreSymbol, readerUiSymbol } from '../foundation/ReaderActionIconResources';
import { readerPressAnimation, readerPressOpacity, readerPressPointer, readerPressScale } from '../foundation/ReaderPressMotion';
import { readerAppColor } from '../foundation/ReaderAppColors';
import { TOK_SCREEN_INSET } from '../foundation/ReaderLayoutTokens';
import { READER_CIRCULAR_ACTION_DISC_VP, READER_CIRCULAR_ACTION_TARGET_OFFSET_VP,
  READER_CIRCULAR_ACTION_TARGET_VP } from '../foundation/ReaderSurfaceResolvers';
import { readerMorePresentation, type ReaderSymbolPresentation } from '../foundation/ReaderUiSymbolCatalog';
import { readerWindowMetrics } from '../foundation/ReaderWindowEnvironment';
import { readerInteractiveSafeLeft, readerInteractiveSafeRight, type ReaderWindowMetricsSnapshot } from '../foundation/ReaderWindowMetrics';
import { readerExpandedLayout } from '../layout/ReaderLayoutCapability';
import { readerPageAreaLength } from '../layout/ReaderPageShell';
import { READER_FLOATING_ACTION_DISC_MARGIN_VP, READER_PRIMARY_ACTION_TOP_GAP_VP,
  READER_TOP_BAR_HEIGHT_VP } from '../layout/ReaderScrollLayout';
import { defaultNavigationPreferences } from '../surfaces/ReaderSurfaceMaterial';
import { readerClassicFloatingSurface } from '../surfaces/ReaderSurfaceSpecs';

export interface ReaderSecondaryAction {
  label: string;
  id: string;
  onAction: () => void;
  symbol?: Resource;
  presentation?: ReaderSymbolPresentation;
  enabled?: boolean;
  emphasized?: boolean;
  borderless?: boolean;
}

export interface ReaderSecondaryHeader {
  title: string;
  subtitle: string;
  opacity: number;
  covered: boolean;
  overDarkBackdrop?: boolean;
  leading?: ReaderSecondaryAction;
  trailing: ReaderSecondaryAction[];
}

/** One binding follows the lifetime of a single native destination. */
@Observed
export class ReaderSecondaryChrome {
  header: ReaderSecondaryHeader | undefined = undefined;
  private owner: Object | undefined = undefined;

  readonly hdsAvailable: boolean;

  constructor(hdsAvailable: boolean) {
    this.hdsAvailable = hdsAvailable;
  }

  enabled(): boolean {
    return !readerExpandedLayout(readerWindowMetrics());
  }

  nativeTitle(preferences: ReaderNavigationPreferences): boolean {
    return this.enabled() && this.hdsAvailable && isReaderNativeChromeStyle(preferences);
  }

  publish(owner: Object, header: ReaderSecondaryHeader): void {
    this.owner = owner;
    this.header = header;
  }

  release(owner: Object): void {
    if (this.owner !== owner) return;
    this.owner = undefined;
    this.header = undefined;
  }
}

const ACTION_GAP_VP = 4;
const CIRCULAR_SLOT_VP = READER_CIRCULAR_ACTION_TARGET_VP;
const LABEL_SIZE_FP = 13;
const LABEL_LINE_HEIGHT_FP = 17;
const NATIVE_LABEL_SIDE_PADDING_VP = 4;
const TITLE_SPACE_VP = 64;

interface ReaderSecondaryActionSize {
  width: number;
  height: number;
}

function measureActionLabel(context: UIContext, label: string, fontSize: number, lineHeight?: number,
  fontWeight?: FontWeight): ReaderSecondaryActionSize {
  try {
    const metric = context.getMeasureUtils().measureTextSize({
      textContent: label, fontSize: fontSize + 'fp', fontWeight,
      lineHeight: lineHeight === undefined ? undefined : lineHeight + 'fp',
    });
    const width = context.px2vp(Number(metric.width));
    const height = context.px2vp(Number(metric.height));
    if (Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0) return { width, height };
  } catch (_) { /* Keep access through the native menu while direct text measurement is unavailable. */ }
  return { width: Infinity, height: Infinity };
}

function measureAction(context: UIContext, action: ReaderSecondaryAction): ReaderSecondaryActionSize {
  if (action.symbol !== undefined) return { width: CIRCULAR_SLOT_VP, height: CIRCULAR_SLOT_VP };
  const label = measureActionLabel(context, action.label, LABEL_SIZE_FP, LABEL_LINE_HEIGHT_FP,
    action.emphasized ? FontWeight.Medium : undefined);
  const sideInset = NATIVE_LABEL_SIDE_PADDING_VP + READER_FLOATING_ACTION_DISC_MARGIN_VP;
  return { width: Math.max(CIRCULAR_SLOT_VP, Math.ceil(label.width + 2 * sideInset)), height: Math.ceil(label.height + 8) };
}

function actionGroupSize(context: UIContext, actions: ReaderSecondaryAction[]): ReaderSecondaryActionSize {
  const result: ReaderSecondaryActionSize = { width: Math.max(0, actions.length - 1) * ACTION_GAP_VP, height: 0 };
  for (const action of actions) {
    const size = measureAction(context, action);
    result.width += size.width;
    result.height = Math.max(result.height, size.height);
  }
  return result;
}

function needsActionMenu(size: ReaderSecondaryActionSize, width: number): boolean {
  return size.width > width || size.height > CIRCULAR_SLOT_VP;
}

export function readerSecondaryActionPadding(metrics: ReaderWindowMetricsSnapshot): number {
  return Math.max(TOK_SCREEN_INSET - READER_FLOATING_ACTION_DISC_MARGIN_VP,
    readerInteractiveSafeLeft(metrics), readerInteractiveSafeRight(metrics));
}

export function readerSecondaryActionSideWidth(windowWidth: number, outerInset: number): number {
  const width = windowWidth > 0 ? windowWidth : 360;
  return Math.max(CIRCULAR_SLOT_VP, Math.floor((width - outerInset - TITLE_SPACE_VP) / 2));
}

export function readerSecondaryActionGroupWidth(context: UIContext, actions: ReaderSecondaryAction[], limit: number): number {
  const size = actionGroupSize(context, actions);
  return needsActionMenu(size, limit) ? CIRCULAR_SLOT_VP : size.width;
}

@Component
struct ReaderSecondaryTitleAction {
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @State private pressPointer: number = -1;
  @Prop @Watch('resetPress') action: ReaderSecondaryAction;
  @Prop @Watch('resetPress') active: boolean = false;
  @Prop @Watch('resetPress') nativeTitle: boolean = true;
  @Prop overDarkBackdrop: boolean = false;
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerSystemScheme') private systemScheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences')
  private navigationPreferences: ReaderNavigationPreferences = defaultNavigationPreferences();
  onAction: () => void = (): void => {};

  aboutToDisappear(): void { this.resetPress(); }
  private resetPress(): void { this.pressPointer = -1; }

  @Styles
  private labelPress() {
    .scale(readerPressScale(this.pressPointer >= 0, this.reduceMotion))
    .opacity(readerPressOpacity(this.pressPointer >= 0, this.reduceMotion, this.action.enabled === false ? 0.45 : 1))
    .animation(readerPressAnimation(this.reduceMotion))
    .onTouch((event: TouchEvent): void => {
      this.pressPointer = readerPressPointer(event, this.pressPointer, this.active && this.action.enabled !== false);
    })
  }

  private actionWidth(): number {
    this.metricsRevision;
    const width = measureAction(this.getUIContext(), this.action).width;
    return Number.isFinite(width) ? width : CIRCULAR_SLOT_VP;
  }

  @Builder
  private actionLabel() {
    Text(this.action.label)
      .fontSize(LABEL_SIZE_FP)
      .lineHeight(LABEL_LINE_HEIGHT_FP + 'fp')
      .fontWeight(this.action.emphasized ? FontWeight.Medium : FontWeight.Normal)
      .maxLines(1)
      .textOverflow({ overflow: TextOverflow.Ellipsis })
      .fontColor(readerAppColor(this.action.emphasized ? 'TOK_PRIMARY_DARK' : 'TOK_INK', this.scheme));
  }

  @Builder
  private nativeLabelAction() {
    Button({ type: ButtonType.Capsule, stateEffect: false }) { this.actionLabel(); }
      .labelPress()
      .allowForceDark(false)
      .id(this.action.id)
      .width(this.actionWidth() - 2 * READER_FLOATING_ACTION_DISC_MARGIN_VP)
      .height(READER_CIRCULAR_ACTION_DISC_VP)
      .margin(READER_FLOATING_ACTION_DISC_MARGIN_VP)
      .padding({ left: NATIVE_LABEL_SIDE_PADDING_VP, right: NATIVE_LABEL_SIDE_PADDING_VP })
      .clip(false)
      .responseRegion({ x: READER_CIRCULAR_ACTION_TARGET_OFFSET_VP, y: READER_CIRCULAR_ACTION_TARGET_OFFSET_VP,
        width: this.actionWidth(), height: READER_CIRCULAR_ACTION_TARGET_VP })
      .attributeModifier(readerFloatingGlassPaint(this.navigationPreferences, this.scheme, this.systemScheme, true))
      .enabled(this.active && this.action.enabled !== false)
      .hitTestBehavior(HitTestMode.Block)
      .accessibilityText(this.action.label)
      .onClick((): void => this.onAction());
  }

  @Builder
  private borderlessLabelAction() {
    Button({ type: ButtonType.Capsule, stateEffect: false }) { this.actionLabel(); }
      .labelPress()
      .id(this.action.id).width(this.actionWidth()).height(CIRCULAR_SLOT_VP)
      .padding({ left: 6, right: 6 })
      .backgroundColor(Color.Transparent)
      .hitTestBehavior(this.nativeTitle ? HitTestMode.Block : HitTestMode.Default)
      .enabled(this.active && this.action.enabled !== false)
      .accessibilityText(this.action.label)
      .onClick((): void => this.onAction());
  }

  @Builder
  private classicLabelAction() {
    Button({ type: ButtonType.Capsule, stateEffect: false }) { this.actionLabel(); }
      .labelPress()
      .id(this.action.id).width(this.actionWidth()).height(CIRCULAR_SLOT_VP)
      .padding({ left: 6, right: 6 }).backgroundColor(readerClassicFloatingSurface(this.scheme))
      .enabled(this.active && this.action.enabled !== false)
      .accessibilityText(this.action.label)
      .onClick((): void => this.onAction());
  }

  build() {
    if (this.action.symbol !== undefined) {
      ReaderFloatingGlassButton({
        symbol: this.action.symbol, presentation: this.action.presentation ?? 'system',
        identity: this.action.id, label: this.action.label, actionEnabled: this.active && this.action.enabled !== false,
        scheme: this.scheme, systemScheme: this.systemScheme, navigationPreferences: this.navigationPreferences,
        inNativeTitleBar: this.nativeTitle, overDarkBackdrop: this.overDarkBackdrop, onAction: this.onAction,
      });
    } else if (this.action.borderless) {
      this.borderlessLabelAction();
    } else if (this.nativeTitle) {
      this.nativeLabelAction();
    } else {
      this.classicLabelAction();
    }
  }
}

@Component
export struct ReaderSecondaryActionGroup {
  @Prop actions: ReaderSecondaryAction[] = [];
  @Prop active: boolean = false;
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;
  @Prop widthLimit: number = CIRCULAR_SLOT_VP;
  @Prop nativeTitle: boolean = true;
  @Prop overDarkBackdrop: boolean = false;
  @Prop trailing: boolean = true;
  @State private menuOpen: boolean = false;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerSystemScheme') private systemScheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences')
  private navigationPreferences: ReaderNavigationPreferences = defaultNavigationPreferences();

  private useMenu(): boolean {
    this.metricsRevision;
    return needsActionMenu(actionGroupSize(this.getUIContext(), this.actions), this.widthLimit);
  }

  private currentAction(previous: ReaderSecondaryAction): ReaderSecondaryAction {
    return this.actions.find((action: ReaderSecondaryAction): boolean => action.id === previous.id) ?? previous;
  }

  private invoke(id: string): void {
    const current = this.actions.find((item: ReaderSecondaryAction): boolean => item.id === id);
    if (this.active && current?.enabled !== false) current?.onAction();
  }

  private menuItems(): MenuElement[] {
    return this.actions.map((action: ReaderSecondaryAction): MenuElement => ({
      value: action.label, enabled: this.active && action.enabled !== false,
      action: (): void => this.invoke(action.id),
    }));
  }

  build() {
    Row({ space: ACTION_GAP_VP }) {
      if (this.useMenu()) {
        ReaderFloatingGlassButton({
          symbol: readerMoreSymbol(this.nativeTitle), presentation: readerMorePresentation(this.nativeTitle),
          identity: this.trailing ? 'reader-secondary-trailing-menu' : 'reader-secondary-leading-menu',
          label: '更多操作', actionEnabled: this.active, scheme: this.scheme, systemScheme: this.systemScheme,
          navigationPreferences: this.nativeTitle ? this.navigationPreferences :
            { override: 'unset', renderMode: this.navigationPreferences.renderMode },
          inNativeTitleBar: this.nativeTitle, overDarkBackdrop: this.overDarkBackdrop,
          onAction: (): void => { this.menuOpen = true; },
        }).bindMenu(this.active && this.menuOpen, this.menuItems(), {
          placement: this.trailing ? Placement.BottomRight : Placement.BottomLeft,
          onDisappear: (): void => { this.menuOpen = false; },
        });
      } else {
        ForEach(this.actions, (action: ReaderSecondaryAction): void => {
          ReaderSecondaryTitleAction({ action: this.currentAction(action), active: this.active, nativeTitle: this.nativeTitle, overDarkBackdrop: this.overDarkBackdrop,
            onAction: (): void => this.invoke(action.id) });
        }, (action: ReaderSecondaryAction): string => action.id);
      }
    }.hitTestBehavior(this.active ? HitTestMode.Transparent : HitTestMode.None);
  }
}

@Component
export struct ReaderSecondaryTitleBar {
  // Observe the destination's fixed chrome instance passed through the HDS builder.
  @Require @State chrome: ReaderSecondaryChrome;
  @Prop actionEnabled: boolean = false;
  @Prop viewportWidth: number = 0;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;
  @State private titleWidth: number = 0;
  @State private titleWidthRevision: number = -1;
  @State private measuredViewportWidth: number = -1;
  private mounted: boolean = false;
  private measurementEpoch: number = 0;

  aboutToAppear(): void {
    this.mounted = true;
    this.measurementEpoch += 1;
    this.titleWidthRevision = -1;
  }

  aboutToDisappear(): void {
    this.mounted = false;
  }

  private actionPadding(): number {
    this.metricsRevision;
    return readerSecondaryActionPadding(readerWindowMetrics());
  }

  private widthLimit(): number {
    const current = this.titleWidthRevision === this.metricsRevision && this.measuredViewportWidth === this.viewportWidth;
    const fallback = this.viewportWidth > 0 ? this.viewportWidth : readerWindowMetrics().windowRect.width;
    const width = current && this.titleWidth > 0 ? this.titleWidth : fallback;
    return readerSecondaryActionSideWidth(width, 2 * this.actionPadding() + 2 * ACTION_GAP_VP);
  }

  private leadingActions(): ReaderSecondaryAction[] {
    const leading = this.chrome.header?.leading;
    return leading === undefined ? [] : [leading];
  }

  private sideWidth(): number {
    return Math.max(CIRCULAR_SLOT_VP,
      readerSecondaryActionGroupWidth(this.getUIContext(), this.leadingActions(), this.widthLimit()),
      readerSecondaryActionGroupWidth(this.getUIContext(), this.chrome.header?.trailing ?? [], this.widthLimit()));
  }

  private controlsEnabled(): boolean {
    return this.actionEnabled && this.chrome.header?.covered !== true;
  }

  private titleAreaHandler(revision: number, viewportWidth: number): (_old: Area, next: Area) => void {
    const epoch = this.measurementEpoch;
    return (_old: Area, area: Area): void => {
      if (!this.mounted || epoch !== this.measurementEpoch || revision !== this.metricsRevision ||
        viewportWidth !== this.viewportWidth) return;
      const width = readerPageAreaLength(area.width);
      if (!Number.isFinite(width) || width <= 0) return;
      if (Math.abs(width - this.titleWidth) > .5) this.titleWidth = width;
      this.titleWidthRevision = revision;
      this.measuredViewportWidth = viewportWidth;
    };
  }

  private inlineSubtitle(): boolean {
    this.metricsRevision;
    const title = this.chrome.header?.title ?? '';
    const subtitle = this.chrome.header?.subtitle ?? '';
    if (subtitle.length === 0) return false;
    const context = this.getUIContext();
    return measureActionLabel(context, title, 18, undefined, FontWeight.Medium).height +
      measureActionLabel(context, subtitle, 11).height + 1 > CIRCULAR_SLOT_VP;
  }

  @Builder
  private titleCaption() {
    Text(this.chrome.header?.title ?? '')
      .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).textAlign(TextAlign.Center)
      .fontSize('18fp').fontWeight(FontWeight.Medium).fontColor(readerAppColor('TOK_INK', this.scheme));
  }

  @Builder
  private subtitleCaption() {
    Text(this.chrome.header?.subtitle ?? '')
      .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).textAlign(TextAlign.Center)
      .fontSize('11fp').fontColor(readerAppColor('TOK_MUTED', this.scheme));
  }

  build() {
    Row({ space: 4 }) {
      Row() {
        ReaderSecondaryActionGroup({ actions: this.leadingActions(), widthLimit: this.widthLimit(),
          active: this.controlsEnabled(), trailing: false, overDarkBackdrop: this.chrome.header?.overDarkBackdrop === true });
      }.width(this.sideWidth()).justifyContent(FlexAlign.Start).hitTestBehavior(HitTestMode.Transparent);
      Column({ space: 1 }) {
        if (this.inlineSubtitle()) {
          Row({ space: 4 }) {
            Column() { this.titleCaption(); }.layoutWeight(1).constraintSize({ minWidth: 0 });
            Column() { this.subtitleCaption(); }.layoutWeight(1).constraintSize({ minWidth: 0 });
          }.width('100%').justifyContent(FlexAlign.Center);
        } else {
          if ((this.chrome.header?.title ?? '').length > 0) this.titleCaption();
          if ((this.chrome.header?.subtitle ?? '').length > 0) this.subtitleCaption();
        }
      }.layoutWeight(1).constraintSize({ minWidth: 0 }).opacity(this.chrome.header?.opacity ?? 0)
        .hitTestBehavior(HitTestMode.None)
        .accessibilityLevel((this.chrome.header?.opacity ?? 0) > 0 ? 'auto' : 'no-hide-descendants');
      Row() {
        ReaderSecondaryActionGroup({ actions: this.chrome.header?.trailing ?? [], widthLimit: this.widthLimit(),
          active: this.controlsEnabled(), overDarkBackdrop: this.chrome.header?.overDarkBackdrop === true });
      }.width(this.sideWidth()).justifyContent(FlexAlign.End).hitTestBehavior(HitTestMode.Transparent);
    }
    .width('100%')
    .constraintSize({ minHeight: CIRCULAR_SLOT_VP })
    .alignItems(VerticalAlign.Center)
    .padding({ left: this.actionPadding(), right: this.actionPadding() })
    .onAreaChange(this.titleAreaHandler(this.metricsRevision, this.viewportWidth))
    .margin({ top: READER_PRIMARY_ACTION_TOP_GAP_VP })
    .opacity(this.chrome.header?.covered === true ? 0.45 : 1)
    .hitTestBehavior(this.controlsEnabled() ? HitTestMode.Transparent : HitTestMode.None)
    .accessibilityLevel(this.controlsEnabled() ? 'auto' : 'no-hide-descendants');
  }
}

interface ReaderSecondaryBackActionOptions {
  symbol?: 'back' | 'close';
  enabled?: boolean;
}

export function readerSecondaryBackAction(label: string, id: string, onAction: () => void,
  options: ReaderSecondaryBackActionOptions = {}): ReaderSecondaryAction {
  return { label, id, onAction, enabled: options.enabled ?? true, symbol: readerUiSymbol(options.symbol ?? 'back') };
}
