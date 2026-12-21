import lazy { uiMaterial } from '@kit.ArkUI';
import deviceInfo from '@ohos.deviceInfo';
import { readerHarmonyCapabilities } from '../../../common/HarmonyCapabilityProbe';
import { isReaderNativeChromeStyle, isReaderRealtimeBlurEnabled,
  type ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { READER_LAYOUT_DEBUG_BUILD, READER_LAYOUT_DECORATIVE_TABS, READER_LAYOUT_INVARIANT_PROPERTY }
  from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import { TOK_SCREEN_INSET } from '../../../ui/foundation/ReaderLayoutTokens';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerPressAnimation, readerPressOpacity, readerPressPointer, readerPressScale }
  from '../../../ui/foundation/ReaderPressMotion';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { TYPE_BOOK_DETAIL_ACTION, readerLineHeightFp } from '../../../ui/foundation/ReaderTypography';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { readerInteractiveSafeLeft, readerInteractiveSafeRight } from '../../../ui/foundation/ReaderWindowMetrics';
import type { LayoutInvariantTag } from '../../../ui/layout/LayoutInvariantEvaluator';
import { readerLayoutCarrierResponseRegion } from '../../../ui/layout/ReaderPageNativeAttributes';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { readerSurfaceElevation } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { readingDetailShelfControl,
  type ReadingDetailShelfAction, type ReadingDetailShelfControl } from '../presentation/ReadingDetailShelfActionPolicy';

const DETAIL_ACTION_HEIGHT_VP = 44;
const DETAIL_ACTION_RADIUS_VP = DETAIL_ACTION_HEIGHT_VP / 2;
const DETAIL_DOCK_MAX_WIDTH_VP = 440;
const DETAIL_NATIVE_DOCK_GAP_VP = 12;
const DETAIL_CLASSIC_DOCK_PADDING_VP = 4;
const DETAIL_CLASSIC_OUTER_HEIGHT_VP = DETAIL_ACTION_HEIGHT_VP + 2 * DETAIL_CLASSIC_DOCK_PADDING_VP;
const DETAIL_CLASSIC_OUTER_RADIUS_VP = DETAIL_CLASSIC_OUTER_HEIGHT_VP / 2;
const DETAIL_SHELF_ICON_WEIGHT = 600;
const DETAIL_PRIMARY_GLASS_ICON_SIZE_VP = 18;
const DETAIL_SHELF_ICON_SIZE_VP = 18;

type DetailDockSurfaceStyle = 'glass' | 'solidFloating' | 'classic';

// The API 26 action material draws about 46vp to each side, 38vp above, and 54vp below.
const NATIVE_FLOATING_SHADOW_BLEED_X = 48;
const NATIVE_FLOATING_SHADOW_BLEED_TOP = 40;
const NATIVE_FLOATING_SHADOW_BLEED_BOTTOM = 56;

export function detailActionDockHeight(): number {
  return DETAIL_ACTION_HEIGHT_VP;
}

/** Apply the actual TabBar material inside the guard, including SDK setter failures. */
class DetailGlassPaint implements AttributeModifier<TabsAttribute> {
  private readonly surfaceWidth: number;
  private readonly surfaceHeight: number;
  private readonly scheme: string;
  private readonly onFailure: () => void;

  constructor(surfaceWidth: number, surfaceHeight: number, scheme: string, onFailure: () => void) {
    this.surfaceWidth = surfaceWidth;
    this.surfaceHeight = surfaceHeight;
    this.scheme = scheme;
    this.onFailure = onFailure;
  }

  applyNormalAttribute(instance: TabsAttribute): void {
    try {
      if (deviceInfo.apiAvailable('26.0.0')) {
        instance.barFloatingStyle({
          barWidth: { smallBarWidth: this.surfaceWidth, mediumBarWidth: this.surfaceWidth, largeBarWidth: this.surfaceWidth },
          barSideMargin: NATIVE_FLOATING_SHADOW_BLEED_X,
          barBottomMargin: NATIVE_FLOATING_SHADOW_BLEED_BOTTOM,
          maskColor: Color.Transparent,
          maskHeight: 0,
          systemMaterial: new uiMaterial.ImmersiveMaterial({
            style: uiMaterial.ImmersiveStyle.THIN,
            materialColor: Color.Transparent,
            applyShadow: true,
            interactive: true,
          }),
        });
        return;
      }
    } catch (_) { /* Fall through to the same solid backing as an unavailable SDK. */ }
    // Keep ink legible until the parent replaces both transparent buttons.
    instance.position({ x: 0, y: 0 }).width(this.surfaceWidth).height(this.surfaceHeight)
      .borderRadius(this.surfaceHeight / 2).clip(true).backgroundColor(readerAppColor('TOK_SURFACE_SOLID', this.scheme));
    this.onFailure();
  }
}

@Component
export struct DetailGlassTab {
  @Prop surfaceWidth: number = DETAIL_ACTION_HEIGHT_VP;
  @Prop surfaceHeight: number = DETAIL_ACTION_HEIGHT_VP;
  @Prop scheme: string = 'day';
  @Prop passthroughHitTest: boolean = false;
  onFailure: () => void = (): void => {};
  @BuilderParam content: () => void = this.emptyContent;

  @Builder
  private emptyContent() {}

  private resolvedHeight(): number {
    return Number.isFinite(this.surfaceHeight) && this.surfaceHeight > 0 ? this.surfaceHeight : DETAIL_ACTION_HEIGHT_VP;
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      ForEach([`${this.scheme}:${this.surfaceWidth}:${this.resolvedHeight()}`], (_glassKey: string): void => {
        Tabs({ index: 0 }) {
          TabContent() {
            Stack() {}.width(0).height(0).accessibilityLevel('no');
          }.tabBar('');
        }
        .width(this.surfaceWidth + 2 * NATIVE_FLOATING_SHADOW_BLEED_X)
        .height(this.resolvedHeight() + NATIVE_FLOATING_SHADOW_BLEED_TOP + NATIVE_FLOATING_SHADOW_BLEED_BOTTOM)
        .position({ x: -NATIVE_FLOATING_SHADOW_BLEED_X, y: -NATIVE_FLOATING_SHADOW_BLEED_TOP })
        .vertical(false).barPosition(BarPosition.End).barOverlap(true)
        .barHeight(this.resolvedHeight()).barMode(BarMode.Fixed)
        .backgroundColor(Color.Transparent).divider(undefined)
        .scrollable(false).animationDuration(0)
        .clip(false)
        .hitTestBehavior(HitTestMode.None)
        .accessibilityLevel('no-hide-descendants')
        .customProperty(READER_LAYOUT_DECORATIVE_TABS, READER_LAYOUT_DEBUG_BUILD ? true : undefined)
        .attributeModifier(new DetailGlassPaint(this.surfaceWidth, this.resolvedHeight(), this.scheme, this.onFailure))
        .responseRegion({
          x: NATIVE_FLOATING_SHADOW_BLEED_X, y: NATIVE_FLOATING_SHADOW_BLEED_TOP,
          width: this.surfaceWidth, height: this.resolvedHeight(),
        });
      }, (glassKey: string): string => glassKey);
      this.content();
    }.width(this.surfaceWidth).height(this.resolvedHeight()).clip(false)
      .hitTestBehavior(this.passthroughHitTest ? HitTestMode.None : HitTestMode.Default)
      .responseRegion(this.passthroughHitTest ? undefined : readerLayoutCarrierResponseRegion());
  }
}

@Component
struct DetailShelfButton {
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @State private pressPointer: number = -1;
  private resetPress(): void { this.pressPointer = -1; }
  aboutToDisappear(): void { this.resetPress(); }

  @Prop scheme: string = 'day';
  @Prop @Watch('resetPress') control: ReadingDetailShelfControl;
  @Prop busy: boolean = false;
  @Prop glass: boolean = false;
  @Prop solidFloating: boolean = false;
  @Prop buttonSize: number = DETAIL_ACTION_HEIGHT_VP;
  @Prop iconSize: number = DETAIL_SHELF_ICON_SIZE_VP;
  onShelfAction: () => void = (): void => {};

  private restingSurface(): ResourceColor {
    if (this.glass) return Color.Transparent;
    if (!this.solidFloating && this.control.selected) return readerAppColor('TOK_PRIMARY_SOFT', this.scheme);
    return readerAppColor('TOK_SURFACE_SOLID', this.scheme);
  }

  build() {
    Button({ type: ButtonType.Circle, stateEffect: false }) {
      if (this.control.loading) {
        LoadingProgress().width(18).height(18)
          .color(readerAppColor(this.control.selected ? 'TOK_PRIMARY_DARK' : 'TOK_INK', this.scheme))
          .accessibilityLevel('no');
      } else {
        ReaderSymbolIcon({ symbol: readerUiSymbol(this.control.symbol), iconSize: this.iconSize,
          iconColor: readerAppColor('TOK_PRIMARY_DARK', this.scheme), iconWeight: DETAIL_SHELF_ICON_WEIGHT });
      }
    }
    .scale(readerPressScale(this.pressPointer >= 0, this.reduceMotion))
    .opacity(readerPressOpacity(this.pressPointer >= 0, this.reduceMotion, this.control.enabled || this.control.loading ? 1 : 0.45))
    .animation(readerPressAnimation(this.reduceMotion))
    .id(this.control.id)
    .accessibilityText(this.control.accessibilityText)
    .accessibilityRole(AccessibilityRoleType.BUTTON)
    .width(this.buttonSize).height(this.buttonSize).padding(0)
    .allowForceDark(false)
    .enabled(this.control.enabled)
    .border({
      width: this.solidFloating ? 1 : 0,
      color: this.solidFloating ? readerAppColor('TOK_PRIMARY_BORDER', this.scheme) : Color.Transparent,
      radius: this.buttonSize / 2,
    })
    .attributeModifier(new ReaderPressFeedback(this.restingSurface(), this.scheme,
      'native', undefined, this.control.enabled, this.pressPointer >= 0, false))
    .shadow(this.solidFloating ? readerSurfaceElevation('floating', this.scheme) : undefined)
    .clip(false)
    .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, READER_LAYOUT_DEBUG_BUILD
      ? { role: 'key-control', id: 'detail-shelf', busy: this.busy, unavailable: !this.control.enabled } as LayoutInvariantTag
      : undefined)
    .onTouch((event: TouchEvent): void => {
      this.pressPointer = readerPressPointer(event, this.pressPointer, this.control.enabled);
    })
    .onClick((): void => { if (this.control.enabled) this.onShelfAction(); });
  }
}

@Component
export struct DetailActionDock {
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @State private pressPointer: number = -1;
  private resetPress(): void { this.pressPointer = -1; }
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;
  @State private glassFailed: boolean = false;
  private mounted: boolean = false;
  @Prop preferences: ReaderNavigationPreferences = defaultNavigationPreferences();
  @Prop scheme: string = 'day';
  @Prop readingLabel: string = '';
  @Prop @Watch('resetPress') readingEnabled: boolean = false;
  @Prop removing: boolean = false;
  @Prop shelfAction: ReadingDetailShelfAction;
  @Prop adding: boolean = false;
  @Prop viewportWidth: number = 0;
  onContinue: () => void = (): void => {};
  onShelfAction: () => void = (): void => {};

  private sideGutter(left: boolean): number {
    this.metricsRevision;
    const metrics = readerWindowMetrics();
    return Math.max(TOK_SCREEN_INSET, left ? readerInteractiveSafeLeft(metrics) : readerInteractiveSafeRight(metrics));
  }

  private dockWidth(): number {
    this.metricsRevision;
    const windowWidth = Number.isFinite(this.viewportWidth) && this.viewportWidth > 0
      ? this.viewportWidth
      : readerWindowMetrics().windowRect.width;
    if (!Number.isFinite(windowWidth) || windowWidth <= 0) return 328;
    const available = windowWidth - this.sideGutter(true) - this.sideGutter(false);
    return Math.max(DETAIL_ACTION_HEIGHT_VP * 2 + DETAIL_NATIVE_DOCK_GAP_VP,
      Math.min(DETAIL_DOCK_MAX_WIDTH_VP, available));
  }

  private nativePrimaryWidth(): number {
    return Math.max(DETAIL_ACTION_HEIGHT_VP, this.dockWidth() - DETAIL_NATIVE_DOCK_GAP_VP - DETAIL_ACTION_HEIGHT_VP);
  }

  aboutToAppear(): void { this.mounted = true; }
  aboutToDisappear(): void { this.mounted = false; this.resetPress(); }

  private disableGlass(): void {
    // An attribute modifier runs during build. Defer changing the parent branch.
    void Promise.resolve().then((): void => {
      if (this.mounted) this.glassFailed = true;
    });
  }

  private canUseGlass(): boolean {
    if (this.glassFailed) return false;
    const capabilities = readerHarmonyCapabilities();
    return isReaderRealtimeBlurEnabled(this.preferences) && capabilities.api26 && capabilities.immersiveSurfaceMaterial;
  }

  build() {
    Column() {
      if (isReaderNativeChromeStyle(this.preferences)) this.nativeDock();
      else this.classicDock();
    }
    .width('100%')
    .padding({ left: this.sideGutter(true), right: this.sideGutter(false) })
    .alignItems(HorizontalAlign.Center)
    .clip(false)
    .hitTestBehavior(HitTestMode.Default)
    .responseRegion(readerLayoutCarrierResponseRegion());
  }

  @Builder
  private nativeDock() {
    Row({ space: DETAIL_NATIVE_DOCK_GAP_VP }) {
      if (this.canUseGlass()) {
        DetailGlassTab({ surfaceWidth: this.nativePrimaryWidth(), scheme: this.scheme,
          onFailure: (): void => this.disableGlass(), content: (): void => this.primaryButton('glass') });
        DetailGlassTab({ surfaceWidth: DETAIL_ACTION_HEIGHT_VP, scheme: this.scheme,
          onFailure: (): void => this.disableGlass(), content: (): void => this.shelfButton('glass') });
      } else {
        this.primaryButton('solidFloating');
        this.shelfButton('solidFloating');
      }
    }
    .width(this.dockWidth())
    .height(DETAIL_ACTION_HEIGHT_VP)
    .clip(false)
    .hitTestBehavior(HitTestMode.Default)
    .responseRegion(readerLayoutCarrierResponseRegion())
    .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, READER_LAYOUT_DEBUG_BUILD
      ? { role: 'primary-dock', id: 'detail-dock' } as LayoutInvariantTag : undefined);
  }

  @Builder
  private classicDock() {
    Row({ space: DETAIL_CLASSIC_DOCK_PADDING_VP }) {
      this.primaryButton('classic');
      this.shelfButton('classic');
    }
    .width('100%').constraintSize({ maxWidth: DETAIL_DOCK_MAX_WIDTH_VP })
    .height(DETAIL_CLASSIC_OUTER_HEIGHT_VP).padding(DETAIL_CLASSIC_DOCK_PADDING_VP)
    .border({ width: 1, color: readerAppColor('TOK_LINE', this.scheme), radius: DETAIL_CLASSIC_OUTER_RADIUS_VP })
    .borderRadius(DETAIL_CLASSIC_OUTER_RADIUS_VP)
    .backgroundColor(readerAppColor('TOK_SURFACE_SOLID', this.scheme))
    .shadow(readerSurfaceElevation('floating', this.scheme))
    .clip(false)
    .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, READER_LAYOUT_DEBUG_BUILD
      ? { role: 'primary-dock', id: 'detail-dock' } as LayoutInvariantTag : undefined);
  }

  @Builder
  private primaryButton(surface: DetailDockSurfaceStyle) {
    Button({ type: ButtonType.Capsule, stateEffect: false }) {
      Row({ space: 8 }) {
        if (surface === 'glass') {
          ReaderSymbolIcon({
            symbol: readerUiSymbol('bookshelf'),
            iconSize: DETAIL_PRIMARY_GLASS_ICON_SIZE_VP,
            iconColor: readerAppColor('TOK_PRIMARY_DARK', this.scheme),
            iconWeight: DETAIL_SHELF_ICON_WEIGHT,
          });
        }
        Text(this.readingLabel)
          .fontFamily(TYPE_BOOK_DETAIL_ACTION.fontFamily)
          .fontWeight(TYPE_BOOK_DETAIL_ACTION.fontWeight)
          .fontSize(TYPE_BOOK_DETAIL_ACTION.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_BOOK_DETAIL_ACTION.lineHeightFp, TYPE_BOOK_DETAIL_ACTION.fontSizeFp))
          .fontColor(readerAppColor(surface === 'glass' ? 'TOK_PRIMARY_DARK' : 'TOK_ON_PRIMARY', this.scheme))
          .flexShrink(1)
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
      }
      .justifyContent(FlexAlign.Center)
      .alignItems(VerticalAlign.Center);
    }
    .scale(readerPressScale(this.pressPointer >= 0, this.reduceMotion))
    .opacity(readerPressOpacity(this.pressPointer >= 0, this.reduceMotion, this.readingEnabled ? 1 : 0.48))
    .animation(readerPressAnimation(this.reduceMotion))
    .id('reader-detail-primary-action')
    .width(surface !== 'classic' ? this.nativePrimaryWidth() : '100%')
    .layoutWeight(surface !== 'classic' ? 0 : 1)
    .height(DETAIL_ACTION_HEIGHT_VP)
    .padding({ left: 16, right: 16 })
    .allowForceDark(false)
    .enabled(this.readingEnabled)
    .border({
      width: surface === 'solidFloating' ? 1 : 0,
      color: surface === 'solidFloating' ? readerAppColor('TOK_PRIMARY_BORDER', this.scheme) : Color.Transparent,
      radius: DETAIL_ACTION_RADIUS_VP,
    })
    .attributeModifier(new ReaderPressFeedback(surface === 'glass' ? Color.Transparent : readerAppColor('TOK_PRIMARY_DARK', this.scheme),
      this.scheme, 'native', undefined, this.readingEnabled, this.pressPointer >= 0, false))
    .shadow(surface === 'solidFloating' ? readerSurfaceElevation('floating', this.scheme) : undefined)
    .clip(false)
    .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, READER_LAYOUT_DEBUG_BUILD
      ? { role: 'key-control', id: 'detail-read', busy: this.removing, unavailable: !this.readingEnabled } as LayoutInvariantTag
      : undefined)
    .onTouch((event: TouchEvent): void => {
      this.pressPointer = readerPressPointer(event, this.pressPointer, this.mounted && this.readingEnabled);
    })
    .onClick((): void => { if (this.readingEnabled) this.onContinue(); });
  }

  @Builder
  private shelfButton(surface: DetailDockSurfaceStyle) {
    DetailShelfButton({ scheme: this.scheme, control: readingDetailShelfControl(this.shelfAction, this.adding),
      busy: this.shelfAction.busy, glass: surface === 'glass', solidFloating: surface === 'solidFloating',
      buttonSize: DETAIL_ACTION_HEIGHT_VP,
      iconSize: DETAIL_SHELF_ICON_SIZE_VP,
      onShelfAction: (): void => this.onShelfAction() });
  }
}
