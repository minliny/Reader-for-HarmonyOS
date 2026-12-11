import { RemoteReadingGatewayError, type CacheChapterStatus } from './RemoteReadingContract';
import { ChapterPayDeclinedError } from './RemoteReadingErrors';

export type ChapterPayContentKind = 'text' | 'manga' | 'audio' | undefined;

export type ChapterPayDecision = (title: string, kind: 'text' | 'manga', current: () => boolean) => Promise<boolean>;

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

export async function authorizeChapterPay(kind: 'text' | 'manga', chapter: ChapterPayFacts,
  title: string, current: () => boolean, decide?: ChapterPayDecision): Promise<boolean> {
  if (!current()) return false;
  if (!needsChapterPayConfirmation(kind, chapter)) return true;
  return decide !== undefined && await decide(title, kind, current) && current();
}

/** Qualify network admission through a current Core row. False allows only a cache read. */
export async function admitChapterPay(
  kind: 'text' | 'manga', read: () => Promise<CacheChapterStatus | undefined>, current: () => boolean,
  allowCached: boolean, decide?: ChapterPayDecision,
): Promise<boolean> {
  const row = await read();
  const changed = (): RemoteReadingGatewayError =>
    new RemoteReadingGatewayError('sourceVersionChanged', '目录章节已更新，请重新打开本章', 'cache.book.status');
  if (!current()) throw changed();
  if (row === undefined || row.navigable === false || !row.url?.trim()) {
    if (allowCached) return false;
    throw changed();
  }
  const facts = { isVip: row.raw['isVip'] === true, isPay: row.raw['isPay'] === true };
  if (!needsChapterPayConfirmation(kind, facts)) return true;
  if (decide === undefined && allowCached) return false;
  if (!await authorizeChapterPay(kind, facts, row.title ?? '', current, decide)) {
    throw kind === 'text' ? new ChapterPayDeclinedError() : new Error('请在阅读器中确认并重新加载本章');
  }
  const latest = await read();
  if (!current() || latest === undefined || latest.navigable === false || latest.url !== row.url ||
    latest.title !== row.title || latest.raw['isVip'] !== row.raw['isVip'] || latest.raw['isPay'] !== row.raw['isPay']) throw changed();
  return true;
}

export function chapterPayConfirmationTitle(contentKind: ChapterPayContentKind): string {
  return contentKind === 'manga' ? '确认购买漫画章节' : '确认购买章节';
}

export function chapterPayConfirmationMessage(chapterTitle: string, contentKind: ChapterPayContentKind): string {
  const title = chapterTitle.trim().length > 0 ? `“${chapterTitle.trim()}”` : '本章';
  const kind = contentKind === 'manga' ? '漫画' : '正文';
  return `${title}为未购买的 VIP ${kind}章节。继续阅读将执行书源 payAction，可能产生购买或订阅请求。是否继续？`;
}
