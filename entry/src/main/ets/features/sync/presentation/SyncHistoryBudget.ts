/** Window-height-scaled maxHeight budget matching ReaderWebDavLibraryPanel sheet content budget. */
export function resolveSyncHistoryListMaxHeight(windowHeightVp: number): number {
  const effectiveHeight = Number.isFinite(windowHeightVp) && windowHeightVp > 0 ? windowHeightVp : 780;
  const sheetHeight = Math.round(effectiveHeight * 0.8);
  return Math.max(140, Math.min(360, sheetHeight - 128));
}
