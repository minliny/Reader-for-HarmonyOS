export interface ReaderControlBookmarkPosition {
  /** Position in canonical reading order, independent of visible sort or filters. */
  chapterOrdinal: number;
  chapterOffset: number;
}

function validOrdinal(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

/**
 * Compare chapter distance first, then reading order (chapter, scalar offset).
 * Equal anchors keep the first existing row; creation time is never consulted.
 */
export function readerControlNearestBookmarkRow(
  rows: ReaderControlBookmarkPosition[],
  currentChapterOrdinal: number,
): number | undefined {
  if (!validOrdinal(currentChapterOrdinal)) return undefined;
  let selectedIndex: number | undefined = undefined;
  let selectedDistance = Number.POSITIVE_INFINITY;
  let selectedChapter = Number.POSITIVE_INFINITY;
  let selectedOffset = Number.POSITIVE_INFINITY;
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    if (!validOrdinal(row.chapterOrdinal) || !validOrdinal(row.chapterOffset)) continue;
    const distance = Math.abs(row.chapterOrdinal - currentChapterOrdinal);
    if (distance < selectedDistance ||
      (distance === selectedDistance && row.chapterOrdinal < selectedChapter) ||
      (distance === selectedDistance && row.chapterOrdinal === selectedChapter &&
        row.chapterOffset < selectedOffset)) {
      selectedIndex = index;
      selectedDistance = distance;
      selectedChapter = row.chapterOrdinal;
      selectedOffset = row.chapterOffset;
    }
  }
  return selectedIndex;
}
