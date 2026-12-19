import type { RemoteReadingFailureKind } from '../../../common/reading/RemoteContentAdmission';
import {
  READING_CATALOG_SOURCE_SWITCH_PENDING,
  type ChapterPublicationFailureCode,
} from '../../../common/reading/RemoteReadingContract.ts';

function storageReasonText(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const normalized = value.trim().toUpperCase();
  if (normalized.length === 0) return undefined;
  if (normalized.includes('SOURCE_SWITCH_PENDING')) return '正在处理换源，请在换源完成后重试。';
  if (normalized.includes('SOURCE_SWITCH_CONFLICT')) return '换源状态发生冲突，请返回换源页面确认后重试。';
  if (normalized.includes('CATALOG_PUBLICATION_CHANGED')) return '目录已更新，请重新打开书籍后重试。';
  if (normalized.includes('READING_PREPARATION_FENCE_REJECTED')) return '阅读准备状态已更新，请重新打开本章后重试。';
  if (normalized.includes('LIBRARY_WRITE_SCOPE_STALE')) return '书库写入范围已变化，请重新打开书籍后重试。';
  return undefined;
}

function recoveryHintText(value: string | undefined, positionVerified: boolean): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0) return undefined;
  const position = positionVerified ? '当前正文处理结果与原阅读位置暂时无法核对，原位置已保留。' :
    '当前正文处理结果与原阅读位置暂时无法核对。';
  if (trimmed === 'reimport_original_with_position_migration') {
    return `${position}请重新导入本地原书以迁移位置，或检查简繁转换和正文替换后重试。`;
  }
  if (trimmed === 'check_processing_settings') {
    return `${position}可在阅读设置中检查简繁转换和正文替换后重试，或切换书源。`;
  }
  return storageReasonText(trimmed);
}

/** Public copy only. The owning operation retains the original diagnostic. */
export function readingFailureHint(code: string, kind?: RemoteReadingFailureKind,
  publicationFailure?: ChapterPublicationFailureCode, recoveryHint?: string, positionVerified: boolean = true): string {
  const normalized = typeof code === 'string' ? code : '';
  const upper = normalized.toUpperCase();
  const hintText = recoveryHintText(recoveryHint, positionVerified);
  if (kind === 'POSITION_CONTEXT_STALE') {
    return hintText ?? '章节内容已变化，原位置暂时无法对应，请重新打开本章。';
  }
  if (publicationFailure === 'SOURCE_SWITCH_POSITION_PROTECTION') {
    return '为保留原书源的阅读进度，暂时无法加载当前书源的正文。你可以换回原书源，或另选书源。';
  }
  if (publicationFailure === 'SQLITE_WRITE_FAILURE' || publicationFailure === 'OTHER_STORAGE_FAILURE') {
    return '本地内容写入失败，请检查存储空间或稍后重试。';
  }
  if (normalized === 'ENOSPC' || normalized === 'NO_SPACE' || normalized === 'MANGA_CACHE_STORAGE_FULL') {
    return '存储空间不足，请清理可重建缓存或释放空间后重试。';
  }
  if (hintText !== undefined) return hintText;
  if (upper.includes('SOURCE_LOGIN_REQUIRED') || upper.includes('SOURCE_LOGIN_CHECK_FAILED')) {
    return '书源需要登录或验证，请完成验证后重试。';
  }
  if (upper.includes('SOURCE_DISABLED') || upper.includes('SOURCE_UNAVAILABLE') ||
    upper.includes('SOURCE_NOT_FOUND')) {
    return '当前书源已停用或删除，且本机没有可读缓存，请切换书源或恢复书源后重试。';
  }
  const httpStatus = /SOURCE_HTTP_FAILED[^0-9]*([1-5][0-9]{2})/i.exec(normalized);
  if (httpStatus !== null) {
    return `书源返回 HTTP ${httpStatus[1]}，请检查网络或书源后重试。`;
  }
  if (upper.includes('CACHEDSESSIONUNAVAILABLE') || upper.includes('CACHE_MISSING') ||
    upper.includes('CHAPTERNOTDOWNLOADED') || upper.includes('REMOTE_TOC_NOT_DOWNLOADED')) {
    return '本机尚未缓存所需内容，请联网后重新打开或下载。';
  }
  if (upper.includes('SOURCEVERSIONCHANGED') || upper.includes('SOURCE_VERSION_CHANGED') ||
    upper.includes('SOURCEVERSIONDRIFT')) {
    return '目录或书源已更新，请重新打开书籍后再试。';
  }
  if (upper.includes('NONTEXTCHAPTER')) {
    return '当前版本暂未接入此类阅读器，书籍和已下载内容仍保留。';
  }
  if (upper.includes('PREPARATION_STALE')) {
    return '阅读准备状态已更新，请重新打开本章后重试。';
  }
  if (upper.includes('RESOURCE_EXHAUSTED')) {
    return '当前资源占用过高，请稍后重试。';
  }
  if (upper.includes('BUSY')) {
    return '阅读服务正忙，请稍后重试。';
  }
  if (upper.includes('TIMEOUT')) {
    return '请求超时，请检查网络后重试。';
  }
  if (normalized === 'SOURCE_SWITCH_PENDING' && kind !== 'SOURCE_SWITCH_PENDING') {
    return '正在处理换源，请在换源完成后重试。';
  }
  const storageFromCode = normalized === 'SOURCE_SWITCH_PENDING' ? undefined : storageReasonText(normalized);
  if (storageFromCode !== undefined) return storageFromCode;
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
    case 'SOURCE_SWITCH_CONFLICT': return '换源状态发生冲突，请返回换源页面确认后重试。';
    case 'CATALOG_PUBLICATION_CHANGED': return '目录已更新，请重新打开书籍后重试。';
    case 'LIBRARY_WRITE_SCOPE_STALE': return '书库写入范围已变化，请重新打开书籍后重试。';
    case 'CACHE_MISSING': return '本机尚未缓存所需内容，请联网后重新打开或下载。';
    case 'SOURCE_VERSION_CHANGED': return '目录或书源已更新，请重新打开书籍后再试。';
    case 'NON_TEXT_CHAPTER': return '当前版本暂未接入此类阅读器，书籍和已下载内容仍保留。';
    case 'PREPARATION_STALE': return '阅读准备状态已更新，请重新打开本章后重试。';
    case 'BUSY': return '阅读服务正忙，请稍后重试。';
    case 'TIMEOUT': return '请求超时，请检查网络后重试。';
    case 'RESOURCE_EXHAUSTED': return '当前资源占用过高，请稍后重试。';
    case 'STORAGE_FAILED': return '本地内容暂时无法读写，请检查存储空间后重试。';
    case 'PAGINATION_FAILED':
    case 'LAYOUT_FAILED':
    case 'RENDER_FAILED': return '本章暂时无法显示，请重试或调整阅读设置。';
    default: return '正文暂时无法加载，请重试；仍失败时可返回后重新打开。';
  }
}
