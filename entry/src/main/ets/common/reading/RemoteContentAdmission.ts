import type { JsonObject } from '@reader/core-harmony';
import type {
  RemoteReadingCommand,
  RemoteReadingErrorCode,
  RemoteReadingFailureCategory,
} from './RemoteReadingContract';
import { RemoteReadingGatewayError } from './RemoteReadingContract';
import { errorMessageOf } from '../ErrorMessage';

/**
 * Stable failure taxonomy for the whole remote reading chain. Only the six
 * SOURCE_* kinds describe a book-source defect and may offer a source switch;
 * PAGINATION/LAYOUT/RENDER/STORAGE failures are client-side and must surface
 * their own error instead of offering a source change.
 */
export type RemoteReadingFailureKind =
  | 'SOURCE_HTTP_FAILED'
  | 'SOURCE_PARSE_FAILED'
  | 'SOURCE_TOC_EMPTY'
  | 'SOURCE_CONTENT_EMPTY'
  | 'SOURCE_PAYWALL'
  | 'SOURCE_AUTH_REQUIRED'
  | 'SOURCE_UNAVAILABLE'
  | 'LOCAL_BOOK_UNMATERIALIZED'
  | 'PAGINATION_FAILED'
  | 'LAYOUT_FAILED'
  | 'RENDER_FAILED'
  | 'STORAGE_FAILED'
  | 'POSITION_CONTEXT_STALE'
  | 'SOURCE_SWITCH_PENDING'
  | 'NETWORK_ENVIRONMENT'
  | 'CACHE_MISSING'
  | 'SOURCE_VERSION_CHANGED'
  | 'NON_TEXT_CHAPTER'
  | 'PREPARATION_STALE'
  | 'BUSY'
  | 'TIMEOUT'
  | 'RESOURCE_EXHAUSTED'
  | 'SOURCE_SWITCH_CONFLICT'
  | 'CATALOG_PUBLICATION_CHANGED'
  | 'LIBRARY_WRITE_SCOPE_STALE';

const SOURCE_FAILURE_KINDS: RemoteReadingFailureKind[] = [
  'SOURCE_HTTP_FAILED',
  'SOURCE_PARSE_FAILED',
  'SOURCE_TOC_EMPTY',
  'SOURCE_CONTENT_EMPTY',
  'SOURCE_PAYWALL',
  'SOURCE_AUTH_REQUIRED',
  'SOURCE_UNAVAILABLE',
];

/** Only source defects may offer the user-confirmed source switch. */
export function isRemoteSourceFailureKind(kind: RemoteReadingFailureKind): boolean {
  return SOURCE_FAILURE_KINDS.indexOf(kind) >= 0;
}

/**
 * A typed source-chain failure carrying its stable taxonomy kind. Extends
 * RemoteReadingGatewayError so classifyRemoteReadingCommandFailure passes it
 * through untouched instead of re-labeling it as commandFailed.
 */
function sourceErrorMapping(kind: RemoteReadingFailureKind): [RemoteReadingErrorCode, RemoteReadingFailureCategory] {
  switch (kind) {
    case 'SOURCE_CONTENT_EMPTY': return ['invalidResponse', 'SOURCE_CONTENT_EMPTY'];
    case 'SOURCE_TOC_EMPTY': return ['emptyToc', 'SOURCE_TOC_EMPTY'];
    case 'SOURCE_PARSE_FAILED': return ['invalidResponse', 'SOURCE_RULE_FAILED'];
    case 'LOCAL_BOOK_UNMATERIALIZED': return ['invalidInput', 'LOCAL_BOOK_UNMATERIALIZED'];
    case 'SOURCE_UNAVAILABLE': return ['commandFailed', 'SOURCE_UNAVAILABLE'];
    case 'SOURCE_AUTH_REQUIRED': return ['commandFailed', 'SOURCE_AUTH_REQUIRED'];
    case 'SOURCE_PAYWALL': return ['commandFailed', 'SOURCE_PAYWALL'];
    case 'STORAGE_FAILED': return ['storageFailure', 'STORAGE_FAILURE'];
    case 'POSITION_CONTEXT_STALE': return ['positionContextStale', 'POSITION_CONTEXT_STALE'];
    case 'SOURCE_SWITCH_PENDING': return ['sourceSwitchPending', 'SOURCE_SWITCH_PENDING'];
    case 'SOURCE_SWITCH_CONFLICT': return ['sourceSwitchPending', 'SOURCE_SWITCH_PENDING'];
    case 'CATALOG_PUBLICATION_CHANGED': return ['sourceVersionChanged', 'SOURCE_VERSION_CHANGED'];
    case 'LIBRARY_WRITE_SCOPE_STALE': return ['commandFailed', 'SOURCE_RESPONSE_FORMAT'];
    case 'NETWORK_ENVIRONMENT': return ['networkEnvironment', 'NETWORK_ENVIRONMENT'];
    case 'CACHE_MISSING': return ['cachedSessionUnavailable', 'CACHE_MISSING'];
    case 'SOURCE_VERSION_CHANGED': return ['sourceVersionChanged', 'SOURCE_VERSION_CHANGED'];
    case 'NON_TEXT_CHAPTER': return ['nonTextChapter', 'SOURCE_RESPONSE_FORMAT'];
    case 'PREPARATION_STALE': return ['commandFailed', 'SOURCE_RESPONSE_FORMAT'];
    case 'BUSY':
    case 'TIMEOUT':
    case 'RESOURCE_EXHAUSTED':
      return ['commandFailed', 'SOURCE_RESPONSE_FORMAT'];
    case 'PAGINATION_FAILED':
    case 'LAYOUT_FAILED':
    case 'RENDER_FAILED':
      return ['invalidResponse', 'SOURCE_RESPONSE_FORMAT'];
    case 'SOURCE_HTTP_FAILED':
    default:
      return ['commandFailed', 'SOURCE_HTTP_FAILED'];
  }
}

export class RemoteReadingSourceError extends RemoteReadingGatewayError {
  readonly kind: RemoteReadingFailureKind;

  constructor(kind: RemoteReadingFailureKind, message: string, command?: RemoteReadingCommand) {
    const mapped = sourceErrorMapping(kind);
    super(mapped[0], message, command, undefined, undefined, undefined, mapped[1]);
    this.name = 'RemoteReadingSourceError';
    this.kind = kind;
  }
}

/**
 * Detail-page readiness verdicts. `verifying` is the caller-owned state before
 * and while admission runs; the remaining verdicts are terminal outcomes.
 */
export type RemoteContentVerdict =
  | 'verifying'
  | 'readable'
  | 'contentUnavailable'
  | 'authRequired'
  | 'paywalled'
  | 'networkFailed'
  | 'parseFailed';

export interface ChapterBodyReadableVerdict {
  kind: 'readable';
}

export interface ChapterBodyRejectedVerdict {
  kind: RemoteReadingFailureKind;
  reason: string;
}

export type ChapterBodyVerdict =
  | ChapterBodyReadableVerdict
  | ChapterBodyRejectedVerdict;

const MIN_READABLE_BODY_LENGTH = 6;
/** Keep short banner matching separate from whole-page notice recognition. */
const BANNER_SCAN_LIMIT = 300;

const AUTH_BANNER_MARKERS: string[] = [
  '请登录', '请先登录', '登录后即可', '登录后才能', '未登录',
  'login required', 'please log in', 'please sign in',
];

const CAPTCHA_BANNER_MARKERS: string[] = [
  '验证码', '人机验证', '安全验证', '访问过于频繁', '访问频率过高', '访问受限',
  '请求过于频繁', '操作过于频繁', '请输入验证码', 'captcha', 'just a moment', 'checking your browser',
  'verify you are', 'are you a human', 'access denied', 'too many requests',
];

const PAYWALL_BANNER_MARKERS: string[] = [
  '开通会员', '本章未解锁', '付费章节', 'vip章节', 'vip专享', '订阅本章节',
  '请购买', '解锁本章', '需要付费', '付费阅读', '自动订阅',
];

const PLACEHOLDER_BANNER_MARKERS: string[] = [
  '章节内容正在加载', '内容加载中', '正在加载中', '加载失败', '章节加载失败',
  '章节不存在', '内容不存在', '暂无内容', '正文加载失败', '本章内容缺失',
  '内容获取失败', '章节内容获取失败', '获取失败，请稍后重试', '请刷新页面', '刷新重试',
  '请开启javascript', '请启用javascript', 'enable javascript',
  '页面不存在', '网页不存在', '页面找不到', '章节已被删除', '内容已被删除',
  '内容被屏蔽', '章节已被屏蔽', '本书已下架', '章节已下架',
  '系统繁忙', '服务器繁忙', '网络异常', '请稍后重试', '请稍后再试',
];

/** Single-line crawler/error notices must not pass as a short chapter body. */
const SINGLE_LINE_HTTP_ERROR = /^(?:http\s*)?(?:400|401|403|404|408|429|500|502|503|504)(?:\s|$|[:：-])/i;
const SINGLE_LINE_ENGLISH_ERROR = /\b(?:not found|forbidden|bad gateway|service unavailable|internal server error|too many requests|access denied)\b/i;
const SINGLE_LINE_PLACEHOLDER_ERROR = /(?:页面不存在|网页不存在|页面找不到|内容不存在|章节不存在|章节已被删除|内容已被删除|已被屏蔽|已下架|请刷新(?:页面|重试)|请稍后(?:重试|再试)|获取失败|加载失败|系统繁忙|服务器繁忙|访问受限|访问过于频繁|访问频率过高|请求过于频繁)/;

function containsAny(text: string, markers: string[]): boolean {
  return markers.some((marker: string): boolean => text.includes(marker));
}

const HTML_LOGIN_MARKERS: string[] = [
  '登录', 'login', 'log in', 'sign in', 'password', '用户名', 'username',
];

/** A long access page must consist of notice clauses, not merely mention a
 * login/VIP word somewhere in a chapter. Reuse the existing banner families;
 * mixed narrative and quoted dialogue deliberately do not meet this rule. */
function consistsOfAccessNoticeClauses(text: string): boolean {
  const clauses = text.toLowerCase().split(/[。！？.!?\r\n]+/).map((part: string): string => part.trim())
    .filter((part: string): boolean => part.length > 0);
  const prefixes = AUTH_BANNER_MARKERS.concat(CAPTCHA_BANNER_MARKERS, PAYWALL_BANNER_MARKERS,
    PLACEHOLDER_BANNER_MARKERS, ['安全检查']);
  return clauses.length > 1 && clauses.every((clause: string): boolean =>
    clause.length <= BANNER_SCAN_LIMIT && prefixes.some((prefix: string): boolean => clause.startsWith(prefix)));
}

/**
 * Content heuristic for a decoded chapter body. Paywall/placeholder/login
 * pages and crawler interstitials are never admitted as readable content.
 * Run against the final projected text (after image substitution).
 */
export function classifyChapterBody(content: string, hasImages: boolean = false): ChapterBodyVerdict {
  const trimmed = content.trim();
  const lower = trimmed.toLowerCase();
  if (containsAny(lower.slice(0, 200), ['<!doctype html', '<html'])) {
    if (containsAny(lower, HTML_LOGIN_MARKERS)) {
      return { kind: 'SOURCE_AUTH_REQUIRED', reason: 'source returned a login page' };
    }
    return { kind: 'SOURCE_PARSE_FAILED', reason: 'source returned an HTML page instead of chapter text' };
  }
  // Match the complete observed API diagnostic, never a keyword substring in
  // novel prose or arbitrary JSON-looking/literal source text.
  if (trimmed.replace(/[。.!！]+$/, '') === '请求参数错误，请稍后重试') {
    return { kind: 'SOURCE_PARSE_FAILED', reason: 'source returned an API request error' };
  }
  // A single-line HTTP/crawler/error notice is never a short chapter body.
  if (trimmed.length <= BANNER_SCAN_LIMIT && !/[\r\n]/.test(trimmed)) {
    const antiCrawl = /(?:^|[^0-9])(?:401|403|429)(?:[^0-9]|$)|forbidden|access denied|too many requests|访问受限|访问过于频繁|访问频率过高|请求过于频繁/i;
    if (SINGLE_LINE_HTTP_ERROR.test(trimmed) || SINGLE_LINE_ENGLISH_ERROR.test(trimmed)) {
      if (antiCrawl.test(trimmed)) {
        return { kind: 'SOURCE_AUTH_REQUIRED', reason: 'source returned a single-line anti-crawler or access error' };
      }
      return { kind: 'SOURCE_CONTENT_EMPTY', reason: 'source returned a single-line error placeholder' };
    }
    if (SINGLE_LINE_PLACEHOLDER_ERROR.test(trimmed)) {
      if (antiCrawl.test(trimmed)) {
        return { kind: 'SOURCE_AUTH_REQUIRED', reason: 'source returned a single-line anti-crawler notice' };
      }
      return { kind: 'SOURCE_CONTENT_EMPTY', reason: 'source returned a single-line error placeholder' };
    }
  }
  if (trimmed.length > BANNER_SCAN_LIMIT && !consistsOfAccessNoticeClauses(trimmed)) {
    return { kind: 'readable' };
  }
  if (containsAny(lower, AUTH_BANNER_MARKERS)) {
    return { kind: 'SOURCE_AUTH_REQUIRED', reason: 'chapter body asks the reader to log in' };
  }
  if (containsAny(lower, CAPTCHA_BANNER_MARKERS)) {
    return { kind: 'SOURCE_AUTH_REQUIRED', reason: 'source returned a captcha or anti-crawler page' };
  }
  if (containsAny(lower, PAYWALL_BANNER_MARKERS)) {
    return { kind: 'SOURCE_PAYWALL', reason: 'chapter body is a purchase placeholder' };
  }
  if (containsAny(lower, PLACEHOLDER_BANNER_MARKERS)) {
    return { kind: 'SOURCE_CONTENT_EMPTY', reason: 'chapter body is a loading placeholder' };
  }
  if (!hasImages && trimmed.length < MIN_READABLE_BODY_LENGTH) {
    return { kind: 'SOURCE_CONTENT_EMPTY', reason: 'chapter body is blank or too short' };
  }
  return { kind: 'readable' };
}
/** Shared matcher for Core/Host local-book unmaterialized errors across detail and reader entry. */
export function isLocalBookUnmaterializedError(error: unknown): boolean {
  const message = errorMessageOf(error);
  const lower = message.toLowerCase();
  return lower.includes('local book is not materialized') ||
    lower.includes('local_book_not_materialized') ||
    lower.includes('local_book_unmaterialized') ||
    lower.includes('catalogmissing') ||
    message.includes('待取得原书');
}

/** Shared matcher for Core/Host disabled or deleted source errors. */
export function isSourceUnavailableError(error: unknown): boolean {
  const raw = error !== null && typeof error === 'object' ? error as {
    category?: unknown; details?: { category?: unknown }; error?: { details?: { category?: unknown } };
    event?: { error?: { details?: { category?: unknown } } };
  } : undefined;
  const category = raw?.category ?? raw?.details?.category ?? raw?.error?.details?.category ??
    raw?.event?.error?.details?.category;
  if (category === 'SOURCE_DISABLED' || category === 'SOURCE_UNAVAILABLE') {
    return true;
  }
  const message = errorMessageOf(error);
  const lower = message.toLowerCase();
  return lower.includes('source_unavailable') ||
    lower.includes('source_not_found') ||
    lower.includes('source_disabled') ||
    lower.includes('sourcedisabled') ||
    lower.includes('unknown sourceid') ||
    lower.includes('disabled source') ||
    lower.includes('frozen source missing') ||
    lower.includes('preparation source missing') ||
    lower.includes('preparation source disabled') ||
    message.includes('书源已停用或删除');
}

/** Shared matcher for Core local-book position migration conflict on re-import. */
export function isLocalBookPositionMigrationRequiredError(error: unknown): boolean {
  const raw = error !== null && typeof error === 'object' ? error as {
    details?: { requiresPositionMigration?: unknown }; error?: { details?: { requiresPositionMigration?: unknown } };
    event?: { error?: { details?: { requiresPositionMigration?: unknown } } };
  } : undefined;
  const details = raw?.event?.error?.details ?? raw?.error?.details ?? raw?.details;
  if (details?.['requiresPositionMigration'] === true) {
    return true;
  }
  return errorMessageOf(error).toLowerCase().includes('local_book_position_migration_required');
}

function admissionDetailsOf(error: unknown): JsonObject | undefined {
  if (error === null || typeof error !== 'object') return undefined;
  const raw = error as {
    details?: JsonObject; error?: { details?: JsonObject };
    event?: { error?: { details?: JsonObject } }; causeValue?: unknown;
  };
  const direct = raw.event?.error?.details ?? raw.details ?? raw.error?.details;
  if (direct !== undefined) return direct;
  if (raw.causeValue !== undefined && raw.causeValue !== error) return admissionDetailsOf(raw.causeValue);
  return undefined;
}

function admissionCodeOf(error: unknown): string | undefined {
  if (error === null || typeof error !== 'object') return undefined;
  const raw = error as {
    code?: unknown; error?: { code?: unknown }; event?: { error?: { code?: unknown } };
    causeValue?: unknown;
  };
  const code = raw.event?.error?.code ?? raw.code ?? raw.error?.code;
  if (typeof code === 'string') return code;
  if (raw.causeValue !== undefined && raw.causeValue !== error) return admissionCodeOf(raw.causeValue);
  return undefined;
}

function admissionStorageReasonOf(error: unknown): string | undefined {
  if (error instanceof RemoteReadingGatewayError) {
    const reason = error.diagnostic?.storageReason;
    if (typeof reason === 'string' && reason.length > 0) return reason;
  }
  const value = admissionDetailsOf(error)?.['storageReason'];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function kindForStorageReason(reason: string | undefined): RemoteReadingFailureKind | undefined {
  switch (reason) {
    case 'SOURCE_SWITCH_PENDING': return 'SOURCE_SWITCH_PENDING';
    case 'SOURCE_SWITCH_CONFLICT': return 'SOURCE_SWITCH_CONFLICT';
    case 'CATALOG_PUBLICATION_CHANGED': return 'CATALOG_PUBLICATION_CHANGED';
    case 'READING_PREPARATION_FENCE_REJECTED': return 'PREPARATION_STALE';
    case 'LIBRARY_WRITE_SCOPE_STALE': return 'LIBRARY_WRITE_SCOPE_STALE';
  }
  return undefined;
}

function kindFromTokens(message: string, reason: string | undefined, category: string | undefined,
  code: string | undefined): RemoteReadingFailureKind | undefined {
  const upper = `${message} ${reason ?? ''} ${category ?? ''} ${code ?? ''}`.toUpperCase();
  if (upper.includes('SOURCE_LOGIN_REQUIRED') || upper.includes('SOURCE_LOGIN_CHECK_FAILED')) return 'SOURCE_AUTH_REQUIRED';
  if (upper.includes('SOURCE_SWITCH_CONFLICT')) return 'SOURCE_SWITCH_CONFLICT';
  if (upper.includes('SOURCE_SWITCH_PENDING')) return 'SOURCE_SWITCH_PENDING';
  if (upper.includes('CATALOG_PUBLICATION_CHANGED')) return 'CATALOG_PUBLICATION_CHANGED';
  if (upper.includes('READING_PREPARATION_FENCE_REJECTED') || upper.includes('PREPARATION_STALE')) return 'PREPARATION_STALE';
  if (upper.includes('LIBRARY_WRITE_SCOPE_STALE')) return 'LIBRARY_WRITE_SCOPE_STALE';
  if (upper.includes('RESOURCE_EXHAUSTED')) return 'RESOURCE_EXHAUSTED';
  if (upper.includes('NONTEXTCHAPTER') || upper.includes('NON_TEXT_CHAPTER')) return 'NON_TEXT_CHAPTER';
  if (upper.includes('SOURCE_VERSION_CHANGED') || upper.includes('SOURCEVERSIONCHANGED') ||
    upper.includes('SOURCEVERSIONDRIFT')) return 'SOURCE_VERSION_CHANGED';
  if (upper.includes('CACHE_MISSING') || upper.includes('CACHEDSESSIONUNAVAILABLE') ||
    upper.includes('CHAPTERNOTDOWNLOADED')) return 'CACHE_MISSING';
  if (upper.includes('SOURCE_DISABLED') || upper.includes('SOURCE_UNAVAILABLE') ||
    upper.includes('SOURCE_NOT_FOUND')) return 'SOURCE_UNAVAILABLE';
  if (upper.includes('SOURCE_PAYWALL')) return 'SOURCE_PAYWALL';
  if (upper.includes('SOURCE_AUTH_REQUIRED')) return 'SOURCE_AUTH_REQUIRED';
  if (upper.includes('SOURCE_TOC_EMPTY') || upper.includes('EMPTYTOC')) return 'SOURCE_TOC_EMPTY';
  if (upper.includes('SOURCE_CONTENT_EMPTY')) return 'SOURCE_CONTENT_EMPTY';
  if (upper.includes('SOURCE_PARSE_FAILED') || upper.includes('SOURCE_RULE_FAILED') ||
    upper.includes('SOURCE_RESPONSE_FORMAT')) return 'SOURCE_PARSE_FAILED';
  if (upper.includes('SOURCE_HTTP_FAILED')) return 'SOURCE_HTTP_FAILED';
  if (/\bBUSY\b/.test(upper)) return 'BUSY';
  if (/\bTIMEOUT\b/.test(upper) || upper.includes('TIMED OUT')) return 'TIMEOUT';
  return undefined;
}

/**
 * Map any error from the remote reading chain onto the stable taxonomy.
 * Unknown or client-side errors map to RENDER_FAILED (non-source), so they can
 * never trigger a source-switch prompt.
 */
export function remoteReadingFailureKindOf(error: unknown): RemoteReadingFailureKind {
  if (error instanceof RemoteReadingSourceError) {
    return error.kind;
  }
  if (error instanceof RemoteReadingGatewayError) {
    if (error.category === 'NETWORK_ENVIRONMENT') { return 'NETWORK_ENVIRONMENT'; }
    if (error.category === 'LOCAL_BOOK_UNMATERIALIZED' || isLocalBookUnmaterializedError(error)) {
      return 'LOCAL_BOOK_UNMATERIALIZED';
    }
    if (error.category === 'SOURCE_DISABLED' || error.category === 'SOURCE_UNAVAILABLE' ||
      isSourceUnavailableError(error)) {
      return 'SOURCE_UNAVAILABLE';
    }
    const storageKind = kindForStorageReason(admissionStorageReasonOf(error));
    if (storageKind !== undefined) return storageKind;
    if (error.category === 'SOURCE_AUTH_REQUIRED') return 'SOURCE_AUTH_REQUIRED';
    const cause = error.causeValue;
    const causeDetails = admissionDetailsOf(cause);
    const causeReason = typeof causeDetails?.['reason'] === 'string' ? causeDetails['reason'] as string : undefined;
    const causeCategory = typeof causeDetails?.['category'] === 'string' ? causeDetails['category'] as string : undefined;
    const causeKind = kindFromTokens('', causeReason, causeCategory, admissionCodeOf(cause));
    if (causeKind === 'BUSY' || causeKind === 'TIMEOUT' || causeKind === 'RESOURCE_EXHAUSTED' ||
      causeKind === 'PREPARATION_STALE' || causeKind === 'NON_TEXT_CHAPTER') {
      return causeKind;
    }
    const tokenKind = kindFromTokens(error.message, causeReason, causeCategory, admissionCodeOf(cause));
    if (tokenKind === 'SOURCE_AUTH_REQUIRED' && (causeReason === 'SOURCE_LOGIN_REQUIRED' ||
      causeReason === 'SOURCE_LOGIN_CHECK_FAILED' || /SOURCE_LOGIN_REQUIRED|SOURCE_LOGIN_CHECK_FAILED/i.test(error.message))) {
      return 'SOURCE_AUTH_REQUIRED';
    }
    // Only a Core response-format failure may promote message tokens to these
    // transient kinds. HTTP 504 "Gateway Timeout" or cancelled messages must
    // keep their original diagnosis so multi-source fallback is not cut short.
    if ((tokenKind === 'BUSY' || tokenKind === 'TIMEOUT' || tokenKind === 'RESOURCE_EXHAUSTED') &&
      error.code !== 'cancelled' && error.category === 'SOURCE_RESPONSE_FORMAT') {
      return tokenKind;
    }
    if (tokenKind === 'PREPARATION_STALE' || tokenKind === 'NON_TEXT_CHAPTER') {
      return tokenKind;
    }
    switch (error.code) {
      case 'positionContextStale':
        return 'POSITION_CONTEXT_STALE';
      case 'sourceSwitchPending':
        return 'SOURCE_SWITCH_PENDING';
      case 'emptyToc':
        return 'SOURCE_TOC_EMPTY';
      case 'invalidResponse':
        if (error.category === 'SOURCE_CONTENT_EMPTY') { return 'SOURCE_CONTENT_EMPTY'; }
        if (error.category === 'SOURCE_TOC_EMPTY') { return 'SOURCE_TOC_EMPTY'; }
        if (error.category === 'SOURCE_VERSION_CHANGED') { return 'SOURCE_VERSION_CHANGED'; }
        return 'SOURCE_PARSE_FAILED';
      case 'missingTocUrl':
      case 'chapterNotFound':
        return 'SOURCE_PARSE_FAILED';
      case 'nonTextChapter':
        return 'NON_TEXT_CHAPTER';
      case 'chapterNotDownloaded':
        return 'CACHE_MISSING';
      case 'cachedSessionUnavailable':
      case 'cacheDerivedCorrupt':
      case 'storageFailure':
        return 'STORAGE_FAILED';
      case 'sourceVersionChanged':
        return 'SOURCE_VERSION_CHANGED';
      case 'commandFailed':
        if (error.category === 'SOURCE_VERSION_CHANGED') return 'SOURCE_VERSION_CHANGED';
        switch (error.category) {
          case 'SOURCE_RULE_FAILED': case 'SOURCE_RESPONSE_FORMAT': return 'SOURCE_PARSE_FAILED';
          case 'SOURCE_CONTENT_EMPTY': return 'SOURCE_CONTENT_EMPTY';
          case 'SOURCE_TOC_EMPTY': return 'SOURCE_TOC_EMPTY';
          case 'SOURCE_AUTH_REQUIRED': return 'SOURCE_AUTH_REQUIRED';
          case 'SOURCE_PAYWALL': return 'SOURCE_PAYWALL';
          default: return 'SOURCE_HTTP_FAILED';
        }
      case 'identityMismatch':
      case 'cancelled':
      case 'invalidInput':
      case 'unsupportedHostCapability':
      default:
        return 'RENDER_FAILED';
    }
  }
  if (isSourceUnavailableError(error)) {
    return 'SOURCE_UNAVAILABLE';
  }
  if (isLocalBookUnmaterializedError(error)) {
    return 'LOCAL_BOOK_UNMATERIALIZED';
  }
  const details = admissionDetailsOf(error);
  const storageKind = kindForStorageReason(admissionStorageReasonOf(error));
  if (storageKind !== undefined) return storageKind;
  const category = typeof details?.['category'] === 'string' ? details['category'] as string : undefined;
  const reason = typeof details?.['reason'] === 'string' ? details['reason'] as string : undefined;
  const tokenKind = kindFromTokens(errorMessageOf(error), reason, category, admissionCodeOf(error));
  if (tokenKind !== undefined) return tokenKind;
  return 'RENDER_FAILED';
}

/** Detail-page verdict for a classified failure. */
export function verdictForFailureKind(kind: RemoteReadingFailureKind): RemoteContentVerdict {
  switch (kind) {
    case 'NETWORK_ENVIRONMENT':
    case 'SOURCE_HTTP_FAILED':
      return 'networkFailed';
    case 'SOURCE_PARSE_FAILED':
      return 'parseFailed';
    case 'SOURCE_TOC_EMPTY':
    case 'SOURCE_CONTENT_EMPTY':
      return 'contentUnavailable';
    case 'SOURCE_PAYWALL':
      return 'paywalled';
    case 'SOURCE_AUTH_REQUIRED':
      return 'authRequired';
    case 'PAGINATION_FAILED':
    case 'LAYOUT_FAILED':
    case 'RENDER_FAILED':
    case 'STORAGE_FAILED':
    default:
      return 'contentUnavailable';
  }
}
