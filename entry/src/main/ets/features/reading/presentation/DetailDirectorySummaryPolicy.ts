import { MangaBookPresentation, type MangaBookPosition } from '../../../common/MangaBookPresentation.ts';
import { LOCAL_SOURCE_ID, type LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes.ts';
import { formatReaderPageProgress } from './ReaderPageChromeModel.ts';

const DETAIL_LATEST_CHAPTER_LIMIT = 10;

export interface DetailDirectorySummaryInput {
  toc: LocalReadingTocEntry[];
  manga: boolean;
  currentChapterIndex: number;
  mangaPosition?: MangaBookPosition;
  /** Whole-book Core read progress in basis points (0..10000). */
  readProgress?: number;
  /** Fallback intra-chapter progress ratio (0..1) when Core readProgress is absent. */
  chapterProgress?: number;
}

export interface DetailDirectorySummaryTarget {
  title: string;
  chapterIndex?: number;
  canonicalChapterTitle?: string;
  ordinal?: number;
}

export type DetailDirectoryShortcutKind = 'latest' | 'reading';

export interface DetailDirectorySummaryFacts {
  chapterCount: number;
  chapterCountText: string;
  latest: DetailDirectorySummaryTarget[];
  reading: DetailDirectorySummaryTarget;
  readingLabel: string;
  readingMetaText: string;
  latestOrderText: string;
  percent?: number;
  positionText: string;
  currentChapterIndex?: number;
}

export function detailDirectoryTargetIsCurrent(displayed: DetailDirectorySummaryTarget,
  summary: DetailDirectorySummaryFacts, kind: DetailDirectoryShortcutKind): boolean {
  const targets = kind === 'reading' ? [summary.reading] : summary.latest;
  return targets.some((current: DetailDirectorySummaryTarget): boolean => displayed.chapterIndex === current.chapterIndex &&
    displayed.canonicalChapterTitle === current.canonicalChapterTitle && displayed.title === current.title);
}

function chapterTarget(chapter: LocalReadingTocEntry, ordinal: number, positionTitle?: string): DetailDirectorySummaryTarget {
  return { title: positionTitle?.trim() || chapter.displayTitle?.trim() || chapter.title,
    chapterIndex: chapter.index, canonicalChapterTitle: chapter.title, ordinal };
}

function readableDetailChapters(toc: LocalReadingTocEntry[], manga: boolean): LocalReadingTocEntry[] {
  return toc.filter((entry: LocalReadingTocEntry): boolean =>
    manga ? entry.navigable === true : entry.navigable !== false);
}

export function detailInfoGroupText(inBookshelf: boolean, groupName: string | undefined): string {
  return inBookshelf && groupName !== undefined ? groupName.trim() || '默认书架' : '分组';
}

export function detailInfoCacheText(sourceId: string, toc: LocalReadingTocEntry[], manga: boolean,
  readingEnabled: boolean, catalogBusy: boolean = false): string {
  if (sourceId === LOCAL_SOURCE_ID) {
    if (catalogBusy) return '正在读取目录';
    return readingEnabled ? '本地完整' : '原书不可用';
  }
  const readable = readableDetailChapters(toc, manga);
  const cached = readable.filter((chapter: LocalReadingTocEntry): boolean =>
    chapter.downloadState === 'cached' || chapter.downloadState === 'completed').length;
  if (cached > 0) return `已缓存 ${cached} ${manga ? '话' : '章'}`;
  if (readable.length === 0 || readable.some((chapter: LocalReadingTocEntry): boolean => chapter.downloadState === 'unknown')) {
    return '缓存状态未知';
  }
  return '未离线';
}

export function resolveDetailDirectorySummary(input: DetailDirectorySummaryInput): DetailDirectorySummaryFacts {
  const readable = readableDetailChapters(input.toc, input.manga);
  const unit = input.manga ? '话' : '章';
  const position = input.manga ? input.mangaPosition : undefined;
  const currentIndex = position?.chapterIndex ?? input.currentChapterIndex;
  const currentRank = readable.findIndex((chapter: LocalReadingTocEntry): boolean => chapter.index === currentIndex);
  const current = readable[currentRank];
  const first = readable[0];
  const started = currentIndex >= 0 || position !== undefined;
  let reading: DetailDirectorySummaryTarget = { title: '请在完整目录中定位' };
  if (current !== undefined) reading = chapterTarget(current, currentRank + 1, position?.chapterTitle);
  else if (!started && first !== undefined) reading = chapterTarget(first, 1);
  // Prefer Core whole-book progress, then weighted chapter progress, over equal-weight chapter rank.
  let percent: number | undefined;
  let progressText: string | undefined;
  if (!input.manga && first !== undefined) {
    if (!started) {
      percent = 0;
      progressText = '0%';
    } else if (typeof input.readProgress === 'number' && Number.isFinite(input.readProgress) && input.readProgress >= 0) {
      const clampedPercent = Math.max(0, Math.min(100, input.readProgress / 100));
      percent = Math.floor(clampedPercent);
      progressText = formatReaderPageProgress(clampedPercent);
    } else if (currentRank >= 0) {
      const chapterRatio = typeof input.chapterProgress === 'number' && Number.isFinite(input.chapterProgress)
        ? Math.max(0, Math.min(1, input.chapterProgress))
        : 0;
      const clampedPercent = Math.max(0, Math.min(100, (currentRank + chapterRatio) * 100 / readable.length));
      percent = Math.floor(clampedPercent);
      progressText = formatReaderPageProgress(clampedPercent);
    }
  }
  const positionText = input.manga && position !== undefined ? MangaBookPresentation.label(position) :
    !started ? '未开始阅读' : current === undefined ? '暂无法定位阅读进度' : '';
  const readingMetaText = !input.manga && first !== undefined && progressText !== undefined
    ? (!started ? `第 1 / ${readable.length} ${unit} · 0%`
      : currentRank >= 0 ? `第 ${currentRank + 1} / ${readable.length} ${unit} · ${progressText}`
      : progressText)
    : positionText;
  const latestCount = Math.min(readable.length, DETAIL_LATEST_CHAPTER_LIMIT);
  const latestOrderText = readable.length > latestCount ? `倒序 · 近 ${latestCount} ${unit}` : '倒序';
  return {
    chapterCount: readable.length,
    chapterCountText: `${readable.length} ${unit}`,
    latest: readable.slice(-DETAIL_LATEST_CHAPTER_LIMIT)
      .map((chapter: LocalReadingTocEntry, index: number): DetailDirectorySummaryTarget =>
        chapterTarget(chapter, readable.length - latestCount + index + 1))
      .reverse(),
    reading,
    readingLabel: started ? '正在阅读' : '尚未开始',
    readingMetaText,
    latestOrderText,
    percent,
    positionText,
    currentChapterIndex: current?.index,
  };
}

function rawEnglishCoreError(text: string): boolean {
  return /[A-Za-z]/.test(text) && !/[\u4e00-\u9fff]/.test(text);
}

export function detailChapterEmptyText(loadingMessage: string, readingEnabled: boolean, readingBlockedReason: string): string {
  const loading = loadingMessage.trim();
  const blocked = !readingEnabled ? readingBlockedReason.trim() : '';
  if (loading.length > 0 && !rawEnglishCoreError(loading)) return loading;
  if (blocked.length > 0) return blocked;
  return loading || '暂无章节信息';
}

export function detailLoadingOrBlockedMessage(loadingMessage: string, readingBlockedReason: string): string {
  const loading = loadingMessage.trim();
  const blocked = readingBlockedReason.trim();
  if (blocked.length > 0 && (loading.length === 0 || rawEnglishCoreError(loading))) return blocked;
  return loading || blocked;
}
