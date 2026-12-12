import type { ReaderSurfaceMaterialDecision } from '../../common/HarmonyCapabilityPolicy';
import { readerAppColor } from '../foundation/ReaderAppColors';
import { readerWindowMetrics } from '../foundation/ReaderWindowEnvironment';

export type ReaderSurfaceTier = 'chromeBar' | 'controlPanel' | 'modalSheet' | 'innerCard' | 'dialog';
export type ReaderSurfaceScheme = 'day' | 'night';
export type ReaderSurfaceMaterialState = 'frosted' | 'solid';

export function readerNativeScrolledHeaderSolid(scheme: string): string {
  return readerSurfaceLayerSpec('chromeBar', scheme, 'solid').fill;
}

export interface ReaderSurfaceLayerSpecInit {
  readonly tier: ReaderSurfaceTier;
  readonly scheme: ReaderSurfaceScheme;
  readonly material: ReaderSurfaceMaterialState;
  readonly densityBucket: number;
  readonly fill: string;
  readonly inactiveColor: string;
  readonly outline: string;
  readonly outlineWidth: number;
  readonly blurRadiusVp: number;
  readonly blurSaturation: number;
  readonly blurBrightness: number;
}

/** The visual contract for one runtime surface state. Every consumer reads a
 * frozen cached instance keyed by tier, scheme, material and density bucket. */
export class ReaderSurfaceLayerSpec {
  readonly tier: ReaderSurfaceTier;
  readonly scheme: ReaderSurfaceScheme;
  readonly material: ReaderSurfaceMaterialState;
  readonly densityBucket: number;
  readonly fill: string;
  readonly inactiveColor: string;
  readonly outline: string;
  readonly outlineWidth: number;
  readonly blurRadiusVp: number;
  readonly blurSaturation: number;
  readonly blurBrightness: number;

  constructor(init: ReaderSurfaceLayerSpecInit) {
    this.tier = init.tier;
    this.scheme = init.scheme;
    this.material = init.material;
    this.densityBucket = init.densityBucket;
    this.fill = init.fill;
    this.inactiveColor = init.inactiveColor;
    this.outline = init.outline;
    this.outlineWidth = init.outlineWidth;
    this.blurRadiusVp = init.blurRadiusVp;
    this.blurSaturation = init.blurSaturation;
    this.blurBrightness = init.blurBrightness;
  }
}

export function readerSurfaceScheme(scheme: string): ReaderSurfaceScheme {
  return scheme === 'night' ? 'night' : 'day';
}

/** Quantize the live density so a frozen shadow can be reused across frames
 * while still tracking 1x/1.5x/2x/3x physical-pixel displays. */
export function readerSurfaceDensityBucket(density: number): number {
  if (!Number.isFinite(density) || density <= 0) return 1;
  if (density < 1.25) return 1;
  if (density < 1.75) return 1.5;
  if (density < 2.25) return 2;
  if (density < 2.75) return 2.5;
  if (density < 3.25) return 3;
  return Math.round(density * 4) / 4;
}

function surfaceFill(tier: ReaderSurfaceTier, scheme: ReaderSurfaceScheme,
  material: ReaderSurfaceMaterialState): string {
  if (scheme === 'night') {
    if (material === 'solid') {
      if (tier === 'chromeBar') return '#FF242B27';
      if (tier === 'controlPanel') return '#FF212622';
      if (tier === 'modalSheet') return '#FF222824';
      if (tier === 'innerCard') return '#FF2C322E';
      return '#FF272D29';
    }
    if (tier === 'chromeBar') return '#D1242B27';
    if (tier === 'controlPanel') return '#D62A302C';
    if (tier === 'modalSheet') return '#F2222824';
    if (tier === 'innerCard') return '#EB2C322E';
    return '#F4272D29';
  }
  if (material === 'solid') {
    if (tier === 'chromeBar') return '#FFF8F2E8';
    if (tier === 'controlPanel') return '#FFFFFAF4';
    if (tier === 'modalSheet') return '#FFF9F4EC';
    if (tier === 'innerCard') return '#FFFFFCF8';
    return '#FFFFFAF4';
  }
  if (tier === 'chromeBar' || tier === 'controlPanel') return '#CCF5EEE2';
  if (tier === 'modalSheet') return '#DDF7F1E6';
  if (tier === 'innerCard') return '#E8F8F2E9';
  return '#F2FBF7EF';
}

function surfaceOutline(tier: ReaderSurfaceTier, scheme: ReaderSurfaceScheme): string {
  if (scheme === 'night') {
    if (tier === 'modalSheet' || tier === 'innerCard') return '#33ECE8E0';
    if (tier === 'dialog') return '#30FFFFFF';
    return '#38ECE8E0';
  }
  if (tier === 'chromeBar' || tier === 'controlPanel') return '#475C4F3F';
  if (tier === 'modalSheet' || tier === 'innerCard') return '#335C4F3F';
  return '#3D5C4F3F';
}

function surfaceBlurRadius(tier: ReaderSurfaceTier, material: ReaderSurfaceMaterialState): number {
  if (material === 'solid') return 0;
  if (tier === 'chromeBar') return 18;
  if (tier === 'modalSheet' || tier === 'dialog') return 22;
  return 20;
}

function surfaceBlurSaturation(tier: ReaderSurfaceTier, scheme: ReaderSurfaceScheme,
  material: ReaderSurfaceMaterialState): number {
  if (material === 'solid') return 1;
  if (tier === 'modalSheet') return 1.15;
  return scheme === 'night' ? 1.15 : 1.18;
}

function createSurfaceLayerSpec(tier: ReaderSurfaceTier, scheme: ReaderSurfaceScheme,
  material: ReaderSurfaceMaterialState, densityBucket: number): ReaderSurfaceLayerSpec {
  return Object.freeze(new ReaderSurfaceLayerSpec({
    tier,
    scheme,
    material,
    densityBucket,
    fill: surfaceFill(tier, scheme, material),
    inactiveColor: surfaceFill(tier, scheme, 'solid'),
    outline: surfaceOutline(tier, scheme),
    outlineWidth: 1,
    blurRadiusVp: surfaceBlurRadius(tier, material),
    blurSaturation: surfaceBlurSaturation(tier, scheme, material),
    blurBrightness: 1,
  })) as ReaderSurfaceLayerSpec;
}

const SURFACE_TIERS: ReaderSurfaceTier[] = ['chromeBar', 'controlPanel', 'modalSheet', 'innerCard', 'dialog'];
const SURFACE_SCHEMES: ReaderSurfaceScheme[] = ['day', 'night'];
const SURFACE_MATERIALS: ReaderSurfaceMaterialState[] = ['frosted', 'solid'];
const SURFACE_LAYER_CACHE: Map<string, ReaderSurfaceLayerSpec> = new Map<string, ReaderSurfaceLayerSpec>();

function surfaceLayerKey(tier: ReaderSurfaceTier, scheme: ReaderSurfaceScheme,
  material: ReaderSurfaceMaterialState, densityBucket: number): string {
  return `${tier}:${scheme}:${material}:${densityBucket}`;
}

function seedSurfaceLayerCache(): void {
  for (const tier of SURFACE_TIERS) {
    for (const scheme of SURFACE_SCHEMES) {
      for (const material of SURFACE_MATERIALS) {
        const spec = createSurfaceLayerSpec(tier, scheme, material, 1);
        SURFACE_LAYER_CACHE.set(surfaceLayerKey(tier, scheme, material, 1), spec);
      }
    }
  }
}
seedSurfaceLayerCache();

/** The one runtime surface lookup: 5 tiers x 2 schemes x 2 material states.
 * The returned object is frozen and stable for the current density bucket. */
export function readerSurfaceLayerSpec(tier: ReaderSurfaceTier, scheme: string,
  material: ReaderSurfaceMaterialState = 'frosted'): ReaderSurfaceLayerSpec {
  const resolvedScheme = readerSurfaceScheme(scheme);
  const observedDensity = readerWindowMetrics().densityPixels;
  const densityBucket = readerSurfaceDensityBucket(observedDensity);
  const key = surfaceLayerKey(tier, resolvedScheme, material, densityBucket);
  let spec = SURFACE_LAYER_CACHE.get(key);
  if (spec === undefined) {
    spec = createSurfaceLayerSpec(tier, resolvedScheme, material, densityBucket);
    SURFACE_LAYER_CACHE.set(key, spec);
  }
  return spec;
}

export function readerFrostedSheetBorder(scheme: string): string {
  return readerSurfaceLayerSpec('modalSheet', scheme, 'frosted').outline;
}

export function readerDialogSurfacePaint(scheme: string): ReaderSurfaceLayerSpec {
  return readerSurfaceLayerSpec('dialog', scheme, 'solid');
}

export function readerFrostedContentSheetFill(scheme: string): string {
  return scheme === 'night' ? '#FF2A312D' : '#F7FBF7F0';
}

export interface ReaderSurfaceShadowPaint {
  readonly radius: number;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly color: string;
  readonly fill: boolean;
}

export const READER_NO_SURFACE_SHADOW: ReaderSurfaceShadowPaint = {
  radius: 0, offsetX: 0, offsetY: 0, color: '#00000000', fill: false,
};

export interface ReaderLayeredSurfacePaint {
  readonly innerClip: boolean;
  readonly outerClip: boolean;
  readonly innerShadow: ReaderSurfaceShadowPaint;
  readonly outerShadow: ReaderSurfaceShadowPaint;
}

export function readerFloatingHudShadowPaint(scheme: string, placement: 'top' | 'bottom', frosted: boolean,
  densityBucket: number): ReaderSurfaceShadowPaint {
  if (frosted) {
    if (placement === 'bottom') {
      return {
        radius: (scheme === 'night' ? 20 : 18) * densityBucket,
        offsetX: 0,
        offsetY: -2 * densityBucket,
        color: scheme === 'night' ? '#66000000' : '#1F181A18',
        fill: false,
      };
    }
    return {
      radius: (scheme === 'night' ? 16 : 14) * densityBucket,
      offsetX: 0,
      offsetY: (scheme === 'night' ? 4 : 3) * densityBucket,
      color: scheme === 'night' ? '#59000000' : '#1C181A18',
      fill: false,
    };
  }
  if (placement === 'bottom') {
    return {
      radius: (scheme === 'night' ? 24 : 22) * densityBucket,
      offsetX: 0,
      offsetY: -3 * densityBucket,
      color: scheme === 'night' ? '#99000000' : '#381A1610',
      fill: false,
    };
  }
  return {
    radius: (scheme === 'night' ? 18 : 16) * densityBucket,
    offsetX: 0,
    offsetY: (scheme === 'night' ? 6 : 5) * densityBucket,
    color: scheme === 'night' ? '#80000000' : '#291A1610',
    fill: false,
  };
}

export function readerFrostedPopoverShadowPaint(scheme: string, densityBucket: number): ReaderSurfaceShadowPaint {
  return {
    radius: (scheme === 'night' ? 14 : 12) * densityBucket,
    offsetX: 0,
    offsetY: 3 * densityBucket,
    color: scheme === 'night' ? '#66000000' : '#1E181A18',
    fill: false,
  };
}

export function readerControlPanelLayerPaint(scheme: string, frosted: boolean, densityBucket: number): ReaderLayeredSurfacePaint {
  return {
    innerClip: true,
    outerClip: false,
    innerShadow: READER_NO_SURFACE_SHADOW,
    outerShadow: readerFloatingHudShadowPaint(scheme, 'bottom', frosted, densityBucket),
  };
}

export interface ReaderSessionCapsuleSurfacePaint extends ReaderLayeredSurfacePaint {
  readonly border: ReaderSurfaceOutlinePaint;
}

export function readerSessionCapsuleSurfacePaint(scheme: string, frosted: boolean, density: number,
  solidShadowColor: string = '', borderColor?: string): ReaderSessionCapsuleSurfacePaint {
  const surface = readerSurfaceLayerSpec('innerCard', scheme, frosted ? 'frosted' : 'solid');
  return {
    border: { color: borderColor?.trim() || surface.outline, width: surface.outlineWidth },
    innerClip: frosted,
    outerClip: false,
    innerShadow: frosted ? READER_NO_SURFACE_SHADOW : {
      radius: 8 * density,
      offsetX: 0,
      offsetY: 3 * density,
      color: solidShadowColor.length > 0 ? solidShadowColor : readerAppColor('app.shadow.menu', scheme),
      fill: false,
    },
    outerShadow: frosted ? readerFrostedPopoverShadowPaint(scheme, readerSurfaceDensityBucket(density)) : READER_NO_SURFACE_SHADOW,
  };
}

export interface ReaderReadingPanelPaint {
  readonly surface: string | undefined;
  readonly outline: string;
  readonly outlineWidth: number;
  readonly nativeShadow: boolean;
}

export interface ReaderSurfaceOutlinePaint {
  readonly color: string;
  readonly width: number;
}

export interface ReaderNativeSheetSurfacePaint {
  readonly material: 'native' | 'frosted' | 'solid';
  readonly fill?: string;
  readonly border?: ReaderSurfaceOutlinePaint;
}

export function readerNativeSheetSurfacePaint(decision: ReaderSurfaceMaterialDecision,
  scheme: string): ReaderNativeSheetSurfacePaint {
  if (decision.native) return { material: 'native' };
  if (decision.frosted) return { material: 'frosted' };
  const solid = readerSurfaceLayerSpec('modalSheet', scheme, 'solid');
  return { material: 'solid', fill: solid.fill, border: { color: solid.outline, width: solid.outlineWidth } };
}

export function readerSurfaceOutlinePaint(scheme: string): ReaderSurfaceOutlinePaint {
  const spec = readerSurfaceLayerSpec('controlPanel', scheme, 'frosted');
  return { color: spec.outline, width: spec.outlineWidth };
}

export function readerReadingPanelPaint(scheme: string, nativeMaterial: boolean): ReaderReadingPanelPaint {
  const edge = readerSurfaceOutlinePaint(scheme);
  const surface = readerSurfaceLayerSpec('controlPanel', scheme, nativeMaterial ? 'frosted' : 'solid');
  return {
    surface: nativeMaterial ? undefined : surface.fill,
    outline: edge.color,
    outlineWidth: edge.width,
    nativeShadow: nativeMaterial,
  };
}

export interface ReaderIslandCardPaint {
  readonly surface: string;
  readonly border: string;
}

export function readerIslandCardPaint(scheme: string, emphasis: boolean): ReaderIslandCardPaint {
  const spec = readerSurfaceLayerSpec('innerCard', scheme, 'solid');
  return {
    surface: readerAppColor(emphasis ? 'TOK_READ_CARD_EMPHASIS' : 'TOK_READ_ELEVATED', scheme),
    border: spec.outline,
  };
}
