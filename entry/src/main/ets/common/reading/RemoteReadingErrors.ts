import { RemoteReadingGatewayError } from './RemoteReadingContract';
import type { RemoteReadingSession } from './ReadingFlowTypes';
import type { RemoteReadingPositionContext } from './RemoteReadingPositionMigration';

/** A rejected cached body is retained with its positions until the user
 * explicitly refreshes this chapter. Age alone never makes it unreadable. */
export class RemoteChapterCacheRefreshError extends RemoteReadingGatewayError {
  readonly session: RemoteReadingSession;
  readonly chapterIndex: number;
  readonly positionContext?: RemoteReadingPositionContext;
  readonly refreshPreserved: boolean;
  constructor(session: RemoteReadingSession, chapterIndex: number,
    positionContext: RemoteReadingPositionContext | undefined, refreshPreserved: boolean) {
    super('cacheDerivedCorrupt', refreshPreserved ?
      '未能在保留阅读位置和书签的情况下更新正文，原缓存和位置已保留。' :
      '本章缓存未通过正文检查。请刷新本章重新验证；原缓存和阅读位置会受到保护。', 'chapter.content');
    this.name = 'RemoteChapterCacheRefreshError';
    this.session = session;
    this.chapterIndex = chapterIndex;
    this.positionContext = positionContext;
    this.refreshPreserved = refreshPreserved;
  }
}

export class ChapterPayDeclinedError extends RemoteReadingGatewayError {
  constructor() {
    super('cancelled', '已取消购买章节', 'chapter.content');
    this.name = 'ChapterPayDeclinedError';
  }
}
