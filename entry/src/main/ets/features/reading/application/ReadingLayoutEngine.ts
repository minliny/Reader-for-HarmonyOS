import type { LocalReadingChapter } from '../../../common/reading/LocalReadingFlowTypes';
import type {
  ReadingAppearancePreferencesSnapshot,
  ReadingPreferencesPort,
  ReadingWindowInteractionPort,
  ReadingWindowViewport,
} from './ReadingHostDeps';
import type { ChapterPaginationPage, ChapterPaginationResult } from './ReadingSessionContractsV2';

export interface ReadingTypographySpec {
  readonly fontSize: number;
  readonly lineHeight: number;
  readonly fontScale: number;
  readonly paragraphSpacing: number;
}

export interface ReadingViewportSpec {
  readonly width: number;
  readonly height: number;
}

export function toReadingViewportSpec(viewport: ReadingWindowViewport): ReadingViewportSpec {
  return {
    width: Math.max(0, viewport.width),
    height: Math.max(0, viewport.height - viewport.topInset - viewport.bottomInset),
  };
}

export function toReadingTypographySpec(appearance: ReadingAppearancePreferencesSnapshot): ReadingTypographySpec {
  return {
    fontSize: appearance.fontSize,
    lineHeight: appearance.lineHeight,
    fontScale: appearance.fontScale,
    paragraphSpacing: appearance.paragraphSpacing,
  };
}

export type ChapterPaginator = (
  chapter: LocalReadingChapter,
  viewport: ReadingViewportSpec,
  typography: ReadingTypographySpec,
) => ReadonlyArray<ChapterPaginationPage>;

export interface ReadingLayoutAdapterPort {
  paginate(
    chapter: LocalReadingChapter,
    viewport: ReadingViewportSpec,
    typography: ReadingTypographySpec,
  ): ReadonlyArray<ChapterPaginationPage>;
}

const DEFAULT_CACHE_CAPACITY = 8;

function buildLayoutKey(
  chapter: LocalReadingChapter,
  viewport: ReadingViewportSpec,
  typography: ReadingTypographySpec,
): string {
  return [
    chapter.bookId,
    chapter.chapterIndex,
    chapter.bodyVersion ?? '',
    chapter.processingVersion ?? '',
    viewport.width,
    viewport.height,
    typography.fontSize,
    typography.lineHeight,
    typography.fontScale,
    typography.paragraphSpacing,
  ].join('|');
}

export function scalarChunkPaginator(
  chapter: LocalReadingChapter,
  viewport: ReadingViewportSpec,
  typography: ReadingTypographySpec,
): ReadonlyArray<ChapterPaginationPage> {
  const length = chapter.content.length;
  if (length === 0) {
    return [{ pageIndex: 0, startOffset: 0, endOffset: 0, chapterProgress: 0 }];
  }
  const safeFont = Math.max(10, typography.fontSize * Math.max(0.5, typography.fontScale));
  const safeLineHeight = Math.max(1, typography.lineHeight);
  const charsPerLine = Math.max(12, Math.floor(Math.max(120, viewport.width - 32) / safeFont));
  const linesPerPage = Math.max(6, Math.floor(Math.max(200, viewport.height - 64) / (safeFont * safeLineHeight)));
  const charsPerPage = Math.max(40, charsPerLine * linesPerPage);

  const pages: ChapterPaginationPage[] = [];
  let start = 0;
  let pageIndex = 0;
  while (start < length) {
    const end = Math.min(length, start + charsPerPage);
    pages.push({
      pageIndex,
      startOffset: start,
      endOffset: end,
      chapterProgress: end / length,
    });
    start = end;
    pageIndex += 1;
  }
  return pages;
}

interface CachedPaginationEntry {
  readonly key: string;
  readonly result: ChapterPaginationResult;
}

/**
 * Bounded chapter layout & pagination engine unifying pagination lookup and speech-text extraction.
 */
export class ReadingLayoutEngine {
  private readonly paginator: ChapterPaginator;
  private readonly maxEntries: number;
  private readonly cache: Map<number, CachedPaginationEntry> = new Map();

  constructor(options?: {
    readonly paginator?: ChapterPaginator;
    readonly adapter?: ReadingLayoutAdapterPort;
    readonly maxEntries?: number;
  }) {
    if (options?.adapter !== undefined) {
      const adapter = options.adapter;
      this.paginator = (
        chapter: LocalReadingChapter,
        viewport: ReadingViewportSpec,
        typography: ReadingTypographySpec,
      ): ReadonlyArray<ChapterPaginationPage> => adapter.paginate(chapter, viewport, typography);
    } else {
      this.paginator = options?.paginator ?? scalarChunkPaginator;
    }
    this.maxEntries = Math.max(2, options?.maxEntries ?? DEFAULT_CACHE_CAPACITY);
  }

  paginateChapter(
    chapter: LocalReadingChapter,
    viewport: ReadingViewportSpec,
    typography: ReadingTypographySpec,
  ): ChapterPaginationResult {
    const key = buildLayoutKey(chapter, viewport, typography);
    const existing = this.cache.get(chapter.chapterIndex);
    if (existing !== undefined && existing.key === key) {
      this.cache.delete(chapter.chapterIndex);
      this.cache.set(chapter.chapterIndex, existing);
      return existing.result;
    }

    const pages = this.paginator(chapter, viewport, typography);
    const result: ChapterPaginationResult = {
      chapterIndex: chapter.chapterIndex,
      chapterTitle: chapter.chapterTitle,
      bodyVersion: chapter.bodyVersion,
      processingVersion: chapter.processingVersion,
      content: chapter.content,
      pages,
      totalPages: pages.length,
    };
    this.cache.delete(chapter.chapterIndex);
    this.cache.set(chapter.chapterIndex, { key, result });
    while (this.cache.size > this.maxEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey === undefined) break;
      this.cache.delete(oldestKey);
    }
    return result;
  }

  paginateChapterForHostPorts(
    chapter: LocalReadingChapter,
    windowPort: ReadingWindowInteractionPort,
    preferencesPort: ReadingPreferencesPort,
  ): ChapterPaginationResult {
    return this.paginateChapter(
      chapter,
      toReadingViewportSpec(windowPort.getViewport()),
      toReadingTypographySpec(preferencesPort.getAppearance()),
    );
  }

  getCached(chapterIndex: number): ChapterPaginationResult | undefined {
    return this.cache.get(chapterIndex)?.result;
  }

  getSpeechText(chapterIndex: number): string | undefined {
    return this.cache.get(chapterIndex)?.result.content;
  }

  disposeChapterCache(): void {
    this.cache.clear();
  }
}

export function resolvePageIndexForOffset(
  pagination: ChapterPaginationResult,
  chapterOffset: number,
): number {
  if (pagination.pages.length === 0) return 0;
  let matched = 0;
  for (const page of pagination.pages) {
    if (page.startOffset <= chapterOffset) {
      matched = page.pageIndex;
    } else {
      break;
    }
  }
  return matched;
}
