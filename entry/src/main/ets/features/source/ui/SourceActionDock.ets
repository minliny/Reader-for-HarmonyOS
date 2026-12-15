import lazy { uiMaterial } from '@kit.ArkUI';
import deviceInfo from '@ohos.deviceInfo';
import { readerHarmonyCapabilities } from '../../../common/HarmonyCapabilityProbe';
import { isReaderNativeChromeStyle, isReaderRealtimeBlurEnabled,
  type ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { readerAppColor, type ReaderAppColorRole } from '../../../ui/foundation/ReaderAppColors';
import { READER_LAYOUT_DEBUG_BUILD, READER_LAYOUT_DECORATIVE_TABS, READER_LAYOUT_INVARIANT_PROPERTY }
  from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import { TOK_SCREEN_INSET } from '../../../ui/foundation/ReaderLayoutTokens';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerPressAnimation, readerPressOpacity, readerPressPointer, readerPressScale }
  from '../../../ui/foundation/ReaderPressMotion';
import { readerScaledControlHeight } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { TYPE_BOOK_DETAIL_ACTION, readerLineHeightFp } from '../../../ui/foundation/ReaderTypography';
import type { ReaderUiSymbolKind } from '../../../ui/foundation/ReaderUiSymbolCatalog';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { readerInteractiveSafeLeft, readerInteractiveSafeRight } from '../../../ui/foundation/ReaderWindowMetrics';
import type { LayoutInvariantTag } from '../../../ui/layout/LayoutInvariantEvaluator';
import { readerLayoutCarrierResponseRegion } from '../../../ui/layout/ReaderPageNativeAttributes';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { readerSurfaceElevation } from '../../../ui/surfaces/ReaderSurfaceSpecs';

const SOURCE_DOCK_ACTION_HEIGHT_VP = 44;
const SOURCE_DOCK_ACTION_RADIUS_VP = SOURCE_DOCK_ACTION_HEIGHT_VP / 2;
const SOURCE_DOCK_MAX_WIDTH_VP = 440;
const SOURCE_DOCK_NATIVE_GAP_VP = 12;
const SOURCE_DOCK_CLASSIC_PADDING_VP = 4;
const SOURCE_DOCK_CLASSIC_OUTER_HEIGHT_VP = SOURCE_DOCK_ACTION_HEIGHT_VP + 2 * SOURCE_DOCK_CLASSIC_PADDING_VP;
const SOURCE_DOCK_CLASSIC_OUTER_RADIUS_VP = SOURCE_DOCK_CLASSIC_OUTER_HEIGHT_VP / 2;
const SOURCE_DOCK_ICON_SIZE_VP = 18;
const SOURCE_DOCK_ICON_WEIGHT = 600;
const SOURCE_BATCH_ICON_SIZE_VP = 17;

// The API 26 action material draws about 46vp to each side, 38vp above, and 54vp below.
const NATIVE_FLOATING_SHADOW_BLEED_X = 48;
const NATIVE_FLOATING_SHADOW_BLEED_TOP = 40;
const NATIVE_FLOATING_SHADOW_BLEED_BOTTOM = 56;

type SourceDockSurfaceStyle = 'glass' | 'solidFloating' | 'classic';

export function sourceActionDockHeight(): number {
  return SOURCE_DOCK_ACTION_HEIGHT_VP;
}

export class SourceBatchDockAction {
  readonly focusId: string;
  readonly label: string;
  readonly symbolKind: ReaderUiSymbolKind;
  readonly colorRole: ReaderAppColorRole;
  readonly enabled: boolean;
  readonly onAction: () => void;

  constructor(
    focusId: string,
    label: string,
    symbolKind: ReaderUiSymbolKind,
    colorRole: ReaderAppColorRole,
    enabled: boolean,
    onAction: () => void,
  ) {
    this.focusId = focusId;
    this.label = label;
    this.symbolKind = symbolKind;
    this.colorRole = colorRole;
    this.enabled = enabled;
    this.onAction = onAction;
  }
}

class SourceGlassPaint implements AttributeModifier<TabsAttribute> {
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
          barWidth: {
            smallBarWidth: this.surfaceWidth,
            mediumBarWidth: this.surfaceWidth,
            largeBarWidth: this.surfaceWidth,
          },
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
    } catch (_) { /* Fall back to the solid backing surface when SDK material is unavailable. */ }
    instance.position({ x: 0, y: 0 }).width(this.surfaceWidth).height(this.surfaceHeight)
      .borderRadius(this.surfaceHeight / 2).clip(true).backgroundColor(readerAppColor('TOK_SURFACE_SOLID', this.scheme));
    this.onFailure();
  }
}

@Component
struct SourceGlassTab {
  @Prop surfaceWidth: number = SOURCE_DOCK_ACTION_HEIGHT_VP;
  @Prop surfaceHeight: number = SOURCE_DOCK_ACTION_HEIGHT_VP;
  @Prop scheme: string = 'day';
  onFailure: () => void = (): void => {};
  @BuilderParam content: () => void = this.emptyContent;

  @Builder
  private emptyContent() {}

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      ForEach([`${this.scheme}:${this.surfaceWidth}:${this.surfaceHeight}`], (_glassKey: string): void => {
        Tabs({ index: 0 }) {
          TabContent() {
            Stack() {}.width(0).height(0).accessibilityLevel('no');
          }.tabBar('');
        }
        .width(this.surfaceWidth + 2 * NATIVE_FLOATING_SHADOW_BLEED_X)
        .height(this.surfaceHeight + NATIVE_FLOATING_SHADOW_BLEED_TOP + NATIVE_FLOATING_SHADOW_BLEED_BOTTOM)
        .position({ x: -NATIVE_FLOATING_SHADOW_BLEED_X, y: -NATIVE_FLOATING_SHADOW_BLEED_TOP })
        .vertical(false).barPosition(BarPosition.End).barOverlap(true)
        .barHeight(this.surfaceHeight).barMode(BarMode.Fixed)
        .backgroundColor(Color.Transparent).divider(undefined)
        .scrollable(false).animationDuration(0)
        .clip(false)
        .hitTestBehavior(HitTestMode.None)
        .accessibilityLevel('no-hide-descendants')
        .customProperty(READER_LAYOUT_DECORATIVE_TABS, READER_LAYOUT_DEBUG_BUILD ? true : undefined)
        .attributeModifier(new SourceGlassPaint(this.surfaceWidth, this.surfaceHeight, this.scheme, this.onFailure))
        .responseRegion({
          x: NATIVE_FLOATING_SHADOW_BLEED_X,
          y: NATIVE_FLOATING_SHADOW_BLEED_TOP,
          width: this.surfaceWidth,
          height: this.surfaceHeight,
        });
      }, (glassKey: string): string => glassKey);
      this.content();
    }.width(this.surfaceWidth).height(this.surfaceHeight).clip(false)
      .hitTestBehavior(HitTestMode.Default)
      .responseRegion(readerLayoutCarrierResponseRegion());
  }
}

@Component
struct SourceDockCircleButton {
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @State private pressPointer: number = -1;
  private resetPress(): void { this.pressPointer = -1; }
  aboutToDisappear(): void { this.resetPress(); }

  @Prop scheme: string = 'day';
  @Prop focusId: string = '';
  @Prop label: string = '';
  @Prop symbolKind: ReaderUiSymbolKind = 'list';
  @Prop @Watch('resetPress') actionEnabled: boolean = true;
  @Prop selected: boolean = false;
  @Prop glass: boolean = false;
  @Prop solidFloating: boolean = false;
  onCircleAction: () => void = (): void => {};

  private restingSurface(): ResourceColor {
    if (this.glass) return Color.Transparent;
    if (!this.solidFloating && this.selected) return readerAppColor('TOK_PRIMARY_SOFT', this.scheme);
    return readerAppColor('TOK_SURFACE_SOLID', this.scheme);
  }

  build() {
    Button({ type: ButtonType.Circle, stateEffect: false }) {
      ReaderSymbolIcon({
        symbol: readerUiSymbol(this.symbolKind),
        iconSize: SOURCE_DOCK_ICON_SIZE_VP,
        iconColor: readerAppColor('TOK_PRIMARY_DARK', this.scheme),
        iconWeight: SOURCE_DOCK_ICON_WEIGHT,
      });
    }
    .scale(readerPressScale(this.pressPointer >= 0, this.reduceMotion))
    .opacity(readerPressOpacity(this.pressPointer >= 0, this.reduceMotion, this.actionEnabled ? 1 : 0.45))
    .animation(readerPressAnimation(this.reduceMotion))
    .id(this.focusId)
    .accessibilityText(this.label)
    .accessibilityRole(AccessibilityRoleType.BUTTON)
    .width(SOURCE_DOCK_ACTION_HEIGHT_VP).height(SOURCE_DOCK_ACTION_HEIGHT_VP).padding(0)
    .allowForceDark(false)
    .enabled(this.actionEnabled)
    .border({
      width: this.solidFloating ? 1 : 0,
      color: this.solidFloating ? readerAppColor('TOK_PRIMARY_BORDER', this.scheme) : Color.Transparent,
      radius: SOURCE_DOCK_ACTION_RADIUS_VP,
    })
    .attributeModifier(new ReaderPressFeedback(this.restingSurface(), this.scheme,
      'native', undefined, this.actionEnabled, this.pressPointer >= 0, false))
    .shadow(this.solidFloating ? readerSurfaceElevation('floating', this.scheme) : undefined)
    .clip(false)
    .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, READER_LAYOUT_DEBUG_BUILD
      ? { role: 'key-control', id: 'source-dock-circle', unavailable: !this.actionEnabled } as LayoutInvariantTag
      : undefined)
    .onTouch((event: TouchEvent): void => {
      this.pressPointer = readerPressPointer(event, this.pressPointer, this.actionEnabled);
    })
    .onClick((): void => { if (this.actionEnabled) this.onCircleAction(); });
  }
}

function resolveSourceSideGutter(left: boolean): number {
  const metrics = readerWindowMetrics();
  return Math.max(TOK_SCREEN_INSET, left ? readerInteractiveSafeLeft(metrics) : readerInteractiveSafeRight(metrics));
}

function resolveSourceDockWidth(viewportWidth: number, minWidth: number): number {
  const hasViewport = Number.isFinite(viewportWidth) && viewportWidth > 0;
  const available = hasViewport
    ? viewportWidth
    : readerWindowMetrics().windowRect.width - resolveSourceSideGutter(true) - resolveSourceSideGutter(false);
  if (!Number.isFinite(available) || available <= 0) return Math.max(minWidth, 328);
  return Math.max(minWidth, Math.min(SOURCE_DOCK_MAX_WIDTH_VP, available));
}

@Component
export struct SourceActionDock {
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;
  @State private pressPointer: number = -1;
  @State private secondaryPressPointer: number = -1;
  @State private glassFailed: boolean = false;
  private mounted: boolean = false;

  @Prop preferences: ReaderNavigationPreferences = defaultNavigationPreferences();
  @Prop scheme: string = 'day';
  @Prop primaryLabel: string = '';
  @Prop primaryFocusId: string = '';
  @Prop primaryIcon: ReaderUiSymbolKind = 'plus';
  @Prop primaryIconAfter: boolean = false;
  @Prop primaryTone: 'primary' | 'danger' = 'primary';
  @Prop @Watch('resetPress') primaryEnabled: boolean = true;
  @Prop secondaryLabel: string = '';
  @Prop secondaryFocusId: string = '';
  @Prop @Watch('resetPress') secondaryEnabled: boolean = true;
  @Prop showCircle: boolean = true;
  @Prop circleFocusId: string = '';
  @Prop circleLabel: string = '';
  @Prop circleIcon: ReaderUiSymbolKind = 'list';
  @Prop @Watch('resetPress') circleEnabled: boolean = true;
  @Prop circleSelected: boolean = false;
  @Prop circleOnLeft: boolean = false;
  @Prop viewportWidth: number = 0;
  @Prop horizontalGutter: boolean = true;
  onPrimary: () => void = (): void => {};
  onSecondary: () => void = (): void => {};
  onCircle: () => void = (): void => {};

  private resetPress(): void {
    this.pressPointer = -1;
    this.secondaryPressPointer = -1;
  }

  aboutToAppear(): void { this.mounted = true; }
  aboutToDisappear(): void { this.mounted = false; this.resetPress(); }

  private sideGutter(left: boolean): number {
    this.metricsRevision;
    return resolveSourceSideGutter(left);
  }

  private dockWidth(): number {
    this.metricsRevision;
    return resolveSourceDockWidth(this.viewportWidth, SOURCE_DOCK_ACTION_HEIGHT_VP * 2 + SOURCE_DOCK_NATIVE_GAP_VP);
  }

  private hasSecondaryPill(): boolean {
    return this.secondaryLabel.length > 0 && !this.showCircle;
  }

  private nativeSecondaryWidth(): number {
    return Math.max(SOURCE_DOCK_ACTION_HEIGHT_VP,
      (this.dockWidth() - SOURCE_DOCK_NATIVE_GAP_VP) / 2);
  }

  private nativePrimaryWidth(): number {
    if (this.hasSecondaryPill()) {
      return Math.max(SOURCE_DOCK_ACTION_HEIGHT_VP,
        this.dockWidth() - SOURCE_DOCK_NATIVE_GAP_VP - this.nativeSecondaryWidth());
    }
    if (!this.showCircle) return this.dockWidth();
    return Math.max(SOURCE_DOCK_ACTION_HEIGHT_VP,
      this.dockWidth() - SOURCE_DOCK_NATIVE_GAP_VP - SOURCE_DOCK_ACTION_HEIGHT_VP);
  }

  private disableGlass(): void {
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
    .padding({
      left: this.horizontalGutter ? this.sideGutter(true) : 0,
      right: this.horizontalGutter ? this.sideGutter(false) : 0,
    })
    .alignItems(HorizontalAlign.Center)
    .clip(false)
    .hitTestBehavior(HitTestMode.Default)
    .responseRegion(readerLayoutCarrierResponseRegion());
  }

  @Builder
  private nativeDock() {
    Row({ space: SOURCE_DOCK_NATIVE_GAP_VP }) {
      if (this.canUseGlass()) {
        if (this.hasSecondaryPill()) {
          SourceGlassTab({
            surfaceWidth: this.nativeSecondaryWidth(),
            surfaceHeight: SOURCE_DOCK_ACTION_HEIGHT_VP,
            scheme: this.scheme,
            onFailure: (): void => this.disableGlass(),
            content: (): void => { this.secondaryButton('glass'); },
          });
        } else if (this.showCircle && this.circleOnLeft) {
          SourceGlassTab({
            surfaceWidth: SOURCE_DOCK_ACTION_HEIGHT_VP,
            surfaceHeight: SOURCE_DOCK_ACTION_HEIGHT_VP,
            scheme: this.scheme,
            onFailure: (): void => this.disableGlass(),
            content: (): void => { this.circleButton('glass'); },
          });
        }
        SourceGlassTab({
          surfaceWidth: this.nativePrimaryWidth(),
          surfaceHeight: SOURCE_DOCK_ACTION_HEIGHT_VP,
          scheme: this.scheme,
          onFailure: (): void => this.disableGlass(),
          content: (): void => { this.primaryButton('glass'); },
        });
        if (!this.hasSecondaryPill() && this.showCircle && !this.circleOnLeft) {
          SourceGlassTab({
            surfaceWidth: SOURCE_DOCK_ACTION_HEIGHT_VP,
            surfaceHeight: SOURCE_DOCK_ACTION_HEIGHT_VP,
            scheme: this.scheme,
            onFailure: (): void => this.disableGlass(),
            content: (): void => { this.circleButton('glass'); },
          });
        }
      } else {
        if (this.hasSecondaryPill()) {
          this.secondaryButton('solidFloating');
        } else if (this.showCircle && this.circleOnLeft) {
          this.circleButton('solidFloating');
        }
        this.primaryButton('solidFloating');
        if (!this.hasSecondaryPill() && this.showCircle && !this.circleOnLeft) {
          this.circleButton('solidFloating');
        }
      }
    }
    .width(this.dockWidth())
    .height(SOURCE_DOCK_ACTION_HEIGHT_VP)
    .clip(false)
    .hitTestBehavior(HitTestMode.Default)
    .responseRegion(readerLayoutCarrierResponseRegion())
    .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, READER_LAYOUT_DEBUG_BUILD
      ? { role: 'primary-dock', id: 'source-dock' } as LayoutInvariantTag : undefined);
  }

  @Builder
  private classicDock() {
    Row({ space: SOURCE_DOCK_CLASSIC_PADDING_VP }) {
      if (this.hasSecondaryPill()) {
        this.secondaryButton('classic');
      } else if (this.showCircle && this.circleOnLeft) {
        this.circleButton('classic');
      }
      this.primaryButton('classic');
      if (!this.hasSecondaryPill() && this.showCircle && !this.circleOnLeft) {
        this.circleButton('classic');
      }
    }
    .width('100%').constraintSize({ maxWidth: SOURCE_DOCK_MAX_WIDTH_VP })
    .height(SOURCE_DOCK_CLASSIC_OUTER_HEIGHT_VP).padding(SOURCE_DOCK_CLASSIC_PADDING_VP)
    .border({ width: 1, color: readerAppColor('TOK_LINE', this.scheme), radius: SOURCE_DOCK_CLASSIC_OUTER_RADIUS_VP })
    .borderRadius(SOURCE_DOCK_CLASSIC_OUTER_RADIUS_VP)
    .backgroundColor(readerAppColor('TOK_SURFACE_SOLID', this.scheme))
    .shadow(readerSurfaceElevation('floating', this.scheme))
    .clip(false)
    .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, READER_LAYOUT_DEBUG_BUILD
      ? { role: 'primary-dock', id: 'source-dock' } as LayoutInvariantTag : undefined);
  }

  private primaryGlassAccentRole(): ReaderAppColorRole {
    return this.primaryTone === 'danger' ? 'app.action.destructive' : 'TOK_PRIMARY_DARK';
  }

  private primarySolidSurfaceRole(): ReaderAppColorRole {
    return this.primaryTone === 'danger' ? 'app.action.destructive' : 'TOK_PRIMARY_DARK';
  }

  private primarySolidInkRole(): ReaderAppColorRole {
    return this.primaryTone === 'danger' ? 'app.action.onDanger' : 'TOK_ON_PRIMARY';
  }

  private primarySolidBorderRole(): ReaderAppColorRole {
    return this.primaryTone === 'danger' ? 'app.action.destructive' : 'TOK_PRIMARY_BORDER';
  }

  @Builder
  private primaryButton(surface: SourceDockSurfaceStyle) {
    Button({ type: ButtonType.Capsule, stateEffect: false }) {
      Row({ space: 8 }) {
        if (surface === 'glass' && !this.primaryIconAfter) {
          ReaderSymbolIcon({
            symbol: readerUiSymbol(this.primaryIcon),
            iconSize: SOURCE_DOCK_ICON_SIZE_VP,
            iconColor: readerAppColor(this.primaryGlassAccentRole(), this.scheme),
            iconWeight: SOURCE_DOCK_ICON_WEIGHT,
          });
        }
        Text(this.primaryLabel)
          .fontFamily(TYPE_BOOK_DETAIL_ACTION.fontFamily)
          .fontWeight(TYPE_BOOK_DETAIL_ACTION.fontWeight)
          .fontSize(15)
          .lineHeight(readerLineHeightFp(20, 15))
          .fontColor(readerAppColor(surface === 'glass' ? this.primaryGlassAccentRole() : this.primarySolidInkRole(), this.scheme))
          .flexShrink(1)
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
        if (surface === 'glass' && this.primaryIconAfter) {
          ReaderSymbolIcon({
            symbol: readerUiSymbol(this.primaryIcon),
            iconSize: SOURCE_DOCK_ICON_SIZE_VP,
            iconColor: readerAppColor(this.primaryGlassAccentRole(), this.scheme),
            iconWeight: SOURCE_DOCK_ICON_WEIGHT,
          });
        }
      }
      .justifyContent(FlexAlign.Center)
      .alignItems(VerticalAlign.Center);
    }
    .scale(readerPressScale(this.pressPointer >= 0, this.reduceMotion))
    .opacity(readerPressOpacity(this.pressPointer >= 0, this.reduceMotion, this.primaryEnabled ? 1 : 0.48))
    .animation(readerPressAnimation(this.reduceMotion))
    .id(this.primaryFocusId)
    .width(surface !== 'classic' ? this.nativePrimaryWidth() : '100%')
    .layoutWeight(surface !== 'classic' ? 0 : 1)
    .height(SOURCE_DOCK_ACTION_HEIGHT_VP)
    .padding({ left: 16, right: 16 })
    .allowForceDark(false)
    .enabled(this.primaryEnabled)
    .border({
      width: surface === 'solidFloating' ? 1 : 0,
      color: surface === 'solidFloating' ? readerAppColor(this.primarySolidBorderRole(), this.scheme) : Color.Transparent,
      radius: SOURCE_DOCK_ACTION_RADIUS_VP,
    })
    .attributeModifier(new ReaderPressFeedback(
      surface === 'glass' ? Color.Transparent : readerAppColor(this.primarySolidSurfaceRole(), this.scheme),
      this.scheme, 'native', undefined,
      this.primaryEnabled, this.pressPointer >= 0, false))
    .shadow(surface === 'solidFloating' ? readerSurfaceElevation('floating', this.scheme) : undefined)
    .clip(false)
    .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, READER_LAYOUT_DEBUG_BUILD
      ? { role: 'key-control', id: 'source-dock-primary', unavailable: !this.primaryEnabled } as LayoutInvariantTag
      : undefined)
    .onTouch((event: TouchEvent): void => {
      this.pressPointer = readerPressPointer(event, this.pressPointer, this.mounted && this.primaryEnabled);
    })
    .onClick((): void => { if (this.primaryEnabled) this.onPrimary(); });
  }

  @Builder
  private secondaryButton(surface: SourceDockSurfaceStyle) {
    Button({ type: ButtonType.Capsule, stateEffect: false }) {
      Text(this.secondaryLabel)
        .fontFamily(TYPE_BOOK_DETAIL_ACTION.fontFamily)
        .fontWeight(TYPE_BOOK_DETAIL_ACTION.fontWeight)
        .fontSize(15)
        .lineHeight(readerLineHeightFp(20, 15))
        .fontColor(readerAppColor('TOK_INK', this.scheme))
        .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
    }
    .scale(readerPressScale(this.secondaryPressPointer >= 0, this.reduceMotion))
    .opacity(readerPressOpacity(this.secondaryPressPointer >= 0, this.reduceMotion, this.secondaryEnabled ? 1 : 0.48))
    .animation(readerPressAnimation(this.reduceMotion))
    .id(this.secondaryFocusId)
    .width(surface !== 'classic' ? this.nativeSecondaryWidth() : '100%')
    .layoutWeight(surface !== 'classic' ? 0 : 1)
    .height(SOURCE_DOCK_ACTION_HEIGHT_VP)
    .padding({ left: 16, right: 16 })
    .allowForceDark(false)
    .enabled(this.secondaryEnabled)
    .border({
      width: surface === 'solidFloating' ? 1 : 0,
      color: surface === 'solidFloating' ? readerAppColor('TOK_LINE', this.scheme) : Color.Transparent,
      radius: SOURCE_DOCK_ACTION_RADIUS_VP,
    })
    .attributeModifier(new ReaderPressFeedback(
      surface === 'glass' ? Color.Transparent : readerAppColor(surface === 'classic' ? 'TOK_SURFACE_FIELD' : 'TOK_SURFACE_SOLID', this.scheme),
      this.scheme, 'native', undefined,
      this.secondaryEnabled, this.secondaryPressPointer >= 0, false))
    .shadow(surface === 'solidFloating' ? readerSurfaceElevation('floating', this.scheme) : undefined)
    .clip(false)
    .onTouch((event: TouchEvent): void => {
      this.secondaryPressPointer = readerPressPointer(event, this.secondaryPressPointer, this.mounted && this.secondaryEnabled);
    })
    .onClick((): void => { if (this.secondaryEnabled) this.onSecondary(); });
  }

  @Builder
  private circleButton(surface: SourceDockSurfaceStyle) {
    SourceDockCircleButton({
      scheme: this.scheme,
      focusId: this.circleFocusId,
      label: this.circleLabel,
      symbolKind: this.circleIcon,
      actionEnabled: this.circleEnabled,
      selected: this.circleSelected,
      glass: surface === 'glass',
      solidFloating: surface === 'solidFloating',
      onCircleAction: (): void => this.onCircle(),
    });
  }
}

@Component
struct SourceBatchFloatingItem {
  @Prop scheme: string = 'day';
  @Prop reduceMotion: boolean = false;
  @Prop dockHeight: number = SOURCE_DOCK_CLASSIC_OUTER_HEIGHT_VP;
  @Prop @Watch('resetPress') item: SourceBatchDockAction = new SourceBatchDockAction('', '', 'check', 'TOK_INK', false, () => {});
  @State private pressPointer: number = -1;
  private resetPress(): void { this.pressPointer = -1; }
  aboutToDisappear(): void { this.resetPress(); }

  build() {
    Button({ type: ButtonType.Capsule, stateEffect: false }) {
      Column({ space: 2 }) {
        ReaderSymbolIcon({
          symbol: readerUiSymbol(this.item.symbolKind),
          iconSize: SOURCE_BATCH_ICON_SIZE_VP,
          iconColor: readerAppColor(this.item.colorRole, this.scheme),
        });
        Text(this.item.label)
          .fontSize(11)
          .lineHeight('14fp')
          .fontWeight(FontWeight.Medium)
          .minFontScale(1)
          .maxFontScale(1.4)
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor(readerAppColor(this.item.colorRole, this.scheme));
      }
      .width('100%')
      .height('100%')
      .justifyContent(FlexAlign.Center)
      .alignItems(HorizontalAlign.Center);
    }
    .id(this.item.focusId)
    .width('100%')
    .height(this.dockHeight)
    .padding({ left: 2, right: 2 })
    .enabled(this.item.enabled)
    .accessibilityText(this.item.label)
    .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.scheme, 'native', undefined,
      this.item.enabled, this.pressPointer >= 0, false))
    .scale(readerPressScale(this.pressPointer >= 0, this.reduceMotion))
    .opacity(readerPressOpacity(this.pressPointer >= 0, this.reduceMotion, this.item.enabled ? 1 : 0.45))
    .animation(readerPressAnimation(this.reduceMotion))
    .onTouch((event: TouchEvent): void => {
      this.pressPointer = readerPressPointer(event, this.pressPointer, this.item.enabled);
    })
    .onClick((): void => {
      if (this.item.enabled) this.item.onAction();
    });
  }
}

@Component
export struct SourceBatchFloatingDock {
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;
  @State private glassFailed: boolean = false;
  private mounted: boolean = false;

  @Prop preferences: ReaderNavigationPreferences = defaultNavigationPreferences();
  @Prop scheme: string = 'day';
  @Prop reduceMotion: boolean = false;
  @Prop fontScale: number = 1;
  @Prop actions: SourceBatchDockAction[] = [];
  @Prop viewportWidth: number = 0;
  @Prop horizontalGutter: boolean = true;

  aboutToAppear(): void { this.mounted = true; }
  aboutToDisappear(): void { this.mounted = false; }

  private sideGutter(left: boolean): number {
    this.metricsRevision;
    return resolveSourceSideGutter(left);
  }

  private dockWidth(): number {
    this.metricsRevision;
    return resolveSourceDockWidth(this.viewportWidth, 220);
  }

  private dockHeight(): number {
    return readerScaledControlHeight(SOURCE_DOCK_CLASSIC_OUTER_HEIGHT_VP, 12, Math.min(1.4, this.fontScale));
  }

  private disableGlass(): void {
    void Promise.resolve().then((): void => {
      if (this.mounted) this.glassFailed = true;
    });
  }

  private canUseGlass(): boolean {
    if (this.glassFailed) return false;
    const capabilities = readerHarmonyCapabilities();
    return isReaderRealtimeBlurEnabled(this.preferences) && capabilities.api26 && capabilities.immersiveSurfaceMaterial;
  }

  @Builder
  private slotRow(glass: boolean) {
    Row() {
      ForEach(this.actions, (item: SourceBatchDockAction): void => {
        Row() {
          SourceBatchFloatingItem({
            scheme: this.scheme,
            reduceMotion: this.reduceMotion,
            dockHeight: this.dockHeight(),
            item,
          });
        }.layoutWeight(1);
      }, (item: SourceBatchDockAction): string =>
        `${item.focusId}:${item.enabled ? 1 : 0}:${item.label}:${item.symbolKind}:${item.colorRole}:${this.scheme}:${this.reduceMotion ? 1 : 0}:${Math.round(this.dockHeight() * 10)}`);
    }
    .width(glass ? this.dockWidth() : '100%')
    .constraintSize(glass ? undefined : { maxWidth: SOURCE_DOCK_MAX_WIDTH_VP })
    .height(this.dockHeight())
    .padding({ left: 6, right: 6 })
    .border({
      width: glass ? 0 : 1,
      color: glass ? Color.Transparent : readerAppColor('TOK_LINE', this.scheme),
      radius: this.dockHeight() / 2,
    })
    .borderRadius(this.dockHeight() / 2)
    .backgroundColor(glass ? Color.Transparent : readerAppColor('TOK_SURFACE_SOLID', this.scheme))
    .shadow(glass ? undefined : readerSurfaceElevation('floating', this.scheme))
    .alignItems(VerticalAlign.Center);
  }

  build() {
    Column() {
      if (isReaderNativeChromeStyle(this.preferences) && this.canUseGlass()) {
        SourceGlassTab({
          surfaceWidth: this.dockWidth(),
          surfaceHeight: this.dockHeight(),
          scheme: this.scheme,
          onFailure: (): void => this.disableGlass(),
          content: (): void => { this.slotRow(true); },
        });
      } else {
        this.slotRow(false);
      }
    }
    .width('100%')
    .padding({
      left: this.horizontalGutter ? this.sideGutter(true) : 0,
      right: this.horizontalGutter ? this.sideGutter(false) : 0,
    })
    .alignItems(HorizontalAlign.Center)
    .clip(false)
    .hitTestBehavior(HitTestMode.Default)
    .responseRegion(readerLayoutCarrierResponseRegion());
  }
}
