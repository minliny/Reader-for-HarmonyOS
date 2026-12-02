/** Extracts bounded, deduplicated URIs from single-file or multi-file viewData Wants. */
export function extractSystemFileOpenUris(
  uri: string | undefined,
  parameters?: Record<string, Object> | undefined,
  maxUris: number = 10,
): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  const add = (candidate: unknown): void => {
    if (result.length >= maxUris || typeof candidate !== 'string') return;
    const trimmed = candidate.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) return;
    seen.add(trimmed);
    result.push(trimmed);
  };
  add(uri);
  const stream = parameters?.['ability.params.stream'];
  if (Array.isArray(stream)) {
    for (const item of stream) add(item);
  }
  const uriList = parameters?.['ohos.aafwk.param.uriList'];
  if (Array.isArray(uriList)) {
    for (const item of uriList) add(item);
  }
  return result;
}
