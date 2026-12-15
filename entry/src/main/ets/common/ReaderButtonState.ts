/** Resolve effective interactive enabled state for shared action buttons. */
export function resolveReaderButtonEffectiveEnabled(actionEnabled: boolean, isBusy: boolean): boolean {
  return actionEnabled && !isBusy;
}

/** Enforce at least the minimum touch target width for legacy button specs omitting minWidth. */
export function resolveReaderLegacyMinWidth(specMinWidth: number | undefined, minTarget: number): number {
  const safeMinTarget = Number.isFinite(minTarget) && minTarget > 0 ? minTarget : 44;
  const safeSpecMin = specMinWidth !== undefined && Number.isFinite(specMinWidth) && specMinWidth > 0 ? specMinWidth : 0;
  return Math.max(safeMinTarget, safeSpecMin);
}
