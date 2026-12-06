import type { RemoteReadingFailureKind } from '../../../common/reading/RemoteContentAdmission';
import { READING_CATALOG_SOURCE_SWITCH_PENDING, type RemoteReadingTocDiagnostic } from '../../../common/reading/RemoteReadingContract.ts';

/** Public copy only. The owning operation retains the original diagnostic. */
export function readingFailureHint(code: string, kind?: RemoteReadingFailureKind,
  publicationFailure?: RemoteReadingTocDiagnostic['chapterPublicationFailure']): string {
  if (publicationFailure === 'SOURCE_SWITCH_POSITION_PROTECTION') {
    return '为保留原书源的阅读进度，暂时无法加载当前书源的正文。你可以换回原书源，或另选书源。';
  }
  if (code === 'ENOSPC' || code === 'NO_SPACE' || code === 'MANGA_CACHE_STORAGE_FULL') {
    return '存储空间不足，请清理可重建缓存或释放空间后重试。';
  }
  switch (kind ?? code) {
    case 'SOURCE_AUTH_REQUIRED': return '书源需要登录或验证，请完成验证后重试。';
    case 'SOURCE_PAYWALL': return '此章节需要书源授权，请检查购买或登录状态。';
    case 'SOURCE_TOC_EMPTY': return '暂未获取到目录，请重试或切换书源。';
    case 'SOURCE_CONTENT_EMPTY': return '暂未获取到本章正文，请重试或切换书源。';
    case 'SOURCE_HTTP_FAILED':
    case 'NETWORK_ENVIRONMENT': return '当前网络无法获取正文，请检查网络连接后重试。';
    case 'SOURCE_PARSE_FAILED': return '书源暂时无法解析本章，请重试或切换书源。';
    case 'SOURCE_UNAVAILABLE': return '当前书源已停用或删除，且本机没有可读缓存，请切换书源或恢复书源后重试。';
    case 'LOCAL_BOOK_UNMATERIALIZED': return '本地书籍内容尚未就绪或原文件缺失，请重新导入原书后重试。';
    case 'POSITION_CONTEXT_STALE': return '章节内容已变化，原位置暂时无法对应，请重新打开本章。';
    case 'SOURCE_SWITCH_PENDING': return READING_CATALOG_SOURCE_SWITCH_PENDING;
    case 'STORAGE_FAILED': return '本地内容暂时无法读写，请检查存储空间后重试。';
    case 'PAGINATION_FAILED':
    case 'LAYOUT_FAILED':
    case 'RENDER_FAILED': return '本章暂时无法显示，请重试或调整阅读设置。';
    default: return '正文暂时无法加载，请重试；仍失败时可返回后重新打开。';
  }
}
