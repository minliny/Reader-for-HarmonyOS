import type { ReaderNavigationPreferences, ReaderSurfaceMaterialDecision } from '../../common/HarmonyCapabilityPolicy';
import { readerAppColor } from '../foundation/ReaderAppColors';
import { READER_LAYOUT_DEBUG_BUILD, READER_LAYOUT_INVARIANT_PROPERTY } from '../foundation/ReaderLayoutInvariantSignals';
import { readerPressPointer } from '../foundation/ReaderPressMotion';
import { ReaderSymbolIcon } from '../foundation/ReaderSymbolIcon';
import type { ReaderSymbolPresentation } from '../foundation/ReaderUiSymbolCatalog';
import type { LayoutInvariantTag } from '../layout/LayoutInvariantEvaluator';
import { READER_FLOATING_ACTION_DISC_MARGIN_VP } from '../layout/ReaderScrollLayout';
import { defaultNavigationPreferences, ReaderImmersiveMaterialModifier, readerCustomSurfacePaint,
  readerNativeHostMaterial } from '../surfaces/ReaderSurfaceMaterial';
import { READER_EFFECT_SYS_OPTIONS, readerClassicFloatingSurface, readerFrostedFloatingButtonBorder,
  readerFrostedFloatingButtonMaterial, readerFrostedFloatingButtonShadow, readerSurfaceElevation } from '../surfaces/ReaderSurfaceSpecs';

const GLASS_BUTTON_TARGET_VP = 44;
const GLASS_BUTTON_DISC_VP = 36;
const GLASS_BUTTON_RADIUS_VP = GLASS_BUTTON_DISC_VP / 2;

class ReaderFloatingGlassPaint implements AttributeModifier<CommonAttribute> {
  private readonly material: ReaderSurfaceMaterialDecision | undefined;
  private readonly frosted: boolean;
  private readonly scheme: string;
  private readonly pressed: boolean;
  constructor(material: ReaderSurfaceMaterialDecision | undefined, frosted: boolean, scheme: string, pressed: boolean) {
    this.material = material;
    this.frosted = frosted;
    this.scheme = scheme;
    this.pressed = pressed;
  }

  applyNormalAttribute(instance: CommonAttribute): void {
    instance.opacity(this.pressed ? 0.86 : 1);
    if (this.material?.native === true) {
      const interactiveMaterial: ReaderSurfaceMaterialDecision = {
        role: this.material.role, native: this.material.native, frosted: this.material.frosted,
        style: this.material.style, interactive: true, performanceMode: this.material.performanceMode,
      };
      instance.backgroundColor(Color.Transparent)
        .backgroundEffect(undefined)
        .border({ width: 0, color: Color.Transparent })
        .borderRadius(GLASS_BUTTON_RADIUS_VP)
        .shadow(undefined)
        .outline(undefined);
      if (new ReaderImmersiveMaterialModifier(interactiveMaterial).applyMaterial(instance)) return;
      this.applyFallback(instance, true);
      return;
    }
    new ReaderImmersiveMaterialModifier(undefined).applyMaterial(instance);
    this.applyFallback(instance, this.frosted);
  }

  private applyFallback(instance: CommonAttribute, frosted: boolean): void {
    if (frosted) {
      instance.backgroundColor(Color.Transparent);
      instance.backgroundEffect(readerFrostedFloatingButtonMaterial(this.scheme), READER_EFFECT_SYS_OPTIONS)
        .border({ width: 0.75, color: readerFrostedFloatingButtonBorder(this.scheme) })
        .borderRadius(GLASS_BUTTON_RADIUS_VP)
        .shadow(readerFrostedFloatingButtonShadow(this.scheme));
    } else {
      instance.backgroundColor(readerClassicFloatingSurface(this.scheme))
        .backgroundEffect(undefined)
        .backdropBlur(0)
        .border({ width: 0.75, color: readerAppColor('app.navigation.floatingBorder', this.scheme) })
        .borderRadius(GLASS_BUTTON_RADIUS_VP)
        .shadow(readerSurfaceElevation('raised', this.scheme));
    }
  }
}

/** Independent chrome action whose label and hit target belong to the native Button. */
@Component
export struct ReaderFloatingGlassButton {
  @Prop symbol: Resource;
  @Prop presentation: ReaderSymbolPresentation = 'system';
  @Prop identity: string = '';
  @Prop label: string = '';
  @Prop @Watch('clearPress') actionEnabled: boolean = true;
  @State private pressPointer: number = -1;
  @Prop scheme: string = 'day';
  @Prop systemScheme: string = 'day';
  @Prop inNativeTitleBar: boolean = false;
  @Prop navigationPreferences: ReaderNavigationPreferences = defaultNavigationPreferences();
  onAction: () => void = (): void => {};

  private clearPress(): void { this.pressPointer = -1; }

  private paint(): ReaderFloatingGlassPaint {
    const material = this.inNativeTitleBar
      ? readerNativeHostMaterial('navigationBar', this.navigationPreferences, this.scheme, this.systemScheme) : undefined;
    const fallback = readerCustomSurfacePaint('navigationBar', this.navigationPreferences);
    return new ReaderFloatingGlassPaint(material, fallback.frosted, this.scheme, this.pressPointer >= 0);
  }

  build() {
    Button({ type: ButtonType.Circle, stateEffect: false }) {
      ReaderSymbolIcon({
        symbol: this.symbol,
        iconSize: 18,
        iconColor: readerAppColor('TOK_INK', this.scheme),
        iconOpacity: this.actionEnabled ? 1 : 0.45,
        presentation: this.presentation,
      });
    }
    .allowForceDark(false)
    .width(GLASS_BUTTON_DISC_VP).height(GLASS_BUTTON_DISC_VP)
    .margin(READER_FLOATING_ACTION_DISC_MARGIN_VP)
    .padding(0)
    .clip(false)
    .responseRegion({ x: -(GLASS_BUTTON_TARGET_VP - GLASS_BUTTON_DISC_VP) / 2,
      y: -(GLASS_BUTTON_TARGET_VP - GLASS_BUTTON_DISC_VP) / 2,
      width: GLASS_BUTTON_TARGET_VP, height: GLASS_BUTTON_TARGET_VP })
    .attributeModifier(this.paint())
    .enabled(this.actionEnabled)
    .hitTestBehavior(HitTestMode.Block)
    .id(this.identity)
    .accessibilityText(this.label)
    .accessibilityRole(AccessibilityRoleType.BUTTON)
    .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, READER_LAYOUT_DEBUG_BUILD ?
      { role: 'key-control', id: this.identity, floatingActionId: this.identity,
        hitTargetVp: GLASS_BUTTON_TARGET_VP, unavailable: !this.actionEnabled } as LayoutInvariantTag :
      undefined)
    .onTouch((event: TouchEvent): void => {
      const pointer = readerPressPointer(event, this.pressPointer, this.actionEnabled);
      if (pointer !== this.pressPointer) this.pressPointer = pointer;
    })
    .onClick((): void => { if (this.actionEnabled) this.onAction(); });
  }
}
