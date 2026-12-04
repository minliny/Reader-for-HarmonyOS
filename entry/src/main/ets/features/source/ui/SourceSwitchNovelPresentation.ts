import type { SourceSwitchCandidate } from '../../../common/SourceSwitchContracts';
import { SOURCE_SWITCH_VISUAL as visual } from '../../../ui/patterns/SourceSwitchVisual.ts';
import { bookSearchDuration as sourceSwitchSearchLatency } from '../../../app/library/BookSearchTiming.ts';
import { readerCompactSearchHeight } from '../../../ui/foundation/ReaderSearchControlGeometry';

export function sourceSwitchNovelFilterRowHeight(fontScale: number): number {
  return readerCompactSearchHeight(32, visual.discoveryActionLineHeight, fontScale);
}

export function sourceSwitchNovelToolbarHeight(fontScale: number): number {
  const scale = sourceSwitchNovelScale(fontScale);
  return Math.max(36, Math.ceil(Math.max(visual.discoveryStatusLineHeight, visual.discoveryActionLineHeight) * scale + 12));
}

export function sourceSwitchNovelFilterHeight(fontScale: number, _sweepProgressVisible: boolean): number {
  return sourceSwitchNovelToolbarHeight(fontScale) + 2;
}

export function sourceSwitchNovelChapter(candidate: SourceSwitchCandidate): string {
  return candidate.latestChapterTitle?.trim() || '暂无最新章节';
}
export function sourceSwitchNovelLatency(candidate: SourceSwitchCandidate, allowCachedLatency: boolean = false): string {
  const latency = sourceSwitchSearchLatency(candidate, allowCachedLatency);
  return latency === undefined ? '—' : `${Math.round(latency)} ms`;
}
function sourceSwitchNovelScale(fontScale: number): number {
  return Number.isFinite(fontScale) && fontScale > 0 ? fontScale : 1;
}
export function sourceSwitchNovelDrawerHeight(height: number, safeTop: number, side: boolean = false): number {
  const available = Number.isFinite(height) ? Math.max(0, height) : 0;
  const top = Number.isFinite(safeTop) ? Math.max(0, safeTop) : 0;
  return side ? available : Math.max(0, Math.min(available - top, available * .82));
}

export function sourceSwitchCandidateMatches(candidate: SourceSwitchCandidate, query: string): boolean {
  const needle = query.trim().toLowerCase();
  return needle.length === 0 || (candidate.sourceName || candidate.sourceId).toLowerCase().includes(needle) ||
    (candidate.latestChapterTitle ?? '').toLowerCase().includes(needle);
}

/** Recognize a chapter number only when it is marked as a chapter. A date or
 * bare number inside prose does not give the candidate a fabricated rank. */
function sourceSwitchChapterOrdinal(title: string): number {
  const match = /(?:第\s*)?([0-9]+|[零〇一二两兩三四五六七八九十百千万萬]+)\s*[章话話回节節]/u.exec(title.normalize('NFKC'));
  if (match === null) return 0;
  const numeric = Number(match[1]);
  if (/^[0-9]+$/.test(match[1])) return Number.isSafeInteger(numeric) ? numeric : 0;
  const chinese = match[1].replace(/[〇]/g, '零').replace(/[两兩]/g, '二').replace(/萬/g, '万');
  let total = 0, section = 0, pending = 0;
  for (const symbol of chinese) {
    const digit = '零一二三四五六七八九'.indexOf(symbol);
    if (digit >= 0) pending = pending * 10 + digit;
    else if (symbol === '万') { total += (section + pending || 1) * 10000; section = 0; pending = 0; }
    else { section += (pending || 1) * (symbol === '千' ? 1000 : symbol === '百' ? 100 : 10); pending = 0; }
  }
  return Number.isSafeInteger(total + section + pending) ? total + section + pending : 0;
}

function compareLatency(left: SourceSwitchCandidate, right: SourceSwitchCandidate, allowCachedLatency: boolean): number {
  const a = sourceSwitchSearchLatency(left, allowCachedLatency);
  const b = sourceSwitchSearchLatency(right, allowCachedLatency);
  if (a === undefined) return b === undefined ? 0 : 1;
  return b === undefined ? -1 : a - b;
}

/** "延迟优先": measured search latency ascending; unmeasured rows keep provider order at the end. */
export function sourceSwitchOrderByLatency(candidates: SourceSwitchCandidate[], allowCachedLatency: boolean = false): SourceSwitchCandidate[] {
  return candidates.slice().sort((left, right) => compareLatency(left, right, allowCachedLatency));
}

/** "最新章优先": highest marked chapter first; equal chapters fall back to the faster source. */
export function sourceSwitchOrderByChapter(candidates: SourceSwitchCandidate[], allowCachedLatency: boolean = false): SourceSwitchCandidate[] {
  return candidates.map((candidate: SourceSwitchCandidate, index: number) => ({ candidate, index,
    ordinal: sourceSwitchChapterOrdinal(candidate.latestChapterTitle ?? '') }))
    .sort((left, right) => right.ordinal - left.ordinal || compareLatency(left.candidate, right.candidate, allowCachedLatency) ||
      left.index - right.index).map(item => item.candidate);
}
export function sourceSwitchNovelRowHeight(fontScale: number): number {
  return visual.rowHeight * sourceSwitchNovelScale(fontScale);
}
export function sourceSwitchNovelBookHeight(fontScale: number): number {
  const scale = sourceSwitchNovelScale(fontScale);
  return scale === 1 ? visual.bookHeight : Math.max(visual.bookHeight,
    visual.bookPaddingY * 2 + (visual.bookTitleLineHeight + visual.authorLineHeight + visual.metadataLineHeight + 6) * scale +
    sourceSwitchNovelFilterRowHeight(scale) + 8);
}
