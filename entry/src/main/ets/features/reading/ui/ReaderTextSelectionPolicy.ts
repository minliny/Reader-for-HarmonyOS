/**
 * One admission boundary for native Text selection in the immersive reader.
 *
 * Selection belongs only to a stable, manually controlled reading surface.
 * Any owner transition that can cover, move, replace, or automatically
 * advance that surface invalidates the system selection overlay. Returning to
 * reading never resurrects the old range; the user must long-press again.
 */
export type ReaderTextSelectionPolicyInput = {
  configured: boolean;
  mounted: boolean;
  exitRequested: boolean;
  pageReady: boolean;
  controlVisible: boolean;
  controlObscured: boolean;
  interactionBlocked: boolean;
  pageTurnActive: boolean;
  autoPageActive: boolean;
  ttsActive: boolean;
};

export function readerTextSelectionEnabled(input: ReaderTextSelectionPolicyInput): boolean {
  return input.configured && input.mounted && !input.exitRequested && input.pageReady &&
    !input.controlVisible && !input.controlObscured && !input.interactionBlocked &&
    !input.pageTurnActive && !input.autoPageActive && !input.ttsActive;
}

/** Map an ArkUI UTF-16 selection back to the unmodified fragment text. */
export function readerSelectedOriginalText(
  text: string,
  syntheticPrefixLength: number,
  start: number | undefined,
  end: number | undefined,
  windowStart: number = 0,
  windowEnd: number = text.length,
): string | undefined {
  const displayLength = syntheticPrefixLength + text.length;
  const selectionStart = start ?? 0;
  const selectionEnd = end ?? displayLength;
  if (!Number.isInteger(syntheticPrefixLength) || syntheticPrefixLength < 0 ||
    !Number.isInteger(selectionStart) || !Number.isInteger(selectionEnd) ||
    selectionStart < 0 || selectionEnd < selectionStart || selectionEnd > displayLength ||
    !Number.isInteger(windowStart) || !Number.isInteger(windowEnd) ||
    windowStart < 0 || windowEnd < windowStart || windowEnd > text.length) {
    return undefined;
  }
  // A native paragraph may extend before/after the visible page. A native
  // select-all action must not copy invisible pages or synthetic indentation.
  const originalStart = Math.max(windowStart, selectionStart - syntheticPrefixLength);
  const originalEnd = Math.min(windowEnd, Math.max(0, selectionEnd - syntheticPrefixLength));
  if (originalEnd <= originalStart) return '';
  return text.substring(originalStart, originalEnd);
}
