import text from '@ohos.graphics.text';

// Shared UI font capability: ArkUI Text and graphics.text use the native global FontCollection. A
// registerFont call is only a submission, so it cannot authorize text layout.
// Keep the checked load receipt for each immutable bundled/content-hashed face.
const fontLoads: Map<string, Promise<void>> = new Map();
const loadedFontFamilies: Set<string> = new Set();
const fallbackReadyFontFamilies: Set<string> = new Set();
let collection: text.FontCollection | undefined;
let verifiedFontPackUriResolver: ((family: string) => string | undefined) | undefined;

/** Registers a verified on-demand font pack URI lookup backed by local storage. */
export function registerVerifiedFontPackUriResolver(
  resolver: ((family: string) => string | undefined) | undefined,
): void {
  verifiedFontPackUriResolver = resolver;
}

/** Resolves a verified local file URI for an on-demand font family if registered. */
export function resolveVerifiedFontPackUri(family: string): string | undefined {
  return verifiedFontPackUriResolver?.(family);
}

/** Synchronous observation of a checked native load or verified fallback receipt. */
export function readerFontLoadReady(family: string): boolean {
  return loadedFontFamilies.has(family) || fallbackReadyFontFamilies.has(family);
}

/** Synchronous observation of an actual checked native font load (excluding fallback). */
export function readerFontLoaded(family: string): boolean {
  return loadedFontFamilies.has(family);
}

/** Mark an optional external font family ready to fall back to the system font
 * when the independent sandbox font pack has not been installed yet. */
export function markReaderFontFallbackReady(family: string): void {
  if (!loadedFontFamilies.has(family)) {
    fallbackReadyFontFamilies.add(family);
  }
}

export function loadReaderFontChecked(
  family: string,
  source: Parameters<text.FontCollection['loadFontWithCheck']>[1],
): Promise<void> {
  const existing = fontLoads.get(family);
  if (existing !== undefined) return existing;
  let operation: Promise<void>;
  try {
    if (collection === undefined) collection = text.FontCollection.getGlobalInstance();
    operation = collection.loadFontWithCheck(family, source);
  } catch (error) {
    return Promise.reject(error);
  }
  const receipt = operation.then((): void => {
    loadedFontFamilies.add(family);
    fallbackReadyFontFamilies.delete(family);
  }).catch((error: Error): void => {
    loadedFontFamilies.delete(family);
    fontLoads.delete(family);
    throw error;
  });
  fontLoads.set(family, receipt);
  return receipt;
}
