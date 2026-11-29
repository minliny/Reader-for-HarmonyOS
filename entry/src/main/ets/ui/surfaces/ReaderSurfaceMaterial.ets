import deviceInfo from '@ohos.deviceInfo';
import lazy { uiMaterial } from '@kit.ArkUI';
import { readerHarmonyCapabilities } from '../../app/HarmonyCapabilityProbe';
import { READER_LAYOUT_DEBUG_BUILD, READER_LAYOUT_NATIVE_MATERIAL } from '../foundation/ReaderLayoutInvariantSignals';
import { readerSurfaceOutlinePaint } from './ReaderReadingPanelPaint';
import {
  isReaderNativeChromeStyle,
  isReaderRealtimeBlurEnabled,
  normalizeReaderNavigationPreferences,
  READER_MODAL_BLUR_RADIUS_VP,
  resolveReaderModalScrimColor,
  resolveReaderModalScrimSpec,
  resolveReaderSurfacePaintPolicy,
  shouldBlurBackdrop,
  type ReaderImmersiveStyleName,
  type ReaderNavigationPreferences,
  type ReaderSurfaceContainerKind,
  type ReaderSurfaceMaterialDecision,
  type ReaderSurfaceMaterialRole,
} from '../../app/HarmonyCapabilityPolicy';

export function defaultNavigationPreferences(): ReaderNavigationPreferences {
  return normalizeReaderNavigationPreferences(undefined);
}

export function isReaderFrostedInnerSurfaceActive(): boolean {
  try {
    const preferences = AppStorage.get<ReaderNavigationPreferences>('readerNavigationAppearancePreferences');
    return preferences !== undefined && isReaderNativeChromeStyle(preferences) && isReaderRealtimeBlurEnabled(preferences);
  } catch (_e) {
    return false;
  }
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
    const explicitTransparent = this.standardScrim === Color.Transparent ||
      (typeof this.standardScrim === 'string' &&
        (this.standardScrim === 'transparent' || this.standardScrim === '#00000000'));
    if (explicitTransparent) {
      instance.backgroundColor(Color.Transparent).backgroundEffect(undefined).backdropBlur(0);
      return;
    }
    const standardString = typeof this.standardScrim === 'string' ? this.standardScrim : '#00000000';
    const resolved = typeof this.standardScrim === 'string'
      ? resolveReaderModalScrimColor(this.preferences, this.scheme, standardString, false,
        this.overlayUsesNativeMaterial, this.allowBlur, this.strongScrim)
      : this.standardScrim;
    const scrimSpec = resolveReaderModalScrimSpec(this.preferences, this.scheme, standardString,
      this.overlayUsesNativeMaterial);
    const blurRadius = this.allowBlur && isReaderNativeChromeStyle(this.preferences) && scrimSpec.blurred
      ? scrimSpec.radiusVp : 0;
    instance.backgroundColor(resolved).backgroundEffect(undefined).backdropBlur(blurRadius);
  }
}

export const READER_NO_SHADOW: ShadowOptions = {
  radius: 0,
  color: Color.Transparent,
  offsetX: 0,
  offsetY: 0,
};

const materialCache: Map<string, uiMaterial.ImmersiveMaterial> = new Map<string, uiMaterial.ImmersiveMaterial>();

function mapImmersiveStyle(style: ReaderImmersiveStyleName): uiMaterial.ImmersiveStyle {
  switch (style) {
    case 'ultraThin':
      return uiMaterial.ImmersiveStyle.ULTRA_THIN;
    case 'thin':
      return uiMaterial.ImmersiveStyle.THIN;
    case 'regular':
      return uiMaterial.ImmersiveStyle.REGULAR;
    case 'thick':
      return uiMaterial.ImmersiveStyle.THICK;
    case 'ultraThick':
      return uiMaterial.ImmersiveStyle.ULTRA_THICK;
  }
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
  const key = `${decision.style}:${applyShadow ? '1' : '0'}:${decision.interactive ? '1' : '0'}`;
  let cached = materialCache.get(key);
  if (cached === undefined) {
    cached = new uiMaterial.ImmersiveMaterial({
      style: mapImmersiveStyle(decision.style),
      applyShadow,
      interactive: decision.interactive,
    });
    materialCache.set(key, cached);
  }
  return cached;
}

/** A fallback may clear material on API 26. Older SDKs have no dispatch entry. */
export function applyReaderImmersiveMaterial(instance: CommonAttribute,
  decision: ReaderSurfaceMaterialDecision | undefined, applyShadow: boolean = true, inspectPanel: boolean = false): boolean {
  let applied = false;
  if (decision?.native === true && deviceInfo.distributionOSApiVersion >= 260000) {
    try {
      if (deviceInfo.apiAvailable('26.0.0')) {
        const material = readerImmersiveMaterial(decision, applyShadow);
        if (material !== undefined) {
          instance.systemMaterial(material);
          applied = true;
        }
      }
    } catch (_) { /* Keep fallback paint when the SDK cannot construct material. */ }
  }
  if (READER_LAYOUT_DEBUG_BUILD && (inspectPanel || decision?.style === 'thick' || decision?.style === 'ultraThick')) {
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

  constructor(material: ReaderSurfaceMaterialDecision | undefined, outline?: OutlineOptions) {
    this.material = material;
    this.outline = outline;
  }

  applyNormalAttribute(instance: CommonAttribute): void {
    const applied = applyReaderImmersiveMaterial(instance, this.material);
    if (this.outline !== undefined) instance.outline(applied ? this.outline : undefined);
  }
}

export class ReaderSurfacePaintModifier implements AttributeModifier<CommonAttribute> {
  private readonly material: ReaderSurfaceMaterialDecision | undefined;
  private readonly solidBackground: ResourceColor;
  private readonly frostedEffect: BackgroundEffectOptions;
  private readonly border: BorderOptions | undefined;
  private readonly shadow: ShadowOptions | undefined;

  constructor(
    material: ReaderSurfaceMaterialDecision | undefined,
    solidBackground: ResourceColor,
    frostedEffect: BackgroundEffectOptions,
    border?: BorderOptions,
    shadow?: ShadowOptions,
  ) {
    this.material = material;
    this.solidBackground = solidBackground;
    this.frostedEffect = frostedEffect;
    this.border = border;
    this.shadow = shadow;
  }

  applyNormalAttribute(instance: CommonAttribute): void {
    if (this.material?.native === true) {
      applyReaderImmersiveMaterial(instance, this.material);
      return;
    }
    applyReaderImmersiveMaterial(instance, undefined);
    if (this.material?.frosted === true) {
      instance.backgroundColor(Color.Transparent).backgroundEffect(this.frostedEffect);
    } else {
      instance.backgroundEffect(undefined).backgroundColor(this.solidBackground);
    }
    if (this.border !== undefined) instance.border(this.border);
    if (this.material?.frosted === true) instance.shadow(READER_NO_SHADOW);
    else if (this.shadow !== undefined) instance.shadow(this.shadow);
    instance.outline(undefined);
  }
}

export function applyReaderPopupMaterial(options: CustomPopupOptions, decision: ReaderSurfaceMaterialDecision): boolean {
  if (!decision.native) return false;
  if (deviceInfo.distributionOSApiVersion >= 260000) {
    try {
      if (deviceInfo.apiAvailable('26.0.0')) {
        const material = readerImmersiveMaterial(decision);
        if (material === undefined) return false;
        options.systemMaterial = material;
        return true;
      }
    } catch (_) { /* Use the popup's regular background. */ }
  }
  return false;
}

export function readerSheetBackdropBlur(
  preferences: ReaderNavigationPreferences,
  overlayUsesNativeMaterial: boolean = false,
): number {
  return isReaderNativeChromeStyle(preferences) && shouldBlurBackdrop(preferences, overlayUsesNativeMaterial)
    ? READER_MODAL_BLUR_RADIUS_VP : 0;
}
