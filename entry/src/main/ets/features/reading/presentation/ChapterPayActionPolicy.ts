export type ChapterPayContentKind = 'text' | 'manga' | 'audio' | undefined;

export interface ChapterPayFacts {
  isVip?: boolean;
  isPay?: boolean;
}

/**
 * Core evaluates a source's chapter.pay() through the normal chapter.content
 * request. The Host must obtain an explicit user decision before dispatching
 * that request when the catalog proves an unpaid VIP chapter.
 */
export function needsChapterPayConfirmation(contentKind: ChapterPayContentKind, facts: ChapterPayFacts | undefined): boolean {
  return (contentKind === 'text' || contentKind === 'manga') &&
    facts?.isVip === true && facts?.isPay !== true;
}

export function chapterPayConfirmationTitle(contentKind: ChapterPayContentKind): string {
  return contentKind === 'manga' ? '确认购买漫画章节' : '确认购买章节';
}

export function chapterPayConfirmationMessage(chapterTitle: string, contentKind: ChapterPayContentKind): string {
  const title = chapterTitle.trim().length > 0 ? `“${chapterTitle.trim()}”` : '本章';
  const kind = contentKind === 'manga' ? '漫画' : '正文';
  return `${title}为未购买的 VIP ${kind}章节。继续阅读将执行书源 payAction，可能产生购买或订阅请求。是否继续？`;
}
