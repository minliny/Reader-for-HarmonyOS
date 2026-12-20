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
export const COVER_CHANGE_PRESS_FEEDBACK_DELAY_MS = 150;
export const COVER_CHANGE_PRESS_SCALE = 0.97;
export const COVER_CHANGE_APPLY_SPINNER_DELAY_MS = 300;
export const COVER_CHANGE_URL_PREVIEW_DEBOUNCE_MS = 500;
export const COVER_CHANGE_TOAST_BOTTOM_OFFSET_VP = 98;
export const COVER_CHANGE_DECODE_CONCURRENCY_MAX = 3;
export const COVER_CHANGE_DISCOVERY_CONCURRENCY = 8;
export const COVER_CHANGE_SOURCE_TIMEOUT_MS = 10_000;
export const COVER_CHANGE_DEFAULT_SENTINEL_URL = 'reader://default-cover';

export function isDefaultCoverUrl(value?: string): boolean {
  return value !== undefined && value.trim().toLowerCase() === COVER_CHANGE_DEFAULT_SENTINEL_URL;
}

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
  if (isDefaultCoverUrl(customCoverUrl)) {
    return {};
  }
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

export interface CoverSearchBookLike {
  readonly title?: string;
  readonly name?: string;
  readonly author?: string;
  readonly coverUrl?: string;
}

/**
 * Filter `book.search` / `search-book.related` rows for one source into
 * cover candidates: exact case-insensitive title match, non-blank coverUrl,
 * exact author sorted first, deduplicated by coverUrl.
 */
export function extractCoverCandidatesFromSearchBooks(
  books: ReadonlyArray<CoverSearchBookLike>,
  sourceId: string,
  sourceName: string,
  needsDecode: boolean,
  targetTitle: string,
  targetAuthor?: string,
): CoverCandidateView[] {
  const titleNeedle = targetTitle.trim().toLowerCase();
  if (titleNeedle.length === 0 || sourceId.trim().length === 0) return [];
  const authorNeedle = (targetAuthor ?? '').trim().toLowerCase();
  const matched: Array<{ exactAuthor: boolean; candidate: CoverCandidateView }> = [];
  for (let i = 0; i < books.length; i += 1) {
    const book = books[i];
    const coverUrl = nonBlank(book.coverUrl);
    if (coverUrl === undefined) continue;
    const rawTitle = nonBlank(book.title) ?? nonBlank(book.name) ?? '';
    if (rawTitle.toLowerCase() !== titleNeedle) continue;
    const author = nonBlank(book.author);
    const exactAuthor = authorNeedle.length > 0 && author !== undefined && author.toLowerCase() === authorNeedle;
    matched.push({
      exactAuthor,
      candidate: {
        sourceId,
        sourceName: nonBlank(sourceName) ?? sourceId,
        coverUrl,
        bookName: rawTitle,
        author,
        needsDecode,
      },
    });
  }
  matched.sort((a, b): number => Number(b.exactAuthor) - Number(a.exactAuthor));
  const seen = new Set<string>();
  const output: CoverCandidateView[] = [];
  for (let i = 0; i < matched.length; i += 1) {
    const candidate = matched[i].candidate;
    if (seen.has(candidate.coverUrl)) continue;
    seen.add(candidate.coverUrl);
    output.push(candidate);
  }
  return output;
}
