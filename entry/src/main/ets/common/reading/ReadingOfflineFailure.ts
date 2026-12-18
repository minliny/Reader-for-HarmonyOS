import { normalizeReadingOfflineMaterializationError } from '@reader/foundation-contracts';
import { diagnosticCodeOf, errorMessageOf, isDomainResolutionFailure, isNetworkEnvironmentFailure } from '../ErrorMessage';

/** Fixed public copy only; the original error remains with its owner. */
export function readingOfflineFailureHint(error: Error): string {
  const text = errorMessageOf(error);
  const failure = normalizeReadingOfflineMaterializationError(error);
  const category = diagnosticCodeOf(text);
  if (text === 'MANGA_DOWNLOAD_PAUSED_RESUME_REQUIRED') return '本话下载已暂停，请在下载管理中选择继续下载';
  if (failure.code === 'cancelled' || category === 'CANCELLED') return '';
  if (failure.code === 'storage_full' || category === 'NO_SPACE' ||
    text === 'MANGA_CACHE_STORAGE_FULL' || text === 'MANGA_CHAPTER_CACHE_CAPACITY' ||
    text === 'ENOSPC' || text.includes('13900025')) return '存储空间不足，请释放空间后重试。';
  if (/SOURCE_LOGIN_REQUIRED|SOURCE_LOGIN_CHECK_FAILED/i.test(text)) {
    return '书源需要登录或验证，请完成验证后重试。';
  }
  if (/SOURCE_DISABLED|SOURCE_UNAVAILABLE|SOURCE_NOT_FOUND/i.test(text) || text.includes('书源已停用或删除')) {
    return '当前书源已停用或删除，请切换书源或恢复书源后重试。';
  }
  const httpStatus = /\bHTTP(?:\s+status)?\s+([1-5][0-9]{2})\b/i.exec(text) ??
    /\bSOURCE_HTTP_FAILED\s*[:：]?\s*([1-5][0-9]{2})\b/i.exec(text) ??
    /\bstatus\s*[:：]?\s*([1-5][0-9]{2})\b/i.exec(text);
  if (httpStatus !== null) return `书源返回 HTTP ${httpStatus[1]}，请稍后重试。`;
  if (text.includes('上次下载尚未取得 Core 完成回执') || /DownloadReceiptPending/i.test(text)) {
    return '上次下载尚未取得完成回执，请稍后重试。';
  }
  if (/SOURCE_SWITCH_PENDING/i.test(text)) return '正在处理换源，请在换源完成后重试。';
  if (/SOURCE_SWITCH_CONFLICT/i.test(text)) return '换源状态发生冲突，请返回换源页面确认后重试。';
  if (/CATALOG_PUBLICATION_CHANGED/i.test(text)) return '目录已更新，请重新打开书籍后重试。';
  if (/READING_PREPARATION_FENCE_REJECTED|PREPARATION_STALE/i.test(text)) return '阅读准备状态已更新，请重新打开本章后重试。';
  if (/LIBRARY_WRITE_SCOPE_STALE/i.test(text)) return '书库写入范围已变化，请重新打开书籍后重试。';
  if (/RESOURCE_EXHAUSTED/i.test(text)) return '当前资源占用过高，请稍后重试。';
  if (/\bBUSY\b/i.test(text)) return '服务正忙，请稍后重试。';
  if (isDomainResolutionFailure(error)) return '当前网络无法解析书源域名，请检查代理或网络连接后重试。';
  if (isNetworkEnvironmentFailure(error) || category === 'NETWORK') return '当前网络无法完成下载，请检查代理或网络连接后重试。';
  if (category === 'TIMEOUT') return '下载请求超时，请稍后重试。';
  return '请稍后重试。';
}
