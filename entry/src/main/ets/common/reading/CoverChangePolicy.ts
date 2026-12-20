export const COVER_CHANGE_MIN_COLUMNS = 2;
export const COVER_CHANGE_MAX_COLUMNS = 6;
export const COVER_CHANGE_COLUMN_GAP_VP = 12;
export const COVER_CHANGE_ROW_GAP_VP = 14;
export const COVER_CHANGE_COLUMN_DENOMINATOR = 104;
export const COVER_CHANGE_ASPECT_WIDTH = 5;
export const COVER_CHANGE_ASPECT_HEIGHT = 7;
export const COVER_CHANGE_RADIUS_VP = 6;
export const COVER_CHANGE_LONG_PRESS_MS = 500;
export const COVER_CHANGE_CANCEL_DRAG_VP = 10;
export const COVER_CHANGE_PRESS_SCALE = 0.96;
export const COVER_CHANGE_APPLY_SPINNER_DELAY_MS = 300;
export const COVER_CHANGE_URL_PREVIEW_DEBOUNCE_MS = 500;
export const COVER_CHANGE_TOAST_BOTTOM_OFFSET_VP = 98;
export const COVER_CHANGE_DECODE_CONCURRENCY_MAX = 3;

export interface CoverCandidateView {
  readonly sourceId: string;
  readonly sourceName: string;
  readonly coverUrl: string;
  readonly bookName: string;
  readonly author?: string;
  readonly needsDecode: boolean;
}

export interface EffectiveCoverPair {
  readonly effectiveCoverUrl?: string;
  readonly effectiveCoverSourceId?: string;
}

/** Single client-side helper matching Core's `derive_effective_cover` rule. */
export function resolveEffectiveCover(
  bookSourceId: string,
  coverUrl?: string,
  customCoverUrl?: string,
  customCoverSourceId?: string,
  coreEffectiveCoverUrl?: string,
  coreEffectiveCoverSourceId?: string,
): EffectiveCoverPair {
  const coreEff = nonBlank(coreEffectiveCoverUrl);
  if (coreEff !== undefined) {
    return {
      effectiveCoverUrl: coreEff,
      effectiveCoverSourceId: nonBlank(coreEffectiveCoverSourceId),
    };
  }
  const custom = nonBlank(customCoverUrl);
  if (custom !== undefined) {
    return {
      effectiveCoverUrl: custom,
      effectiveCoverSourceId: nonBlank(customCoverSourceId),
    };
  }
  const orig = nonBlank(coverUrl);
  if (orig !== undefined) {
    const src = nonBlank(bookSourceId);
    return {
      effectiveCoverUrl: orig,
      effectiveCoverSourceId: src,
    };
  }
  return {};
}

export function nonBlank(value: string | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/** Grid formula from cover-change.visual.json: clamp(floor((contentWidth / fontScale + 12) / 104), 2, 6). */
export function resolveCoverGridColumns(contentWidthVp: number, fontScale: number): number {
  const safeScale = Number.isFinite(fontScale) && fontScale > 0 ? fontScale : 1;
  const safeWidth = Number.isFinite(contentWidthVp) && contentWidthVp > 0 ? contentWidthVp : 0;
  const raw = Math.floor((safeWidth / safeScale + COVER_CHANGE_COLUMN_GAP_VP) / COVER_CHANGE_COLUMN_DENOMINATOR);
  return Math.max(COVER_CHANGE_MIN_COLUMNS, Math.min(COVER_CHANGE_MAX_COLUMNS, raw));
}

export function resolveCoverCardWidth(contentWidthVp: number, columns: number): number {
  const safeCols = Math.max(1, Math.floor(columns));
  const usable = Math.max(0, contentWidthVp - COVER_CHANGE_COLUMN_GAP_VP * (safeCols - 1));
  return usable / safeCols;
}

export function resolveCoverCardHeight(cardWidthVp: number): number {
  return (Math.max(0, cardWidthVp) * COVER_CHANGE_ASPECT_HEIGHT) / COVER_CHANGE_ASPECT_WIDTH;
}

export function validateCoverImageUrl(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || /\s/.test(trimmed)) return undefined;
  const lower = trimmed.toLowerCase();
  let rest: string | undefined;
  if (lower.startsWith('https://')) rest = trimmed.slice('https://'.length);
  else if (lower.startsWith('http://')) rest = trimmed.slice('http://'.length);
  else return undefined;
  const authority = rest.split(/[/?#]/)[0] ?? '';
  if (authority.length === 0) return undefined;
  return trimmed;
}

export function mergeCoverCandidates(
  existing: CoverCandidateView[],
  incoming: CoverCandidateView[],
): CoverCandidateView[] {
  if (incoming.length === 0) return existing;
  const seen = new Set<string>(existing.map((c: CoverCandidateView): string => c.coverUrl));
  const next = existing.slice();
  for (const item of incoming) {
    const url = nonBlank(item.coverUrl);
    if (url === undefined || seen.has(url)) continue;
    seen.add(url);
    next.push({ ...item, coverUrl: url });
  }
  return next;
}

export function exceedsCoverLongPressCancelDrag(dxVp: number, dyVp: number): boolean {
  return Math.hypot(dxVp, dyVp) > COVER_CHANGE_CANCEL_DRAG_VP;
}
