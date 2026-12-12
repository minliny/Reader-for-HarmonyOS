import { bookIntroText } from '../../../app/library/BookIntroText.ts';

export const DETAIL_SYNOPSIS_COLLAPSED_LINES = 8;
const DETAIL_SYNOPSIS_SHORT_LINES = 2;

export type DetailSynopsisKind = 'hidden' | 'short' | 'regular' | 'long';

export interface DetailSynopsis {
  text: string;
  kind: DetailSynopsisKind;
}

function estimatedLineCount(text: string, columns: number): number {
  let lines = 0;
  for (const paragraph of text.split('\n')) {
    let columnsUsed = 0;
    for (const character of paragraph) {
      // ASCII with the UI font uses around half the advance of a full CJK glyph.
      columnsUsed += character.charCodeAt(0) < 128 ? 0.5 : 1;
    }
    lines += Math.max(1, Math.ceil(columnsUsed / columns));
  }
  return lines;
}

export function resolveDetailSynopsis(intro: string | undefined, measuredLines?: number,
  estimatedColumns: number = 22): DetailSynopsis {
  const text = bookIntroText(intro);
  if (text.length === 0) return { text, kind: 'hidden' };
  const lines = measuredLines ?? estimatedLineCount(text, Math.max(1, estimatedColumns));
  if (lines <= DETAIL_SYNOPSIS_SHORT_LINES) return { text, kind: 'short' };
  return { text, kind: lines <= DETAIL_SYNOPSIS_COLLAPSED_LINES ? 'regular' : 'long' };
}
