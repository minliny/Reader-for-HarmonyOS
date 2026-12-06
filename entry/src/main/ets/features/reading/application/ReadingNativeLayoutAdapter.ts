import type { LocalReadingChapter } from '../../../common/reading/LocalReadingFlowTypes';
import {
  ReadingLayoutEngine,
  scalarChunkPaginator,
  type ChapterPaginator,
  type ReadingLayoutAdapterPort,
  type ReadingTypographySpec,
  type ReadingViewportSpec,
} from './ReadingLayoutEngine';
import {
  ReaderMeasurementRun,
  type ReaderUnicodeMeasurement,
} from './ReadingMeasurementPipeline';
import {
  collectReadingParagraphUtf16Ranges,
  type ReadingParagraphBoundaryMode,
} from './ReadingParagraphProjection';
import type { ChapterPaginationPage } from './ReadingSessionContractsV2';
import {
  ReadingSurfaceLayoutMap,
  type ReadingSurfaceLine,
  type ReadingSurfaceLineMetric,
} from './ReadingSurfaceLayoutMap';

export interface ReadingNativeParagraphMetrics {
  readonly lines: ReadonlyArray<ReadingSurfaceLineMetric>;
  readonly spanHeight?: (firstLine: number, lastLine: number) => number;
}

export interface ReadingParagraphMeasureRequest {
  readonly text: string;
  readonly paragraphIndex: number;
  readonly startScalar: number;
  readonly endScalar: number;
  readonly isFirstParagraph: boolean;
  readonly viewport: ReadingViewportSpec;
  readonly typography: ReadingTypographySpec;
  readonly boundaryMode: ReadingParagraphBoundaryMode;
}

/** Pure TS measurement port implemented by ArkUI native paragraph shaping (`ReaderNativeParagraph.ets` / `ReaderReadingMeasurementNative.ets`). */
export interface ReadingParagraphMeasurer {
  measureParagraph(request: ReadingParagraphMeasureRequest): ReadingNativeParagraphMetrics | undefined;
  measureTitle?(title: string, viewport: ReadingViewportSpec, typography: ReadingTypographySpec): number;
  readUnicodeProbe?(): ReaderUnicodeMeasurement | undefined;
}

export type ReadingNativeLayoutFallbackReason =
  | 'noMeasurer'
  | 'invalidViewport'
  | 'unicodeProbeUnavailable'
  | 'noParagraphs'
  | 'measurementUnavailable'
  | 'invalidMetrics';

export interface ReadingNativeLayoutAdapterOptions {
  readonly measurer?: ReadingParagraphMeasurer;
  readonly boundaryMode?: ReadingParagraphBoundaryMode;
  readonly titleToBodySpacing?: number;
  readonly fallbackPaginator?: ChapterPaginator;
  readonly onFallback?: (reason: ReadingNativeLayoutFallbackReason, chapterIndex: number) => void;
}

/**
 * Adapts native ArkUI paragraph measurement & `ReadingMeasurementPipeline` UTF-16/scalar
 * validation onto `ReadingLayoutEngine`, falling back explicitly to deterministic
 * character-based pagination when native UI measurement is absent (tests/headless).
 */
export class ReadingNativeLayoutAdapter implements ReadingLayoutAdapterPort {
  private readonly measurer: ReadingParagraphMeasurer | undefined;
  private readonly boundaryMode: ReadingParagraphBoundaryMode;
  private readonly titleToBodySpacing: number;
  private readonly fallbackPaginator: ChapterPaginator;
  private readonly onFallback?: (reason: ReadingNativeLayoutFallbackReason, chapterIndex: number) => void;
  private readonly measurementRun: ReaderMeasurementRun;

  constructor(options?: ReadingNativeLayoutAdapterOptions) {
    this.measurer = options?.measurer;
    this.boundaryMode = options?.boundaryMode ?? 'lineSeparated';
    this.titleToBodySpacing = Math.max(0, options?.titleToBodySpacing ?? 0);
    this.fallbackPaginator = options?.fallbackPaginator ?? scalarChunkPaginator;
    this.onFallback = options?.onFallback;
    this.measurementRun = new ReaderMeasurementRun({
      set: (delayMs: number, callback: () => void): number => setTimeout(callback, delayMs),
      clear: (handle: number): void => clearTimeout(handle),
    });
  }

  toPaginator(): ChapterPaginator {
    return (
      chapter: LocalReadingChapter,
      viewport: ReadingViewportSpec,
      typography: ReadingTypographySpec,
    ): ReadonlyArray<ChapterPaginationPage> => this.paginate(chapter, viewport, typography);
  }

  paginate(
    chapter: LocalReadingChapter,
    viewport: ReadingViewportSpec,
    typography: ReadingTypographySpec,
  ): ReadonlyArray<ChapterPaginationPage> {
    if (chapter.content.length === 0) {
      return [{ pageIndex: 0, startOffset: 0, endOffset: 0, chapterProgress: 0 }];
    }
    if (this.measurer === undefined) {
      return this.useFallback('noMeasurer', chapter, viewport, typography);
    }
    if (!Number.isFinite(viewport.width) || viewport.width <= 0 ||
      !Number.isFinite(viewport.height) || viewport.height <= 0) {
      return this.useFallback('invalidViewport', chapter, viewport, typography);
    }
    if (!this.verifyUnicodeProbe(this.measurer)) {
      return this.useFallback('unicodeProbeUnavailable', chapter, viewport, typography);
    }

    const chapterMap = new ReadingSurfaceLayoutMap(chapter.content);
    const totalScalars = chapterMap.scalarCount();
    if (totalScalars === 0) {
      return [{ pageIndex: 0, startOffset: 0, endOffset: 0, chapterProgress: 0 }];
    }

    const utf16Ranges = collectReadingParagraphUtf16Ranges(chapter.content, this.boundaryMode);
    if (utf16Ranges.length === 0) {
      return this.useFallback('noParagraphs', chapter, viewport, typography);
    }

    const pageCapacity = Math.max(1, viewport.height);
    const rawTitleHeight = this.measurer.measureTitle?.(chapter.chapterTitle, viewport, typography) ?? 0;
    const titleReserved = Number.isFinite(rawTitleHeight) && rawTitleHeight > 0
      ? rawTitleHeight + this.titleToBodySpacing
      : 0;
    const minLineHeight = Math.max(1, typography.fontSize * Math.max(0.5, typography.fontScale) * Math.max(1, typography.lineHeight));
    const firstPageCapacity = Math.max(minLineHeight, pageCapacity - titleReserved);

    const pages: ChapterPaginationPage[] = [];
    let currentPageStart: number | undefined = undefined;
    let currentPageEnd: number = 0;
    let currentPageHeight: number = 0;

    for (let paragraphIndex = 0; paragraphIndex < utf16Ranges.length; paragraphIndex += 1) {
      const range = utf16Ranges[paragraphIndex];
      const paraStartScalar = chapterMap.scalarForUtf16(range.startUtf16);
      const paraEndScalar = chapterMap.scalarForUtf16(range.endUtf16);
      const paraText = chapter.content.substring(range.startUtf16, range.endUtf16);

      const metrics = this.measurer.measureParagraph({
        text: paraText,
        paragraphIndex,
        startScalar: paraStartScalar,
        endScalar: paraEndScalar,
        isFirstParagraph: paragraphIndex === 0,
        viewport,
        typography,
        boundaryMode: this.boundaryMode,
      });
      if (metrics === undefined || metrics.lines.length === 0) {
        return this.useFallback('measurementUnavailable', chapter, viewport, typography);
      }

      let paraLines: ReadingSurfaceLine[];
      try {
        const paraMap = new ReadingSurfaceLayoutMap(paraText);
        paraLines = paraMap.linesFromArkUI([...metrics.lines]);
      } catch (_invalidMetrics) {
        return this.useFallback('invalidMetrics', chapter, viewport, typography);
      }

      let currentParaFirstLine: number | undefined = undefined;
      let currentParaPrevHeight = 0;

      for (let lineIdx = 0; lineIdx < paraLines.length; lineIdx += 1) {
        const line = paraLines[lineIdx];
        const globalStart = paraStartScalar + line.startScalar;
        const globalEnd = paraStartScalar + line.endScalar;
        if (globalEnd <= globalStart) {
          continue;
        }

        let lineHeight: number;
        if (metrics.spanHeight !== undefined) {
          const spanFirst = currentParaFirstLine ?? lineIdx;
          const spanTotal = metrics.spanHeight(spanFirst, lineIdx);
          if (!Number.isFinite(spanTotal) || spanTotal < 0) {
            return this.useFallback('invalidMetrics', chapter, viewport, typography);
          }
          lineHeight = Math.max(0, spanTotal - currentParaPrevHeight);
        } else {
          if (!Number.isFinite(line.height) || line.height < 0) {
            return this.useFallback('invalidMetrics', chapter, viewport, typography);
          }
          lineHeight = line.height;
        }

        const spaceBefore = currentPageStart !== undefined && currentParaFirstLine === undefined
          ? Math.max(0, typography.paragraphSpacing)
          : 0;
        const activeCapacity = pages.length === 0 ? firstPageCapacity : pageCapacity;

        if (currentPageStart !== undefined && currentPageHeight + spaceBefore + lineHeight > activeCapacity) {
          pages.push({
            pageIndex: pages.length,
            startOffset: currentPageStart,
            endOffset: currentPageEnd,
            chapterProgress: currentPageEnd / totalScalars,
          });
          currentPageStart = globalStart;
          currentPageEnd = globalEnd;
          currentParaFirstLine = lineIdx;
          const singleHeight = metrics.spanHeight !== undefined
            ? Math.max(0, metrics.spanHeight(lineIdx, lineIdx))
            : lineHeight;
          currentParaPrevHeight = singleHeight;
          currentPageHeight = singleHeight;
        } else {
          if (currentPageStart === undefined) {
            currentPageStart = globalStart;
          }
          if (currentParaFirstLine === undefined) {
            currentParaFirstLine = lineIdx;
          }
          currentPageEnd = globalEnd;
          currentPageHeight += spaceBefore + lineHeight;
          if (metrics.spanHeight !== undefined) {
            currentParaPrevHeight = metrics.spanHeight(currentParaFirstLine, lineIdx);
          }
        }
      }
    }

    if (currentPageStart !== undefined) {
      pages.push({
        pageIndex: pages.length,
        startOffset: currentPageStart,
        endOffset: currentPageEnd,
        chapterProgress: currentPageEnd / totalScalars,
      });
    }

    if (pages.length === 0) {
      return this.useFallback('noParagraphs', chapter, viewport, typography);
    }
    return pages;
  }

  private verifyUnicodeProbe(measurer: ReadingParagraphMeasurer): boolean {
    if (measurer.readUnicodeProbe === undefined || !this.measurementRun.requiresUnicodeProbe()) {
      return true;
    }
    let failed = false;
    const probe = measurer.readUnicodeProbe();
    if (probe === undefined) {
      return false;
    }
    const ok = this.measurementRun.validateUnicode(
      (): ReaderUnicodeMeasurement => probe,
      (): void => { failed = true; },
      (): void => {},
    );
    return ok && !failed;
  }

  private useFallback(
    reason: ReadingNativeLayoutFallbackReason,
    chapter: LocalReadingChapter,
    viewport: ReadingViewportSpec,
    typography: ReadingTypographySpec,
  ): ReadonlyArray<ChapterPaginationPage> {
    this.onFallback?.(reason, chapter.chapterIndex);
    return this.fallbackPaginator(chapter, viewport, typography);
  }
}

export function createNativeReadingLayoutEngine(
  options?: ReadingNativeLayoutAdapterOptions & { readonly maxEntries?: number },
): ReadingLayoutEngine {
  const adapter = new ReadingNativeLayoutAdapter(options);
  return new ReadingLayoutEngine({
    adapter,
    maxEntries: options?.maxEntries,
  });
}
