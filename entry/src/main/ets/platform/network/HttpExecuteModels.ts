import http from '@ohos.net.http';
import url from '@ohos.url';
import { type JsonObject, type ReaderCoreAssetBridge } from '@reader/core-harmony';

export const LOG_DOMAIN = 0x5244;
export const DEFAULT_CONNECT_TIMEOUT_MS = 30000;
/** Source checks (L2-L5 diagnostics) fail fast on dead hosts instead of holding a batch slot. */
export const SOURCE_CHECK_HTTP_DEADLINE_MS = 15000;
export const SOURCE_CHECK_CONNECT_TIMEOUT_MS = 8000;
export const SEARCH_CONNECT_TIMEOUT_MS = 5000;
export const DEFAULT_READ_TIMEOUT_MS = 60000;
export const MAX_RETRY_BACKOFF_MILLIS = 3000;
export const DNS_MUTATION_TIMEOUT_MS = 3000;
export const MAX_RETRY_ATTEMPTS = 5;
export const MAX_REDIRECTS = 20;
export const DEFAULT_MAX_REDIRECTS = 10;
// Applied to the platform's maxLimit and checked again before TextDecoder/base64.
export const MAX_RESPONSE_BYTES = 64 * 1024 * 1024;
export const MAX_REQUEST_BODY_BYTES = 16 * 1024 * 1024;
export const MAX_REQUEST_HEADERS = 128;
export const MAX_HEADER_NAME_LENGTH = 256;
export const MAX_HEADER_VALUE_LENGTH = 64 * 1024;
export const MAX_FORM_FIELDS = 256;
export const MAX_FORM_FIELD_CHARS = 1024 * 1024;
export const MAX_MULTIPART_FILES = 64;
export const MAX_MULTIPART_METADATA_CHARS = 64 * 1024;
// Host total deadline must not exceed Core's default 30s request timeout, so
// a Core caller that gives up never leaves this Host running in the
// background beyond its own budget.
export const TOTAL_DEADLINE_MS = 25000;

export type RetryPolicy = {
  maxAttempts: number;
  backoffMillis: number | null;
};

export type ResponseHeaders = Record<string, string>;

export interface HttpBytesResponse {
  status: number;
  headers: ResponseHeaders;
  bytes: Uint8Array;
  finalUrl: string;
}

export interface BinaryResponseSink {
  maxBytes: number;
  response?: HttpBytesResponse;
  exactBytes?: boolean;
}

/** Optional Core-owned sink for a host.request response body. */
export interface HttpAssetSink {
  bridge: ReaderCoreAssetBridge;
  requestId: number;
  operationId: number;
}

export type DeadlineState = {
  binarySink?: BinaryResponseSink;
  responseMaxBytes?: number;
  deadlineAt: number;
  connectTimeoutMs?: number;
  cookieGeneration?: number;
  /** Restrict this request and every redirect hop to HTTPS. */
  httpsOnly?: boolean;
  /** Do not carry credential-bearing URL query values to another origin. */
  sameOriginRedirectsOnly?: boolean;
  webDavOrigin?: boolean;
  allowInsecureWebDavTls?: boolean;
  rawBinaryPayload?: ArrayBuffer;
  cancelled: boolean;
  failureReason?: string;
  activeRequest: http.HttpRequest | null;
  activeRcpCancel?: (() => void) | null;
  timer: number | undefined;
  expired: Promise<JsonObject>;
  rejectExpired: (reason?: Error) => void;
};

export type EncodedBody =
  | { kind: 'none' }
  | { kind: 'text'; text: string }
  | { kind: 'form'; fields: Array<[string, string]> }
  | { kind: 'multipart'; contentType: string; bytes: Uint8Array };

export type ParsedMethod = {
  wireMethod: string;
  enumMethod: http.RequestMethod;
  customVerb: string | undefined;
};

export type RedirectHop = {
  status: number;
  fromUrl: string;
  toUrl: string;
  headers: ResponseHeaders;
};

export type HopResponse = {
  status: number;
  headers: ResponseHeaders;
  rawHeaders: Object;
  bytes: Uint8Array;
};

export type MultipartFileWire = {
  fieldName: string;
  filename: string;
  contentType: string;
  data: number[];
  filePath?: string;
};

export type SourceHttpDiagnosticContext = {
  traceId: string;
  requestId: number;
  sourceId: string;
  stage: string;
};

/**
 * Sanitized, bounded Host evidence for one real `source.check.run` request.
 * Response bodies, headers, cookies, query strings, URL fragments, and raw
 * platform error text are deliberately excluded to reduce credential
 * exposure in the product debug view.
 */
export type SourceHttpDiagnosticRecord = {
  traceId: string;
  requestId: number;
  sourceId: string;
  stage: string;
  method: string;
  url: string;
  timestampMs: number;
  durationMs: number;
  statusCode?: number;
  finalUrl?: string;
  errorMessage?: string;
};

/**
 * API 23 exposes redirect interception before the platform follows a hop.
 * Returning false terminates the platform chain and returns that redirect
 * response to `request()`, which lets the Host apply method/header/cookie
 * policy itself without relying on the unsupported `maxRedirects: 0` trick.
 */
export class StopBeforeRedirectInterceptor implements http.HttpInterceptor {
  interceptorType: http.InterceptorType = http.InterceptorType.REDIRECTION;

  async interceptorHandle(
    _request: http.HttpRequestContext,
    _response: http.HttpResponse,
  ): Promise<http.ChainContinue> {
    return false;
  }
}

export function isProxyTransportFailureCode(platformCode: number | undefined): boolean {
  return platformCode !== undefined &&
    (platformCode === 2300005 || platformCode === 2300007 || platformCode === 2300097 ||
      platformCode === 1007900005 || platformCode === 1007900007 || platformCode === 1007900097);
}

/** Every native request rejection is transport evidence, not a rule verdict. */
export class SourceHttpTransportError extends Error {
  readonly code: string = 'INTERNAL';
  readonly retryable: boolean;
  readonly details: JsonObject;

  constructor(message: string, platformCode: number | undefined, retryableOverride?: boolean) {
    super(message);
    this.name = 'SourceHttpTransportError';
    this.retryable = retryableOverride ?? (platformCode !== undefined &&
      [2300006, 2300007, 2300028, 2300052, 2300055, 2300056, 2300999,
        1007900005, 1007900006, 1007900007, 1007900028, 1007900052,
        1007900055, 1007900056, 1007900097, 1007900999].includes(platformCode));
    this.details = { category: 'SOURCE_HTTP_FAILED', phase: 'transport',
      stage: 'request.dispatch', transient: this.retryable };
    if (platformCode !== undefined) this.details['platformCode'] = platformCode;
  }
}

export function parseSourceDiagnostic(value: unknown): SourceHttpDiagnosticContext | undefined {
  if (value === undefined || value === null || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }
  const diagnostic = value as JsonObject;
  const traceId = diagnostic['traceId'];
  const requestId = diagnostic['requestId'];
  const sourceId = diagnostic['sourceId'];
  const stage = diagnostic['stage'];
  if (typeof traceId !== 'string' || traceId.trim().length === 0 ||
    typeof requestId !== 'number' || !Number.isSafeInteger(requestId) || requestId <= 0 ||
    typeof sourceId !== 'string' || sourceId.trim().length === 0 ||
    typeof stage !== 'string' || !['L2', 'L3', 'L4', 'L5'].includes(stage)) {
    return undefined;
  }
  return { traceId, requestId, sourceId, stage };
}

export function sanitizeDiagnosticUrl(value: string): string {
  try {
    const parsed = url.URL.parseURL(value);
    const port = parsed.port.length > 0 ? `:${parsed.port}` : '';
    return `${parsed.protocol}//${parsed.hostname}${port}${parsed.pathname}`;
  } catch (_) {
    return '[invalid URL]';
  }
}

export function sanitizeDiagnosticError(value: string): string {
  const normalized = value.toLowerCase();
  if (normalized.includes('cancel')) {
    return '请求已取消';
  }
  if (normalized.includes('deadline') || normalized.includes('timeout')) {
    return '请求超时';
  }
  if (normalized.includes('decode') || normalized.includes('charset')) {
    return '响应解码失败';
  }
  if (normalized.includes('response exceeds')) {
    return '响应体超过限制';
  }
  if (normalized.includes('redirect')) {
    return '重定向失败';
  }
  return '网络请求失败';
}

