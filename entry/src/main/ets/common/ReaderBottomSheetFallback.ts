import type { ReaderSurfaceMaterialDecision } from './HarmonyCapabilityPolicy';

export interface ReaderBottomSheetMaterialResolution {
  readonly effectiveMaterial: ReaderSurfaceMaterialDecision;
  readonly useNativeScrim: boolean;
}

/** Resolve effective sheet material when native systemMaterial application fails at runtime. */
export function resolveReaderNativeSheetFallbackDecision(
  requested: ReaderSurfaceMaterialDecision,
  appliedNative: boolean,
  frostedFallbackAllowed: boolean,
): ReaderSurfaceMaterialDecision {
  if (!requested.native || appliedNative) {
    return requested;
  }
  const frosted = !requested.performanceMode && frostedFallbackAllowed;
  return {
    role: requested.role,
    native: false,
    frosted,
    style: requested.style,
    interactive: requested.interactive,
    performanceMode: requested.performanceMode,
  };
}

/** Resolve both effective sheet paint material and the matching native-scrim flag for maskColor and window chrome. */
export function resolveReaderBottomSheetMaterialAndScrim(
  usesNativeSheet: boolean,
  requested: ReaderSurfaceMaterialDecision,
  appliedNative: boolean,
  frostedFallbackAllowed: boolean,
): ReaderBottomSheetMaterialResolution {
  const effectiveMaterial = resolveReaderNativeSheetFallbackDecision(
    requested,
    appliedNative,
    frostedFallbackAllowed,
  );
  return {
    effectiveMaterial,
    useNativeScrim: usesNativeSheet ? effectiveMaterial.native : false,
  };
}

/** Resolve window-chrome scrim native flag from the active effective sheet material decision. */
export function resolveReaderBottomSheetChromeScrimNative(
  usesNativeSheet: boolean,
  requested: ReaderSurfaceMaterialDecision,
  effectiveNativeMaterial: boolean | undefined,
): boolean {
  if (!usesNativeSheet) {
    return false;
  }
  return effectiveNativeMaterial ?? requested.native;
}
