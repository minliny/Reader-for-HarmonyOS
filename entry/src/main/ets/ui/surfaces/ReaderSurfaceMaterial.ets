import deviceInfo from '@ohos.deviceInfo';
import lazy { uiMaterial } from '@kit.ArkUI';
import { readerHarmonyCapabilities } from '../../common/HarmonyCapabilityProbe';
import { READER_LAYOUT_DEBUG_BUILD, READER_LAYOUT_NATIVE_MATERIAL } from '../foundation/ReaderLayoutInvariantSignals';
import { ReaderBackgroundEffectModifier } from '../layout/ReaderPageNativeAttributes';
import { READER_NO_SURFACE_SHADOW, readerSurfaceOutlinePaint } from './ReaderReadingPanelPaint';
import { readerSurfaceShadowOptions } from './ReaderSurfaceSpecs';
import {
  normalizeReaderNavigationPreferences,
  resolveReaderCustomSurfacePaint,
  resolveReaderModalScrimSpec,
  resolveReaderSurfacePaintPolicy,
  type ReaderCustomSurfacePaint,
  type ReaderImmersiveStyleName,
  type ReaderNavigationPreferences,
  type ReaderSurfaceContainerKind,
  type ReaderSurfaceMaterialDecision,
  type ReaderSurfaceMaterialRole,
} from '../../common/HarmonyCapabilityPolicy';

export { resolveReaderCustomSurfacePaint, type ReaderCustomSurfacePaint };

export function defaultNavigationPreferences(): ReaderNavigationPreferences {
  return normalizeReaderNavigationPreferences(undefined);
}

export function isReaderFrostedInnerSurfaceActive(): boolean {
  try {
    const preferences = AppStorage.get<ReaderNavigationPreferences>('readerNavigationAppearancePreferences');
    return preferences !== undefined && readerCustomSurfacePaint('controlPanel', preferences).frosted;
  } catch (_e) {
    return false;
  }
}

/** Shared material application for business-owned shells. Callers keep their
 * geometry and content; only the native effect/border chain lives here. */
export class ReaderFrostedSurfaceModifier implements AttributeModifier<CommonAttribute> {
  private readonly fill: ResourceColor;
  private readonly effect: BackgroundEffectOptions | undefined;
  private readonly border: BorderOptions | undefined;
  private readonly radius: number | OutlineRadiuses;
  private readonly clip: boolean;
  private readonly shadow: ShadowOptions | undefined;

  constructor(fill: ResourceColor, effect: BackgroundEffectOptions | undefined,
    border: BorderOptions | undefined, radius: number | OutlineRadiuses = 0, clip: boolean = true, shadow?: ShadowOptions) {
    this.fill = fill;
    this.effect = effect;
    this.border = border;
    this.radius = radius;
    this.clip = clip;
    this.shadow = shadow;
  }

  applyNormalAttribute(instance: CommonAttribute): void {
    new ReaderBackgroundEffectModifier(this.fill, this.effect).applyNormalAttribute(instance);
    if (this.border !== undefined) instance.border(this.border);
    if (typeof this.radius !== 'number' || this.radius > 0) instance.borderRadius(this.radius).clip(this.clip);
    if (this.shadow !== undefined) instance.shadow(this.shadow);
  }
}

export function readerClearSurfaceEffect(instance: CommonAttribute): void {
  instance.backgroundEffect(undefined);
}

export class ReaderModalScrimModifier implements AttributeModifier<CommonAttribute> {
  private readonly preferences: ReaderNavigationPreferences;
  private readonly scheme: string;
  private readonly standardScrim: string | Color;
  private readonly overlayUsesNativeMaterial: boolean;
  private readonly allowBlur: boolean;
  private readonly strongScrim: boolean;

  constructor(preferences: ReaderNavigationPreferences, scheme: string, standardScrim: string | Color,
    overlayUsesNativeMaterial: boolean = false, allowBlur: boolean = true, strongScrim: boolean = false) {
    this.preferences = preferences;
    this.scheme = scheme;
    this.standardScrim = standardScrim;
    this.overlayUsesNativeMaterial = overlayUsesNativeMaterial;
    this.allowBlur = allowBlur;
    this.strongScrim = strongScrim;
  }

  applyNormalAttribute(instance: CommonAttribute): void {
    const standardColor = typeof this.standardScrim === 'string' ? this.standardScrim : '#00000000';
    const spec = resolveReaderModalScrimSpec(this.preferences, this.scheme, standardColor,
      this.overlayUsesNativeMaterial, this.allowBlur, this.strongScrim);
    const color = typeof this.standardScrim === 'string'
      ? (spec.scrimColor === 'transparent' ? Color.Transparent : spec.scrimColor) : this.standardScrim;
    instance.backgroundColor(color).backgroundEffect(undefined).backdropBlur(spec.radiusVp);
  }
}

export const READER_NO_SHADOW: ShadowOptions = readerSurfaceShadowOptions(READER_NO_SURFACE_SHADOW);

const materialCache: Map<string, uiMaterial.ImmersiveMaterial> = new Map<string, uiMaterial.ImmersiveMaterial>();

export function readerCustomSurfacePaint(
  role: ReaderSurfaceMaterialRole,
  preferences: ReaderNavigationPreferences,
): ReaderCustomSurfacePaint {
  return resolveReaderCustomSurfacePaint(role, preferences, readerHarmonyCapabilities());
}

export function readerCustomSurfaceBackground(
  paint: ReaderCustomSurfacePaint | undefined,
  solid: ResourceColor,
): ResourceColor {
  return paint?.frosted === true ? Color.Transparent : solid;
}

export function readerCustomSurfaceEffect(
  paint: ReaderCustomSurfacePaint | undefined,
  effect: BackgroundEffectOptions,
): BackgroundEffectOptions | undefined {
  return paint?.frosted === true ? effect : undefined;
}

export function readerNativeHostMaterial(
  role: ReaderSurfaceMaterialRole,
  preferences: ReaderNavigationPreferences,
  appScheme: string,
  systemScheme: string,
): ReaderSurfaceMaterialDecision {
  return readerSurfaceMaterialDecision(role, preferences, appScheme, systemScheme, 'nativeHost');
}

export function readerSurfaceMaterialDecision(
  role: ReaderSurfaceMaterialRole,
  preferences: ReaderNavigationPreferences,
  appScheme: string,
  systemScheme: string,
  containerKind: ReaderSurfaceContainerKind = 'customContainer',
): ReaderSurfaceMaterialDecision {
  const policy = resolveReaderSurfacePaintPolicy(role, containerKind, preferences,
    readerHarmonyCapabilities(), appScheme, systemScheme);
  return {
    role,
    native: policy.strategy === 'native',
    frosted: policy.strategy === 'frostedFallback',
    style: policy.style,
    interactive: policy.interactive,
    performanceMode: policy.performanceMode,
  };
}

function readerImmersiveMaterial(
  decision: ReaderSurfaceMaterialDecision | undefined,
  applyShadow: boolean = true,
): uiMaterial.ImmersiveMaterial | undefined {
  if (decision === undefined || !decision.native) {
    return undefined;
  }
  if (deviceInfo.apiAvailable('26.0.0')) {
    const key = `${decision.style}:${applyShadow ? '1' : '0'}:${decision.interactive ? '1' : '0'}`;
    let cached = materialCache.get(key);
    if (cached === undefined) {
      let immersiveStyle: uiMaterial.ImmersiveStyle;
      switch (decision.style) {
        case 'ultraThin':
          immersiveStyle = uiMaterial.ImmersiveStyle.ULTRA_THIN;
          break;
        case 'thin':
          immersiveStyle = uiMaterial.ImmersiveStyle.THIN;
          break;
        case 'regular':
          immersiveStyle = uiMaterial.ImmersiveStyle.REGULAR;
          break;
        case 'thick':
          immersiveStyle = uiMaterial.ImmersiveStyle.THICK;
          break;
        case 'ultraThick':
          immersiveStyle = uiMaterial.ImmersiveStyle.ULTRA_THICK;
          break;
      }
      cached = new uiMaterial.ImmersiveMaterial({
        style: immersiveStyle,
        applyShadow,
        interactive: decision.interactive,
      });
      materialCache.set(key, cached);
    }
    return cached;
  }
  return undefined;
}

/** A fallback clears retained system material on API 26. Older SDKs have no dispatch entry. */
export function applyReaderImmersiveMaterial(instance: CommonAttribute,
  decision: ReaderSurfaceMaterialDecision | undefined, applyShadow: boolean = true, inspectPanel: boolean = false): boolean {
  let applied = false;
  if (deviceInfo.distributionOSApiVersion >= 260000) {
    try {
      if (deviceInfo.apiAvailable('26.0.0')) {
        if (decision?.native === true) {
          const material = readerImmersiveMaterial(decision, applyShadow);
          if (material !== undefined) {
            instance.systemMaterial(material);
            applied = true;
          } else {
            instance.systemMaterial(uiMaterial.Material.empty);
          }
        } else {
          instance.systemMaterial(uiMaterial.Material.empty);
        }
      }
    } catch (_) { /* Keep fallback paint when the SDK cannot construct or clear material. */ }
  }
  if (READER_LAYOUT_DEBUG_BUILD && (inspectPanel || decision?.style === 'thick' || decision?.style === 'ultraThick' ||
    decision?.role === 'floatingDock' || decision?.role === 'chromeBar' || decision?.role === 'navigationBar')) {
    // This classifies a native actor. The audit reads its actual SDK render
    // properties independently; the marker carries no expected paint values.
    instance.customProperty(READER_LAYOUT_NATIVE_MATERIAL, applied);
  }
  return applied;
}

/** Independent outline stays on the node when system material owns border and shadow. */
export function readerNativeSurfaceOutline(scheme: string, radius: OutlineRadiuses | number,
  edge: 'all' | 'top' | 'left' = 'all'): OutlineOptions {
  const paint = readerSurfaceOutlinePaint(scheme);
  return { width: edge === 'top' ? { top: paint.width } : edge === 'left' ? { left: paint.width } : paint.width,
    color: paint.color, radius };
}

export class ReaderImmersiveMaterialModifier implements AttributeModifier<CommonAttribute> {
  private readonly material: ReaderSurfaceMaterialDecision | undefined;
  private readonly outline: OutlineOptions | undefined;
  private readonly applyShadow: boolean;

  constructor(material: ReaderSurfaceMaterialDecision | undefined, outline?: OutlineOptions, applyShadow: boolean = true) {
    this.material = material;
    this.outline = outline;
    this.applyShadow = applyShadow;
  }

  applyNormalAttribute(instance: CommonAttribute): void {
    this.applyMaterial(instance);
  }

  applyMaterial(instance: CommonAttribute): boolean {
    const applied = applyReaderImmersiveMaterial(instance, this.material, this.applyShadow);
    if (this.outline !== undefined) instance.outline(applied ? this.outline : undefined);
    return applied;
  }
}

export function applyReaderPopupMaterial(options: CustomPopupOptions, decision: ReaderSurfaceMaterialDecision): boolean {
  if (deviceInfo.distributionOSApiVersion >= 260000) {
    try {
      if (deviceInfo.apiAvailable('26.0.0')) {
        if (decision.native) {
          const material = readerImmersiveMaterial(decision);
          if (material !== undefined) {
            options.systemMaterial = material;
            return true;
          }
        }
        options.systemMaterial = uiMaterial.Material.empty;
      }
    } catch (_) { /* Use the popup's regular background. */ }
  }
  return false;
}

export function applyReaderSheetMaterial(options: SheetOptions, decision: ReaderSurfaceMaterialDecision): boolean {
  if (deviceInfo.distributionOSApiVersion >= 260000) {
    try {
      if (deviceInfo.apiAvailable('26.0.0')) {
        if (decision.native) {
          const material = readerImmersiveMaterial(decision);
          if (material !== undefined) {
            options.systemMaterial = material;
            return true;
          }
        }
        options.systemMaterial = uiMaterial.Material.empty;
      }
    } catch (_) { /* Use the sheet's regular background. */ }
  }
  return false;
}
