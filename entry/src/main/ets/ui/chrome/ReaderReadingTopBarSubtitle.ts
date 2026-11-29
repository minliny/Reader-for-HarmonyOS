export const READER_TOP_BAR_SOURCE_SEPARATOR: string = ' · ';

export interface ReaderReadingTopBarSubtitleLayout {
  readonly primary: string;
  readonly sourceTail: string;
  readonly showSource: boolean;
}

export type ReaderTopBarTextWidthMeasurer = (text: string) => number | undefined;

interface CodePointSlice {
  readonly prefix: string;
  readonly truncated: boolean;
}

function sliceCodePoints(text: string, maxCount: number): CodePointSlice {
  if (maxCount <= 0) {
    return { prefix: '', truncated: text.length > 0 };
  }
  let count = 0;
  let index = 0;
  while (index < text.length && count < maxCount) {
    const code = text.codePointAt(index);
    const step = code !== undefined && code > 0xffff ? 2 : 1;
    index += step;
    count += 1;
  }
  return {
    prefix: text.slice(0, index),
    truncated: index < text.length,
  };
}

function minReadableSourceTail(source: string): string {
  const sliced = sliceCodePoints(source, 2);
  if (!sliced.truncated) {
    return READER_TOP_BAR_SOURCE_SEPARATOR + source;
  }
  return READER_TOP_BAR_SOURCE_SEPARATOR + sliced.prefix + '…';
}

export function resolveReaderReadingTopBarSubtitle(
  chapterRaw: string,
  sourceRaw: string,
  availableWidthVp: number,
  measureWidthVp: ReaderTopBarTextWidthMeasurer,
): ReaderReadingTopBarSubtitleLayout {
  const chapter = chapterRaw.trim();
  const source = sourceRaw.trim();
  if (chapter.length === 0) {
    return { primary: source, sourceTail: '', showSource: false };
  }
  if (source.length === 0) {
    return { primary: chapter, sourceTail: '', showSource: false };
  }
  if (!Number.isFinite(availableWidthVp) || availableWidthVp <= 0) {
    return { primary: chapter, sourceTail: '', showSource: false };
  }

  const chapterWidth = measureWidthVp(chapter);
  if (chapterWidth === undefined || !Number.isFinite(chapterWidth) || chapterWidth < 0 || chapterWidth > availableWidthVp) {
    return { primary: chapter, sourceTail: '', showSource: false };
  }

  const tail = READER_TOP_BAR_SOURCE_SEPARATOR + source;
  const tailWidth = measureWidthVp(tail);
  if (tailWidth !== undefined && Number.isFinite(tailWidth) && tailWidth >= 0 && chapterWidth + tailWidth <= availableWidthVp) {
    return { primary: chapter, sourceTail: tail, showSource: true };
  }

  const minTail = minReadableSourceTail(source);
  if (minTail !== tail) {
    const minTailWidth = measureWidthVp(minTail);
    if (minTailWidth !== undefined && Number.isFinite(minTailWidth) && minTailWidth >= 0 && chapterWidth + minTailWidth <= availableWidthVp) {
      return { primary: chapter, sourceTail: tail, showSource: true };
    }
  }

  return { primary: chapter, sourceTail: '', showSource: false };
}
