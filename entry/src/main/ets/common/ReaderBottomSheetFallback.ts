import type { ReaderSurfaceMaterialDecision } from './HarmonyCapabilityPolicy';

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
