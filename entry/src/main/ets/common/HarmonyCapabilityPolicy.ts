export type ReaderNavigationOverride = 'unset' | 'systemNative';
export type ReaderRenderMode = 'quality' | 'performance';
export type ReaderNativeNavigationMaterial = 'unavailable' | 'adaptive' | 'immersive';
export type ReaderNavigationAppearance = 'unified' | 'adaptive' | 'immersive';
export type ReaderHarmonyMaterialLevel = 'exquisite' | 'gentle' | 'smooth' | 'disabled' | 'unknown';
export type ReaderSurfaceMaterialRole = 'navigationBar' | 'chromeBar' | 'floatingDock' | 'sessionCapsule' | 'controlPanel' | 'popoverMenu' | 'modalSheet';
export type ReaderImmersiveStyleName = 'ultraThin' | 'thin' | 'regular' | 'thick' | 'ultraThick';

export interface ReaderSurfaceMaterialDecision {
  readonly role?: ReaderSurfaceMaterialRole;
  readonly native: boolean;
  readonly frosted: boolean;
  readonly style: ReaderImmersiveStyleName;
  readonly interactive: boolean;
  readonly performanceMode: boolean;
}

export interface ReaderCustomSurfacePaint {
  readonly role: ReaderSurfaceMaterialRole;
  readonly frosted: boolean;
  readonly performanceMode: boolean;
}

const customSurfacePaintCache = new Map<string, ReaderCustomSurfacePaint>();

export function resolveReaderCustomSurfacePaint(
  role: ReaderSurfaceMaterialRole,
  preferences: ReaderNavigationPreferences,
  capabilities?: ReaderHarmonyCapabilities,
): ReaderCustomSurfacePaint {
  const frosted = canUseReaderFrostedFallback(preferences, capabilities);
  const performanceMode = preferences.renderMode === 'performance';
  const key = `${role}:${frosted}:${performanceMode}`;
  let paint = customSurfacePaintCache.get(key);
  if (paint === undefined) {
    paint = Object.freeze({ role, frosted, performanceMode });
    customSurfacePaintCache.set(key, paint);
  }
  return paint;
}

export interface ReaderNavigationPreferences {
  override: ReaderNavigationOverride;
  renderMode: ReaderRenderMode;
}

export interface ReaderNavigationPreferenceChange {
  override?: ReaderNavigationOverride;
  renderMode?: ReaderRenderMode;
}

export interface ReaderNavigationPreferencesSnapshot {
  override?: ReaderNavigationOverride | 'unified';
  renderMode?: ReaderRenderMode;
  reduceTransparency?: boolean;
}

export interface ReaderModalScrimSpec {
  blurred: boolean;
  radiusVp: number;
  scrimColor: string;
}

export const READER_MODAL_BLUR_RADIUS_VP: number = 0;

export interface HarmonyCapabilityPort {
  distributionVersion: () => number;
  api26: () => boolean;
  navigation: () => boolean;
  material: (api26: boolean) => ReaderNativeNavigationMaterial;
  grip: () => boolean;
  surfaceMaterial?: () => boolean;
  materialLevel?: () => ReaderHarmonyMaterialLevel;
}

export interface ReaderHarmonyCapabilities {
  distributionVersion: number;
  api23: boolean;
  api24: boolean;
  api26: boolean;
  nativeNavigation: boolean;
  nativeMaterial: ReaderNativeNavigationMaterial;
  grip: boolean;
  immersiveSurfaceMaterial: boolean;
  materialLevel: ReaderHarmonyMaterialLevel;
}

function readCapability(query: () => boolean): boolean {
  try { return query() === true; } catch (_) { return false; }
}

export function readHarmonyDistributionVersion(read: () => number): number {
  try {
    const version = read();
    if (Number.isSafeInteger(version) && version > 0) return version;
  } catch (_) { /* Version probe failure means unknown distribution; 0 disables all API-gated features. */ }
  return 0;
}

export function harmonyDistributionSupportsApi24(version: number): boolean { return version >= 60101; }

/** Check the distribution API before invoking optional platform methods. */
export function probeHarmonyCapabilities(port: HarmonyCapabilityPort): ReaderHarmonyCapabilities {
  const version = readHarmonyDistributionVersion(port.distributionVersion);
  const api23 = version >= 60100;
  const api24 = harmonyDistributionSupportsApi24(version);
  const api26 = version >= 260000 && readCapability(port.api26);
  const nativeNavigation = api23 && readCapability(port.navigation);
  let nativeMaterial: ReaderNativeNavigationMaterial = 'unavailable';
  if (nativeNavigation) {
    try {
      const supported = port.material(api26);
      if (supported === 'adaptive' || supported === 'immersive') {
        nativeMaterial = api26 && supported === 'immersive' ? 'immersive' : 'adaptive';
      }
    } catch (_) { /* Material probe failure keeps the conservative "unavailable" material, like readCapability. */ }
  }
  let materialLevel: ReaderHarmonyMaterialLevel = 'unknown';
  if (api26 && port.materialLevel !== undefined) {
    try {
      materialLevel = port.materialLevel();
    } catch (_) { /* Material level probe failure keeps 'unknown' instead of disabling immersive material. */ }
  }
  const immersiveSurfaceMaterial = api26 && port.surfaceMaterial !== undefined && readCapability(port.surfaceMaterial) &&
    materialLevel !== 'disabled' && materialLevel !== 'smooth';
  return { distributionVersion: version, api23, api24, api26, nativeNavigation, nativeMaterial,
    grip: api23 && readCapability(port.grip), immersiveSurfaceMaterial, materialLevel };
}

export function normalizeReaderNavigationPreferences(value: ReaderNavigationPreferencesSnapshot | undefined):
  ReaderNavigationPreferences {
  const renderMode = value?.renderMode;
  const override: ReaderNavigationOverride =
    value?.override === undefined || value?.override === 'systemNative' ? 'systemNative' : 'unset';
  return { override,
    renderMode: renderMode === 'performance' || (renderMode === undefined && value?.reduceTransparency === true) ?
      'performance' : 'quality' };
}

/** Select HDS immersive on API 26 with system material, or HDS adaptive on API 23/24+. */
export function resolveReaderNavigationAppearance(preferences: ReaderNavigationPreferences,
  capabilities: ReaderHarmonyCapabilities, appScheme: string, systemScheme: string): ReaderNavigationAppearance {
  if (!canUseReaderNativeHostSurface(preferences, appScheme, systemScheme) ||
    !isReaderRealtimeBlurEnabled(preferences) || !capabilities.nativeNavigation) {
    return 'unified';
  }
  if (canUseImmersiveSurfaceMaterial(preferences, capabilities, appScheme, systemScheme) &&
    capabilities.nativeMaterial === 'immersive') {
    return 'immersive';
  }
  if (capabilities.nativeMaterial === 'adaptive' || capabilities.nativeMaterial === 'immersive') {
    return 'adaptive';
  }
  return 'unified';
}

export function adoptReaderNavigationAppearance(current: ReaderNavigationAppearance,
  requested: ReaderNavigationAppearance, interactionInProgress: boolean): ReaderNavigationAppearance {
  // Strip native paint with the other surfaces, even when navigation input is held.
  if (requested === 'unified') return requested;
  return interactionInProgress ? current : requested;
}

function surfaceMaterialSpecForRole(role: ReaderSurfaceMaterialRole): { style: ReaderImmersiveStyleName; interactive: boolean } {
  switch (role) {
    case 'sessionCapsule':
      return { style: 'ultraThin', interactive: true };
    case 'navigationBar':
      return { style: 'thin', interactive: false };
    case 'chromeBar':
    case 'floatingDock':
      return { style: 'regular', interactive: false };
    case 'controlPanel':
    case 'popoverMenu':
      return { style: 'thick', interactive: false };
    case 'modalSheet':
      return { style: 'ultraThick', interactive: false };
  }
}

export function resolveReaderSurfaceMaterial(
  role: ReaderSurfaceMaterialRole,
  preferences: ReaderNavigationPreferences,
  capabilities: ReaderHarmonyCapabilities,
  appScheme: string,
  systemScheme: string,
): ReaderSurfaceMaterialDecision {
  const spec = surfaceMaterialSpecForRole(role);
  const native = canUseImmersiveSurfaceMaterial(preferences, capabilities, appScheme, systemScheme);
  const frosted = !native && canUseReaderFrostedFallback(preferences, capabilities);
  return {
    native,
    frosted,
    style: spec.style,
    interactive: spec.interactive,
    performanceMode: preferences.renderMode === 'performance',
  };
}

export function canUseReaderNativeHostSurface(
  preferences: ReaderNavigationPreferences,
  appScheme: string,
  systemScheme: string,
): boolean {
  return isReaderNativeChromeStyle(preferences) &&
    appScheme === systemScheme &&
    (appScheme === 'day' || appScheme === 'night');
}

function canUseImmersiveSurfaceMaterial(preferences: ReaderNavigationPreferences, capabilities: ReaderHarmonyCapabilities,
  appScheme: string, systemScheme: string): boolean {
  return canUseReaderNativeHostSurface(preferences, appScheme, systemScheme) &&
    isReaderRealtimeBlurEnabled(preferences) &&
    capabilities.api26 && capabilities.immersiveSurfaceMaterial &&
    capabilities.materialLevel !== 'disabled' && capabilities.materialLevel !== 'smooth';
}

export type ReaderSurfaceContainerKind = 'customContainer' | 'nativeHost';
export type ReaderSurfacePaintStrategy = 'native' | 'frostedFallback' | 'solidFallback';

export interface ReaderSurfacePaintPolicy {
  readonly role: ReaderSurfaceMaterialRole;
  readonly containerKind: ReaderSurfaceContainerKind;
  readonly apiCapable: boolean;
  readonly containerSupportsSystemMaterial: boolean;
  readonly strategy: ReaderSurfacePaintStrategy;
  readonly style: ReaderImmersiveStyleName;
  readonly interactive: boolean;
  readonly performanceMode: boolean;
  readonly allowsBlur: boolean;
}

/**
 * Multi-dimensional material policy separating hardware/API capability,
 * ArkUI container compatibility (API 26 custom Stack/Column limitation),
 * surface role, render mode, and resolved paint strategy.
 */
export function resolveReaderSurfacePaintPolicy(
  role: ReaderSurfaceMaterialRole,
  containerKind: ReaderSurfaceContainerKind,
  preferences: ReaderNavigationPreferences,
  capabilities: ReaderHarmonyCapabilities,
  appScheme: string,
  systemScheme: string,
): ReaderSurfacePaintPolicy {
  const decision = resolveReaderSurfaceMaterial(role, preferences, capabilities, appScheme, systemScheme);
  const containerSupportsSystemMaterial = containerKind === 'nativeHost';
  const apiCapable = decision.native;
  const frostedFallback = canUseReaderFrostedFallback(preferences, capabilities);
  const strategy: ReaderSurfacePaintStrategy = apiCapable && containerSupportsSystemMaterial
    ? 'native'
    : (frostedFallback ? 'frostedFallback' : 'solidFallback');
  return {
    role,
    containerKind,
    apiCapable,
    containerSupportsSystemMaterial,
    strategy,
    style: decision.style,
    interactive: decision.interactive,
    performanceMode: decision.performanceMode,
    allowsBlur: frostedFallback,
  };
}

function canUseReaderFrostedFallback(preferences: ReaderNavigationPreferences,
  capabilities?: ReaderHarmonyCapabilities): boolean {
  if (!isReaderNativeChromeStyle(preferences) || !isReaderRealtimeBlurEnabled(preferences)) return false;
  if (capabilities === undefined) return true;
  return capabilities.materialLevel !== 'disabled' && capabilities.materialLevel !== 'smooth';
}

export function resolveReaderNavigationRailPaint(appearance: ReaderNavigationAppearance,
  preferences: ReaderNavigationPreferences, capabilities: ReaderHarmonyCapabilities,
  appScheme: string, systemScheme: string): ReaderSurfacePaintStrategy {
  return resolveReaderSurfacePaintPolicy('navigationBar', appearance === 'immersive' ? 'nativeHost' : 'customContainer',
    preferences, capabilities, appScheme, systemScheme).strategy;
}

export function resolveReaderBottomNavigationPaint(appearance: ReaderNavigationAppearance,
  preferences: ReaderNavigationPreferences, capabilities: ReaderHarmonyCapabilities): 'solid' | 'adaptive' | 'immersive' {
  if (!canUseReaderFrostedFallback(preferences, capabilities)) return 'solid';
  return appearance === 'immersive' ? 'immersive' : 'adaptive';
}

export function isReaderRealtimeBlurEnabled(preferences: ReaderNavigationPreferences): boolean {
  return preferences.renderMode === 'quality';
}

/** True when System Native appearance is enabled (frameless scroll-linked headers & full-page search). */
export function isReaderNativeChromeStyle(preferences: ReaderNavigationPreferences): boolean {
  return preferences.override === 'systemNative';
}

export function shouldBlurBackdrop(preferences: ReaderNavigationPreferences,
  overlayUsesNativeMaterial: boolean = false): boolean {
  return isReaderRealtimeBlurEnabled(preferences) && !overlayUsesNativeMaterial;
}

export function resolveReaderModalScrimSpec(preferences: ReaderNavigationPreferences, scheme: string,
  standardScrimColor: string, overlayUsesNativeMaterial: boolean = false,
  allowTint: boolean = true, strongScrim: boolean = false): ReaderModalScrimSpec {
  return {
    blurred: false,
    radiusVp: READER_MODAL_BLUR_RADIUS_VP,
    scrimColor: resolveReaderModalScrimColor(preferences, scheme, standardScrimColor, false,
      overlayUsesNativeMaterial, allowTint, strongScrim),
  };
}

/**
 * Single scrim color resolver shared by ReaderModalScrimModifier and modal callers.
 * Respects explicit transparent scrims and callers that opt out of frosted blur
 * (e.g. tablet anchored popovers and inline dropdown pickers).
 */
export function resolveReaderModalScrimColor(
  preferences: ReaderNavigationPreferences,
  scheme: string,
  standardScrim: string,
  isExplicitTransparent: boolean,
  overlayUsesNativeMaterial: boolean = false,
  allowBlur: boolean = true,
  strongScrim: boolean = false,
): string {
  if (isExplicitTransparent || standardScrim === 'transparent' || /^#00[\da-f]{6}$/i.test(standardScrim) || !allowBlur) {
    return standardScrim;
  }
  if (!isReaderNativeChromeStyle(preferences) || !shouldBlurBackdrop(preferences, overlayUsesNativeMaterial)) {
    return standardScrim;
  }
  if (strongScrim) {
    return scheme === 'night' ? '#8F000000' : '#59151715';
  }
  return scheme === 'night' ? '#6B000000' : '#3D151715';
}

export interface ReaderToggleReconcileInput {
  readonly ownerValue: boolean;
  readonly pendingValue: boolean | undefined;
  readonly isBusy: boolean;
  readonly settleCheck: boolean;
}

export type ReaderToggleReconcileAction = 'none' | 'clearPending' | 'resetToOwner';

/**
 * Reconciles a native Toggle's optimistic tap value against the owner prop.
 * Keeps the control steady during async persistence and resets only when an
 * operation settles without adopting the pending value.
 */
export function resolveReaderToggleReconcile(input: ReaderToggleReconcileInput): ReaderToggleReconcileAction {
  if (input.pendingValue === undefined) return 'none';
  if (input.ownerValue === input.pendingValue) return 'clearPending';
  if (input.isBusy || !input.settleCheck) return 'none';
  return 'resetToOwner';
}

export interface ReaderAppearanceTransitionTiming {
  readonly totalMs: number;
  readonly outgoingDurationMs: number;
  readonly incomingDelayMs: number;
  readonly incomingDurationMs: number;
  readonly reducedMotion: boolean;
}

export function resolveReaderAppearanceTransitionTiming(reduceMotion: boolean): ReaderAppearanceTransitionTiming {
  if (reduceMotion) {
    return {
      totalMs: 0,
      outgoingDurationMs: 0,
      incomingDelayMs: 0,
      incomingDurationMs: 0,
      reducedMotion: true,
    };
  }
  return {
    totalMs: 200,
    outgoingDurationMs: 100,
    incomingDelayMs: 40,
    incomingDurationMs: 160,
    reducedMotion: false,
  };
}
