/** Public console diagnostics use a finite classification, never error text.
 * Native hilog callers may separately use private fields for detailed errors.
 */
export function diagnosticCodeOf(message: string): string {
  const text = message.toLowerCase();
  if (/cancel|abort|取消/.test(text)) return 'CANCELLED';
  if (/timeout|timed out|deadline|超时/.test(text)) return 'TIMEOUT';
  if (/enospc|no space|disk full|空间不足/.test(text)) return 'NO_SPACE';
  if (/network|connection|dns|http|tls|网络/.test(text)) return 'NETWORK';
  if (/decode|parse|invalid|损坏|格式/.test(text)) return 'INVALID_DATA';
  return 'OPERATION_FAILED';
}

/**
 * Extracts a human-readable message from an unknown thrown value.
 *
 * Catch sites historically used `error instanceof Error ? error.message : \`${error}\``.
 * When a host (NAPI RPC envelope, ArkTS runtime, HTTP stack) throws a plain
 * object, template interpolation collapses it to "[object Object]" and every
 * downstream diagnostic — hilog lines, orchestrator failure records, UI error
 * text — loses the actual cause. This helper keeps the real content: the
 * object's own `message` field when present, else its JSON form (truncated),
 * else the interpolated string.
 */
export function errorMessageOf(error: unknown): string {
  const catalogRecovery = catalogCurrentChapterRecoveryMessage(error);
  if (catalogRecovery !== undefined) return catalogRecovery;
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === 'string') {
    return error;
  }
  if (typeof error === 'object' && error !== null) {
    const envelope = error as Record<string, Object>;
    const message = envelope['message'];
    if (typeof message === 'string' && message.length > 0) {
      return message;
    }
    try {
      const json = JSON.stringify(error);
      if (typeof json === 'string' && json.length > 0 && json !== '{}' && json !== '[]') {
        return json.length > 500 ? `${json.substring(0, 497)}...` : json;
      }
    } catch (serializationFailure) {
      // Cyclic or otherwise non-serializable object: fall through to String().
      void serializationFailure;
    }
  }
  return `${error}`;
}

/** Bounded local startup/read diagnostic. Never publish Core messages, paths,
 * book identities, transaction ids, SQL text or user content into hilog. */
export function localReadFailureSummary(error: unknown): string {
  const raw = errorObject(error);
  const event = errorObject(raw?.['event']);
  const failure = errorObject(event?.['error']) ?? errorObject(raw?.['error']) ?? raw;
  const details = errorObject(failure?.['details']);
  const rawCode = failure?.['code'];
  const code = typeof rawCode === 'string' && /^(INTERNAL|INVALID_PARAMS|BUSY|TIMEOUT|CANCELLED|RESOURCE_EXHAUSTED)$/.test(rawCode)
    ? rawCode : 'unknown';
  const field = details?.['field'] === 'transaction_state' ? 'transaction_state' : 'none';
  const rawCategory = details?.['category'];
  const category = rawCategory === 'STORAGE_FAILURE' ? 'STORAGE_FAILURE' : 'none';
  const message = errorMessageOf(error);
  let cause = 'other';
  if (message.includes('migration backup slots exhausted')) cause = 'migration-backup-slots';
  else if (message.includes('migration backup time budget exhausted')) cause = 'migration-backup-time';
  else if (message.includes('failed to open Core SQLite database')) cause = 'native-sqlite-open';
  else if (message.includes('source switch rollback conflict') ||
    message.includes('source switch transaction state is stale')) cause = 'source-switch-rollback-conflict';
  else if (message.includes('source switch transaction conflict')) cause = 'source-switch-transaction-conflict';
  else if (message.includes('invalid source switch field')) cause = 'source-switch-invalid-journal';
  else if (message.includes('source switch storage failed')) cause = message.includes('sqlite:') ?
    'source-switch-sqlite' : 'source-switch-storage';
  else if (message.includes('bookshelf.list returned invalid')) cause = 'host-bookshelf-projection';
  else if (message.includes('Reader-Core request timed out')) cause = 'core-timeout';
  return `code=${code} category=${category} cause=${cause} field=${field}`;
}

/** Core rejects an unsafe catalog replacement while retaining the original
 * catalog and progress. The exact structured reason authorizes this copy;
 * source text and unrelated INVALID_PARAMS errors do not. */
export function catalogCurrentChapterRecoveryMessage(error: unknown): string | undefined {
  const raw = errorObject(error);
  const event = errorObject(raw?.['event']);
  const failure = errorObject(event?.['error']) ?? errorObject(raw?.['error']) ?? raw;
  const details = errorObject(failure?.['details']);
  if (failure?.['code'] !== 'INVALID_PARAMS' || details?.['reason'] !== 'CATALOG_CURRENT_CHAPTER_UNRESOLVED' ||
    details['previousCatalogPreserved'] !== true || details['recoverable'] !== true) return undefined;
  const cause = details['cause'];
  if (cause !== 'previousChapterMissing' && cause !== 'chapterIdentityMissingOrAmbiguous' &&
    cause !== 'cachedChapterCoordinateChanged' && cause !== 'cachedCatalogCoordinatesChanged') return undefined;
  return '目录更新无法对应当前章节，已保留原目录和阅读进度，可重试或换源';
}

// The SDK appends only these fixed native admission diagnostics. Keep this
// boundary exact: arbitrary native/source text must never reach public logs.
const CORE_ADMISSION_REASONS = new Set<string>([
  'command exceeds the wire byte limit',
  'runtime input byte budget is occupied',
  'runtime result reservation contract failed; drain and recreate',
  'runtime input class byte budget is occupied',
  'runtime request or terminal budget is occupied',
  'runtime lane is occupied',
]);

/** Only a NAPI send rejection and its SDK-qualified fixed reason are admitted. */
export function coreAdmissionFailureSummary(error: unknown, method: string): string | undefined {
  const failure = errorObject(error);
  const message = failure?.['message'];
  const base = 'Reader-Core command was not admitted';
  let reason: string | undefined;
  if (message !== base) {
    const prefix = `${base}: `;
    if (typeof message !== 'string' || !message.startsWith(prefix)) return undefined;
    reason = message.substring(prefix.length);
    if (!CORE_ADMISSION_REASONS.has(reason)) return undefined;
  }
  const code = failure?.['code'];
  if (code !== 'BUSY' && code !== 'RESOURCE_EXHAUSTED') return undefined;
  // Never include params, error details, or an untrusted method in public logs.
  const safeMethod = /^[a-z][a-zA-Z0-9.-]{0,95}$/.test(method) ? method : 'unknown';
  return `method=${safeMethod} code=${code}${reason === undefined ? '' : ` reason=${reason}`}`;
}

/** Safe association for an observed native HTTP rejection, never response data. */
export type HttpTransportFailureSummary = {
  category: 'SOURCE_HTTP_FAILED';
  phase: 'transport';
  stage: 'request.dispatch';
  requestId?: number;
  operationId?: number;
  platformCode?: number;
  elapsedMs?: number;
  transient?: boolean;
};

/** Read the SDK/Core error envelopes already used by feature error handling. */
export function httpTransportFailureSummary(error: unknown): HttpTransportFailureSummary | undefined {
  const raw = errorObject(error);
  const event = errorObject(raw?.['event']);
  const failure = errorObject(event?.['error']) ?? errorObject(raw?.['error']) ?? raw;
  if (failure?.['code'] === 'CANCELLED' || failure?.['code'] === 'TIMEOUT') return undefined;
  const details = errorObject(failure?.['details']);
  // Do not recover stale nested Host evidence from a later independent rule
  // error. Core must have retained the category on the current failure itself.
  if (details?.['category'] !== 'SOURCE_HTTP_FAILED') return undefined;
  const host = errorObject(details['host']);
  const diagnostics = errorObject(host?.['diagnostics']);
  const evidence = errorObject(details['cause']) ?? errorObject(diagnostics?.['details']) ?? details;
  if (evidence['category'] !== 'SOURCE_HTTP_FAILED' || evidence['phase'] !== 'transport' ||
    evidence['stage'] !== 'request.dispatch') return undefined;
  const summary: HttpTransportFailureSummary = {
    category: 'SOURCE_HTTP_FAILED', phase: 'transport', stage: 'request.dispatch',
  };
  const requestId = evidence['requestId'] ?? host?.['requestId'] ?? event?.['requestId'];
  const operationId = host?.['operationId'];
  if (typeof requestId === 'number' && Number.isSafeInteger(requestId) && requestId > 0) summary.requestId = requestId;
  if (typeof operationId === 'number' && Number.isSafeInteger(operationId) && operationId > 0) summary.operationId = operationId;
  const platformCode = evidence['platformCode'];
  if (typeof platformCode === 'number' && Number.isSafeInteger(platformCode)) summary.platformCode = platformCode;
  const elapsedMs = evidence['elapsedMs'];
  if (typeof elapsedMs === 'number' && Number.isSafeInteger(elapsedMs) && elapsedMs >= 0) summary.elapsedMs = elapsedMs;
  const transient = evidence['transient'];
  if (typeof transient === 'boolean') summary.transient = transient;
  return summary;
}

function errorObject(value: unknown): Record<string, Object> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, Object> : undefined;
}

/** Numeric status on Core's direct rejection of a completed HTTP response. */
export function coreHttpResponseStatus(error: unknown, stage: string): number | undefined {
  const raw = errorObject(error);
  const event = errorObject(raw?.['event']);
  const failure = errorObject(event?.['error']) ?? errorObject(raw?.['error']) ?? raw;
  const details = errorObject(failure?.['details']);
  if (failure?.['code'] !== 'INTERNAL' || details?.['category'] !== 'SOURCE_HTTP_FAILED' ||
    details['stage'] !== stage) return undefined;
  const status = details['httpStatus'];
  return typeof status === 'number' && Number.isInteger(status) && status >= 400 && status <= 599 ? status : undefined;
}

/** Bounded response rejection evidence. Never serialize an error envelope,
 * URL, headers or body into the ordinary reading diagnostics. */
export function httpResponseFailureSummary(error: unknown): string | undefined {
  const raw = errorObject(error);
  const event = errorObject(raw?.['event']);
  const failure = errorObject(event?.['error']) ?? errorObject(raw?.['error']) ?? raw;
  const details = errorObject(failure?.['details']);
  if (details?.['category'] !== 'SOURCE_HTTP_FAILED') return undefined;
  const evidence = errorObject(details['cause']) ?? details;
  const status = evidence['httpStatus'];
  if (evidence['phase'] !== 'response' || typeof status !== 'number' ||
    !Number.isInteger(status) || status < 400 || status > 599) return undefined;
  // Nested script HTTP errors retain their transport stage; Core records the
  // owning book operation separately so it cannot overwrite that evidence.
  const rawStage = details['outerStage'] ?? details['stage'];
  const stage = rawStage === 'book.toc' || rawStage === 'chapter.content' || rawStage === 'book.detail' ? rawStage : 'unknown';
  return `stage=${stage} status=${status}`;
}

/** Recognize only structured transport evidence, never words in a source's response. */
export function isNetworkEnvironmentFailure(error: unknown): boolean {
  if (error === null || typeof error !== 'object') return false;
  const raw = error as Record<string, Object>;
  if (raw['category'] === 'NETWORK_ENVIRONMENT') return true;
  // These are the SDK error, Core Host diagnostics and gateway cause envelopes.
  // Limit traversal to those fields; arbitrary response bodies are not evidence.
  return networkEnvironmentEnvelope(raw, 0);
}

/** DNS is evidence about this requested domain, not every source in a batch. */
export function isDomainResolutionFailure(error: unknown): boolean {
  if (error === null || typeof error !== 'object') return false;
  return networkEnvironmentEnvelope(error as Object, 0, 'dns');
}

function networkEnvironmentEnvelope(value: Object, depth: number, phase?: string): boolean {
  if (depth > 6 || value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const raw = value as Record<string, Object>;
  if (raw['category'] === 'NETWORK_ENVIRONMENT' && (phase === undefined || raw['phase'] === phase)) return true;
  // Core's Native Host envelope promotes category but retains phase in cause.
  for (const key of ['details', 'host', 'diagnostics', 'event', 'error', 'cause', 'causeValue']) {
    const nested = raw[key];
    if (nested !== undefined && networkEnvironmentEnvelope(nested, depth + 1, phase)) return true;
  }
  return false;
}

export function isLoginCancelledError(error: unknown): boolean {
  if (typeof error === 'string') return error === 'CANCELLED';
  if (error === null || typeof error !== 'object') return false;
  if (error instanceof Error && (
    error.message === 'CANCELLED' ||
    error.message === 'SOURCE_LOGIN_SESSION_RETIRED' ||
    error.message === 'webview.evaluateJavaScript cancelled'
  )) {
    return true;
  }
  const raw = error as Record<string, unknown>;
  if (raw['code'] === 'CANCELLED') return true;
  const nestedError = raw['error'];
  if (nestedError !== null && typeof nestedError === 'object' &&
    (nestedError as Record<string, unknown>)['code'] === 'CANCELLED') {
    return true;
  }
  const event = raw['event'];
  if (event !== null && typeof event === 'object') {
    const eventError = (event as Record<string, unknown>)['error'];
    if (eventError !== null && typeof eventError === 'object' &&
      (eventError as Record<string, unknown>)['code'] === 'CANCELLED') {
      return true;
    }
  }
  return false;
}
