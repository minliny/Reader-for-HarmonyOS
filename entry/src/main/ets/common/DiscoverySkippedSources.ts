import type { JsonObject } from '@reader/core-harmony';

/**
 * Core-provided diagnostic for one candidate source skipped during discovery.
 * `sourceId`, `reason` and `category` are preserved verbatim from Core.
 */
export interface DiscoverySkippedSource {
  readonly sourceId: string;
  readonly reason?: string;
  readonly category?: string;
}

/**
 * Decode `skippedSources` without altering Core-provided values. Older Core
 * responses omit the field; missing, null and empty arrays all become [].
 */
export function decodeDiscoverySkippedSources(raw: unknown): DiscoverySkippedSource[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new Error('skippedSources must be an array');
  const skipped: DiscoverySkippedSource[] = [];
  for (const item of raw) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('skippedSources item must be an object');
    }
    const row = item as JsonObject;
    const sourceId = row['sourceId'];
    if (typeof sourceId !== 'string' || sourceId.trim().length === 0) {
      throw new Error('skippedSources sourceId is invalid');
    }
    const reason = row['reason'];
    const category = row['category'];
    if ((reason !== undefined && reason !== null && typeof reason !== 'string') ||
      (category !== undefined && category !== null && typeof category !== 'string')) {
      throw new Error('skippedSources metadata is invalid');
    }
    const entry: { sourceId: string; reason?: string; category?: string } = { sourceId };
    if (typeof reason === 'string') entry.reason = reason;
    if (typeof category === 'string') entry.category = category;
    skipped.push(entry);
  }
  return skipped;
}

/** Safe display copy only; unknown or malformed Core values never leak raw text. */
export function discoverySkippedCategoryLabel(category: string | undefined): string | undefined {
  switch (category) {
    case 'SOURCE_HTTP_FAILED': return '网络或服务异常';
    case 'SOURCE_RULE_FAILED': return '书源规则异常';
    case 'SOURCE_RESPONSE_FORMAT': return '书源响应异常';
    case 'SOURCE_PARSE_FAILED': return '书源解析异常';
    case 'SOURCE_UNAVAILABLE': return '书源不可用';
    case 'SOURCE_DISABLED': return '书源已停用';
    case 'SOURCE_AUTH_REQUIRED': return '需要登录或验证';
    case 'SOURCE_PAYWALL': return '需要授权';
    case 'SOURCE_TOC_EMPTY': return '目录为空';
    case 'SOURCE_CONTENT_EMPTY': return '内容为空';
    case 'SOURCE_ERROR': return '书源异常';
    case 'NETWORK_ENVIRONMENT': return '网络环境异常';
    case 'CANCELLED': return '已取消';
    default: return undefined;
  }
}

/** Safe display copy only; unknown or malformed Core values never leak raw text. */
export function discoverySkippedReasonLabel(reason: string | undefined): string | undefined {
  switch (reason) {
    case 'httpStatus': return '网络或服务异常';
    case 'ruleError': return '书源规则异常';
    case 'networkDown': return '网络环境异常';
    case 'sourceDisabled': return '书源已停用';
    case 'sourceVersionDrift': return '书源配置已变更';
    case 'pageLimit':
    case 'emptyPage':
    case 'pageNotAdvanced':
    case 'invalidPage':
    case 'noNewCandidates':
    case 'noProgress':
    case 'legacyReceipt':
    case 'unverifiedResponse':
      return '未确认更多结果';
    default: return undefined;
  }
}

export function discoverySkippedKindLabel(source: DiscoverySkippedSource): string {
  const categoryLabel = discoverySkippedCategoryLabel(source.category);
  if (categoryLabel !== undefined) return categoryLabel;
  const reasonLabel = discoverySkippedReasonLabel(source.reason);
  if (reasonLabel !== undefined) return reasonLabel;
  return '其他原因';
}

/** Stable, bounded summary for the picker status area; never includes raw error text. */
export function discoverySkippedSummary(skipped: readonly DiscoverySkippedSource[]): string {
  if (skipped.length === 0) return '';
  const labels: string[] = [];
  const counts: number[] = [];
  for (const item of skipped) {
    const label = discoverySkippedKindLabel(item);
    const index = labels.indexOf(label);
    if (index >= 0) counts[index] += 1;
    else {
      labels.push(label);
      counts.push(1);
    }
  }
  const parts: string[] = [];
  for (let index = 0; index < labels.length; index += 1) parts.push(`${labels[index]} ${counts[index]}`);
  return `已跳过 ${skipped.length} 个书源（${parts.join('、')}）`;
}

export function discoverySkippedEmptyTitle(skipped: readonly DiscoverySkippedSource[]): string {
  return skipped.length === 0 ? '暂无可用书源' : `无匹配候选，但有 ${skipped.length} 个书源被跳过`;
}
