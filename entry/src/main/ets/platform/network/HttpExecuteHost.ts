import http from '@ohos.net.http';
import { rcp } from '@kit.RemoteCommunicationKit';
import url from '@ohos.url';
import connection from '@ohos.net.connection';
import {
  NetworkEnvironmentError,
  prepareNetworkTarget,
  registerNetworkMetadataInvalidatedListener,
  type NetworkTarget,
} from './NetworkRoutePolicy';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { type JsonObject, type ReaderCoreAssetBridge } from '@reader/core-harmony';
import { CookieSessionStore } from './CookieSessionStore';
import { HttpActiveRequests, HttpDnsHopQueue, HttpDnsPinOwnership, waitForHttpDnsMutation } from './HttpRequestOwnership';
import { errorMessageOf } from '../../common/ErrorMessage';
import {
  allowNextRedirect,
  httpUrlHostname,
  isCrossOriginSensitiveHeader,
  isPrivateNetworkTarget,
  isWebDavLanAddress,
  mergeCookieHeader,
} from './HttpTransportPolicy';
import {
  type BinaryResponseSink,
  type DeadlineState,
  DEFAULT_CONNECT_TIMEOUT_MS,
  DEFAULT_MAX_REDIRECTS,
  DEFAULT_READ_TIMEOUT_MS,
  DNS_MUTATION_TIMEOUT_MS,
  type EncodedBody,
  type HopResponse,
  type HttpAssetSink,
  type HttpBytesResponse,
  isProxyTransportFailureCode,
  LOG_DOMAIN,
  MAX_REDIRECTS,
  MAX_REQUEST_BODY_BYTES,
  MAX_RESPONSE_BYTES,
  type ParsedMethod,
  parseSourceDiagnostic,
  type RedirectHop,
  type ResponseHeaders,
  type RetryPolicy,
  sanitizeDiagnosticError,
  sanitizeDiagnosticUrl,
  SEARCH_CONNECT_TIMEOUT_MS,
  SOURCE_CHECK_CONNECT_TIMEOUT_MS,
  SOURCE_CHECK_HTTP_DEADLINE_MS,
  type SourceHttpDiagnosticContext,
  type SourceHttpDiagnosticRecord,
  SourceHttpTransportError,
  StopBeforeRedirectInterceptor,
  TOTAL_DEADLINE_MS,
} from './HttpExecuteModels';
import {
  buildResponse,
  copyHeaders,
  deleteHeader,
  flattenHeaders,
  headerValue,
  headerValues,
  isRedirectStatus,
  parseBody,
  parseCharset,
  parseHeaders,
  parseMethod,
  parseRedirect,
  parseRetry,
  parseSession,
  redirectMethod,
  rejectPrivateNetworkUrl,
  requestPayload,
  requireHttpUrl,
  requireHttpsIfNeeded,
  resolveRedirectUrl,
  sameOrigin,
  setHeader,
  sleepRetryBackoff,
} from './HttpExecuteCodec';

export { type HttpAssetSink, type HttpBytesResponse, type SourceHttpDiagnosticRecord } from './HttpExecuteModels';

/**
 * Host-side `http.execute` adapter for the API-23 HarmonyOS transport.
 *
 * Wire contract (`HostHttpRequest`, camelCase): url, method, headers,
 * body (Raw=string | Form={fields:[[k,v]]} | Multipart={fields,files}),
 * charset (request-body encoding), followRedirects, maxRedirects, retry,
 * usePlatformCookieJar, session, diagnostic (source check tracing), and
 * the optional Host-only `httpsOnly` and `sameOriginRedirectsOnly` redirect
 * policies.
 *
 * Redirects are stopped one hop at a time through API-23's REDIRECTION
 * interceptor, so Core receives an accurate finalUrl and hop list. Method rewriting follows the
 * browser/Legado-compatible 301/302/303/307/308 rules; cross-origin hops drop
 * authorization, proxy authorization, cookie, and origin headers. Cookies
 * are applied and captured on every hop through the shared Host store.
 *
 * Custom verbs: the RequestMethod enum has no PATCH or WebDAV verbs.
 * API 23's `customMethod` passes those through verbatim; nothing is
 * substituted.
 *
 * All request text bytes use Core's bounded shared encoder; ArkTS carries no
 * private GBK/Big5 tables. Text responses are decoded using response
 * Content-Type charset, then the Core descriptor charset, then UTF-8. Raw
 * bytes are retained as bodyBase64 only for binary responses.
 *
 * Fail-closed, never silently substituted: Multipart `filePath` (Core turns a
 * source `@/path` verbatim into
 * `filePath`; with no user-authorized attachment-handle mapping this Host
 * refuses to read a source-supplied path — inline `data` is the only accepted
 * upload form). A fresh HttpRequest is created/destroyed per hop; every
 * failure throws so the SDK routes `host.error`.
 */
type RcpSessionEntry = {
  session: rcp.Session;
  generation: number;
  inFlight: number;
  retired: boolean;
  closed: boolean;
};

class RcpSessionPool {
  entry: RcpSessionEntry | undefined = undefined;
  generation: number = 0;
  capabilityUnavailable: boolean = false;
  invalidationRegistered: boolean = false;
}

export class HttpExecuteHost {
  private static readonly dnsPins = new HttpDnsPinOwnership();
  private static readonly dnsHops = new HttpDnsHopQueue<NetworkTarget, HopResponse>({
    recover: (host: string): Promise<void> => HttpExecuteHost.clearOwnedDnsRule(host),
    install: (host: string, target: NetworkTarget): Promise<void> => HttpExecuteHost.waitForDnsMutation(
      HttpExecuteHost.dnsPins.add(host, (): Promise<void> => connection.addCustomDnsRule(host, target.addresses)),
      'addCustomDnsRule', '无法准备当前网络地址，请稍后重试'),
    release: (host: string): Promise<void> => HttpExecuteHost.clearOwnedDnsRule(host).catch((): void => {
      // An unacknowledged removal keeps exact ownership for the next cohort.
      hilog.warn(LOG_DOMAIN, 'Reader', 'DNS pin cleanup deferred');
    }),
  });
  private static readonly reportedDiagnostics: Set<string> = new Set();
  private static readonly rcpPool: RcpSessionPool = new RcpSessionPool();
  static readonly instance: HttpExecuteHost = new HttpExecuteHost();
  private readonly activeByRequestId = new HttpActiveRequests<DeadlineState>();
  private readonly sourceDiagnosticsByRequestId = new Map<number, SourceHttpDiagnosticRecord[]>();

  async execute(params: JsonObject, requestId?: number, isCancelled?: () => boolean,
    sourceCheck: boolean = false): Promise<JsonObject> {
    return this.executeRequest(params, requestId, isCancelled, sourceCheck);
  }

  /** Host-only text/document consumers can set a transport limit before decoding. */
  async executeBounded(params: JsonObject, maxBytes: number, requestId?: number,
    isCancelled?: () => boolean): Promise<JsonObject> {
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > MAX_RESPONSE_BYTES) {
      throw new Error('http.execute: invalid response limit');
    }
    return this.executeRequest(params, requestId, isCancelled, false, undefined, undefined, maxBytes);
  }

  /** Execute a Core host request and stream binary response bytes into its asset store. */
  async executeForCore(
    params: JsonObject,
    requestId: number,
    operationId: number,
    bridge: ReaderCoreAssetBridge,
    isCancelled?: () => boolean,
    sourceCheck: boolean = false,
  ): Promise<JsonObject> {
    return this.executeRequest(params, requestId, isCancelled, sourceCheck, undefined, {
      bridge, requestId, operationId,
    });
  }

  /** Host-only consumers share the exact network policy and cancellation path. */
  async executeBytes(params: JsonObject, maxBytes: number, requestId?: number, isCancelled?: () => boolean): Promise<HttpBytesResponse> {
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > MAX_RESPONSE_BYTES) {
      throw new Error('http.execute: invalid binary response limit');
    }
    const sink: BinaryResponseSink = { maxBytes };
    await this.executeRequest(params, requestId, isCancelled, false, sink);
    if (sink.response === undefined) throw new Error('http.execute: missing binary response');
    return sink.response;
  }

  /** The saved endpoint is supplied by the WebDAV Host, never by source descriptors. */
  async executeWebDav(endpoint: string, params: JsonObject, maxBytes: number,
    isCancelled?: () => boolean, allowInsecureTls: boolean = false, binaryBody?: Uint8Array): Promise<HttpBytesResponse> {
    const request = params['url'];
    if (typeof request !== 'string' || typeof params['method'] !== 'string' ||
      !['GET', 'HEAD', 'PUT', 'DELETE', 'MKCOL', 'PROPFIND'].includes(params['method']) ||
      !Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > MAX_RESPONSE_BYTES) {
      throw new Error('http.execute: invalid WebDAV request');
    }
    let rawBinaryPayload: ArrayBuffer | undefined;
    if (binaryBody !== undefined) {
      if (binaryBody.byteLength > MAX_REQUEST_BODY_BYTES) {
        throw new Error(`http.execute: binary body exceeds ${MAX_REQUEST_BODY_BYTES} byte limit`);
      }
      rawBinaryPayload = binaryBody.slice().buffer;
    }
    const base = url.URL.parseURL(endpoint);
    const target = url.URL.parseURL(request);
    if (base.protocol !== 'https:' || base.username.length > 0 || base.password.length > 0 ||
      base.search.length > 0 || base.hash.length > 0 || target.protocol !== 'https:' || !sameOrigin(endpoint, request) ||
      target.username.length > 0 || target.password.length > 0 || target.search.length > 0 || target.hash.length > 0) {
      throw new Error('http.execute: WebDAV target fell outside the configured HTTPS origin');
    }
    const headers = parseHeaders(params['headers']);
    if (headerValue(headers, 'host') !== null) throw new Error('http.execute: WebDAV does not accept a Host override');
    const sink: BinaryResponseSink = { maxBytes, exactBytes: true };
    await this.executeRequest({ ...params, headers, httpsOnly: true, sameOriginRedirectsOnly: true, followRedirects: false },
      undefined, isCancelled, false, sink, undefined, undefined, true, allowInsecureTls, rawBinaryPayload);
    if (sink.response === undefined) throw new Error('http.execute: missing WebDAV response');
    return sink.response;
  }

  private async executeRequest(
    params: JsonObject,
    requestId?: number,
    isCancelled?: () => boolean,
    sourceCheck: boolean = false,
    binarySink?: BinaryResponseSink,
    assetSink?: HttpAssetSink,
    responseMaxBytes?: number,
    webDavOrigin: boolean = false,
    allowInsecureWebDavTls: boolean = false,
    rawBinaryPayload?: ArrayBuffer,
  ): Promise<JsonObject> {
    const inputUrl = params['url'];
    if (typeof inputUrl !== 'string' || inputUrl.trim().length === 0) {
      throw new Error('http.execute requires non-empty url');
    }
    // The same serialized URL must reach admission, cookies and transport.
    // In particular, nested source JS can supply literal spaces/Unicode;
    // validating a parsed copy but sending the original gives native HTTP a
    // different representation. The platform URL API preserves existing
    // percent escapes, including source-selected legacy charset bytes.
    const requestUrl = requireHttpUrl(inputUrl);
    const httpsOnly = params['httpsOnly'];
    if (httpsOnly !== undefined && httpsOnly !== null && typeof httpsOnly !== 'boolean') {
      throw new Error('http.execute: httpsOnly must be a boolean');
    }
    const sameOriginRedirectsOnly = params['sameOriginRedirectsOnly'];
    if (sameOriginRedirectsOnly !== undefined && sameOriginRedirectsOnly !== null &&
      typeof sameOriginRedirectsOnly !== 'boolean') {
      throw new Error('http.execute: sameOriginRedirectsOnly must be a boolean');
    }
    // Final-look SSRF gate at the request execution boundary (P1-5). Every
    // fetch this Host issues enters here or through the redirect chain, both
    // of which run the shared private-target judge before any byte moves.
    const parsedMethod = parseMethod(params['method']);
    const headers = parseHeaders(params['headers']);
    const body = parseBody(params['body']);
    const requestCharset = parseCharset(params['charset']);
    const retry = parseRetry(params['retry']);
    const maxRedirects = parseRedirect(params['followRedirects'], params['maxRedirects']);
    const sessionId = parseSession(params['session']);
    const useCookieJar = params['usePlatformCookieJar'] === true || sessionId !== null;
    if (params['usePlatformCookieJar'] !== undefined && params['usePlatformCookieJar'] !== null &&
      typeof params['usePlatformCookieJar'] !== 'boolean') {
      throw new Error('http.execute: usePlatformCookieJar must be a boolean');
    }
    if (useCookieJar && sessionId === null) {
      throw new Error('http.execute: platform cookie jar requires opaque session.id');
    }
    // The registry owns the command identity. Legacy descriptors without matching L2–L5
    // recorder metadata keep their original transport budget.
    const diagnostic = parseSourceDiagnostic(params['diagnostic']);
    const diagnosticStartedAt = Date.now();
    const requestedTimeout = params['timeoutMs'];
    if (requestedTimeout !== undefined && (typeof requestedTimeout !== 'number' ||
      !Number.isSafeInteger(requestedTimeout) || requestedTimeout <= 0)) {
      throw new Error('http.execute: timeoutMs must be a positive integer');
    }
    const useCheckBudget = sourceCheck && diagnostic !== undefined && diagnostic.requestId === requestId;
    const effectiveDeadlineMs = useCheckBudget ? Math.min(TOTAL_DEADLINE_MS, SOURCE_CHECK_HTTP_DEADLINE_MS) : TOTAL_DEADLINE_MS;
    const deadline = this.createDeadline(typeof requestedTimeout === 'number' ?
      Math.min(effectiveDeadlineMs, requestedTimeout) : effectiveDeadlineMs);
    if (useCheckBudget) deadline.connectTimeoutMs = SOURCE_CHECK_CONNECT_TIMEOUT_MS;
    else if (typeof requestedTimeout === 'number' && requestedTimeout <= 10_000) {
      deadline.connectTimeoutMs = SEARCH_CONNECT_TIMEOUT_MS;
    }
    deadline.binarySink = binarySink;
    deadline.responseMaxBytes = responseMaxBytes;
    deadline.httpsOnly = httpsOnly === true;
    deadline.sameOriginRedirectsOnly = sameOriginRedirectsOnly === true;
    deadline.webDavOrigin = webDavOrigin;
    deadline.allowInsecureWebDavTls = webDavOrigin && allowInsecureWebDavTls;
    deadline.rawBinaryPayload = rawBinaryPayload;
    if (sessionId !== null) {
      deadline.cookieGeneration = CookieSessionStore.instance.sessionGeneration(sessionId);
    }
    let cancellationPoll: number | undefined = undefined;
    if (requestId !== undefined) {
      this.activeByRequestId.track(requestId, deadline);
    }
    if (isCancelled !== undefined) {
      const pollCancellation = (): void => {
        if (deadline.cancelled) {
          return;
        }
        let cancelled = true;
        try {
          cancelled = isCancelled();
        } catch (_) {
          // A failed ownership probe cannot authorize more network work.
        }
        if (cancelled) {
          this.cancelDeadline(deadline, 'http.execute: cancelled by caller');
          return;
        }
        cancellationPoll = setTimeout(pollCancellation, 50);
      };
      pollCancellation();
    }
    try {
      // Race guarantees the caller settles on time even if the platform's
      // destroy() does not settle request.request() promptly; the shared
      // `cancelled` flag still stops background retries and the post-await
      // check rejects a success that lands after the deadline.
      const response = await Promise.race([
        this.requestAfterTargetValidation(
          requestUrl, parsedMethod, headers, body, requestCharset,
          maxRedirects, retry, deadline, useCookieJar ? sessionId : null,
          assetSink,
        ),
        deadline.expired,
      ]);
      this.recordSourceDiagnostic(
        diagnostic,
        parsedMethod.wireMethod,
        requestUrl,
        diagnosticStartedAt,
        response,
      );
      return response;
    } catch (error) {
      if (error instanceof SourceHttpTransportError && !deadline.cancelled) {
        // One summary per failed execute, after retries. Unlike the process
        // code inventory below, repeated native codes retain their request
        // association. Only numeric identity/timing and fixed tokens are logged.
        const safeRequestId = requestId !== undefined && Number.isSafeInteger(requestId) && requestId > 0
          ? requestId : 0;
        const elapsedMs = Math.max(0, Date.now() - diagnosticStartedAt);
        if (safeRequestId > 0) error.details['requestId'] = safeRequestId;
        error.details['elapsedMs'] = elapsedMs;
        const code = error.details['platformCode'];
        hilog.warn(LOG_DOMAIN, 'Reader',
          'http.execute failure requestId=%{public}d stage=request.dispatch code=%{public}s elapsedMs=%{public}d transient=%{public}s',
          safeRequestId, typeof code === 'number' ? `${code}` : 'none', elapsedMs, `${error.retryable}`);
      }
      this.recordSourceDiagnostic(
        diagnostic,
        parsedMethod.wireMethod,
        requestUrl,
        diagnosticStartedAt,
        undefined,
        errorMessageOf(error),
      );
      throw error;
    } finally {
      if (cancellationPoll !== undefined) {
        clearTimeout(cancellationPoll);
      }
      if (requestId !== undefined) this.activeByRequestId.release(requestId, deadline);
      this.disposeDeadline(deadline);
    }
  }

  cancel(requestId: number): void {
    this.activeByRequestId.forEach(requestId, (state: DeadlineState): void => {
      this.cancelDeadline(state, 'http.execute: cancelled by Core request');
    });
  }

  /** Consume all HTTP evidence captured for one original Core command. */
  takeSourceDiagnostics(requestId: number): SourceHttpDiagnosticRecord[] {
    const records = this.sourceDiagnosticsByRequestId.get(requestId) ?? [];
    this.sourceDiagnosticsByRequestId.delete(requestId);
    return records.map((record: SourceHttpDiagnosticRecord): SourceHttpDiagnosticRecord => ({ ...record }));
  }

  private recordSourceDiagnostic(
    diagnostic: SourceHttpDiagnosticContext | undefined,
    method: string,
    requestUrl: string,
    startedAt: number,
    response?: JsonObject,
    errorMessage?: string,
  ): void {
    if (diagnostic === undefined) {
      return;
    }
    const timestampMs = Date.now();
    const record: SourceHttpDiagnosticRecord = {
      traceId: diagnostic.traceId,
      requestId: diagnostic.requestId,
      sourceId: diagnostic.sourceId,
      stage: diagnostic.stage,
      method,
      url: sanitizeDiagnosticUrl(requestUrl),
      timestampMs,
      durationMs: Math.max(0, timestampMs - startedAt),
    };
    const statusCode = response?.['status'];
    const finalUrl = response?.['finalUrl'];
    if (typeof statusCode === 'number' && Number.isSafeInteger(statusCode)) {
      record.statusCode = statusCode;
    }
    if (typeof finalUrl === 'string' && finalUrl.length > 0) {
      record.finalUrl = sanitizeDiagnosticUrl(finalUrl);
    }
    if (errorMessage !== undefined && errorMessage.length > 0) {
      record.errorMessage = sanitizeDiagnosticError(errorMessage);
    }

    let records = this.sourceDiagnosticsByRequestId.get(diagnostic.requestId);
    if (records === undefined) {
      // Core request ids are monotonic, but keep the recorder bounded even if
      // a caller never consumes an old command's evidence.
      if (this.sourceDiagnosticsByRequestId.size >= 64) {
        for (const oldestRequestId of this.sourceDiagnosticsByRequestId.keys()) {
          this.sourceDiagnosticsByRequestId.delete(oldestRequestId);
          break;
        }
      }
      records = [];
      this.sourceDiagnosticsByRequestId.set(diagnostic.requestId, records);
    }
    if (records.length < 32) {
      records.push(record);
    }
  }

  /**
   * Shared cancellation state. On expiry the timer marks the cycle cancelled,
   * destroys the in-flight `HttpRequest`, and rejects `expired` so a caller
   * awaiting `Promise.race` settles immediately rather than when the aborted
   * platform request happens to surface its error.
   */
  private createDeadline(deadlineMs: number): DeadlineState {
    let rejectDeadline: (reason?: Error) => void = (): void => undefined;
    const expired = new Promise<JsonObject>((
      _resolve: (value: JsonObject) => void,
      reject: (reason?: Error) => void
    ): void => {
      rejectDeadline = reject;
    });
    const state: DeadlineState = {
      deadlineAt: Date.now() + deadlineMs,
      httpsOnly: false,
      sameOriginRedirectsOnly: false,
      cancelled: false,
      activeRequest: null,
      activeRcpCancel: null,
      timer: undefined,
      expired,
      rejectExpired: rejectDeadline,
    };
    state.timer = setTimeout((): void => {
      this.cancelDeadline(state, 'http.execute: exceeded total deadline');
    }, deadlineMs);
    return state;
  }

  private cancelDeadline(state: DeadlineState, message: string): void {
    if (state.cancelled) {
      return;
    }
    state.cancelled = true;
    state.failureReason = message;
    const active = state.activeRequest;
    if (active !== null) {
      try {
        active.destroy();
      } catch (_) {
        // destroy may already be running; cancellation is already marked.
      }
    }
    const rcpCancel = state.activeRcpCancel;
    state.activeRcpCancel = null;
    if (rcpCancel !== undefined && rcpCancel !== null) {
      try {
        rcpCancel();
      } catch (_) {
        // RCP cancel may already be running; cancellation is already marked.
      }
    }
    state.rejectExpired(new Error(message));
  }

  private disposeDeadline(state: DeadlineState): void {
    if (state.timer !== undefined) {
      clearTimeout(state.timer);
      state.timer = undefined;
    }
  }

  private assertWithinDeadline(state: DeadlineState): void {
    if (state.cancelled || state.deadlineAt - Date.now() <= 0) {
      throw new Error(state.failureReason ?? 'http.execute: exceeded total deadline');
    }
  }

  private raceDeadline<T>(operation: Promise<T>, state: DeadlineState): Promise<T> {
    // destroy() is not guaranteed to settle the platform request promise.
    // Keep the deadline inside the DNS lease as well as at the public entry.
    const expiry: Promise<T> = state.expired.then((): T => {
      throw new Error('http.execute: exceeded total deadline');
    });
    return Promise.race([operation, expiry]);
  }

  private async requestAfterTargetValidation(
    url: string,
    method: ParsedMethod,
    headers: Record<string, string>,
    body: EncodedBody,
    requestCharset: string | undefined,
    maxRedirects: number,
    retry: RetryPolicy | null,
    deadline: DeadlineState,
    sessionId: string | null,
    assetSink?: HttpAssetSink,
  ): Promise<JsonObject> {
    this.assertWithinDeadline(deadline);
    requireHttpsIfNeeded(url, deadline);
    rejectPrivateNetworkUrl(url, deadline.webDavOrigin === true);
    this.assertWithinDeadline(deadline);
    return this.requestWithPolicy(url, method, headers, body, requestCharset, maxRedirects, retry, deadline, sessionId, assetSink);
  }

  private isRetryableHttpFailure(error: unknown): boolean {
    if (error instanceof SourceHttpTransportError) {
      return error.retryable;
    }
    if (error instanceof NetworkEnvironmentError) {
      return error.retryable && error.details.phase === 'route' &&
        error.details.operation === 'networkSwitch';
    }
    const message = errorMessageOf(error).toLowerCase();
    return !(
      message.includes('cancelled') ||
      message.includes('exceeded redirect limit') ||
      message.includes('cross-origin redirect') ||
      message.includes('private') ||
      message.includes('httpsonly') ||
      message.includes('response exceeds') ||
      message.includes('binary consumer requires') ||
      message.includes('without response content')
    );
  }

  private async requestWithPolicy(
    url: string,
    method: ParsedMethod,
    headers: Record<string, string>,
    body: EncodedBody,
    requestCharset: string | undefined,
    maxRedirects: number,
    retry: RetryPolicy | null,
    deadline: DeadlineState,
    sessionId: string | null,
    assetSink?: HttpAssetSink,
  ): Promise<JsonObject> {
    const attempts = retry === null ? 1 : Math.max(1, Math.floor(retry.maxAttempts));
    let lastError: Error | null = null;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      this.assertWithinDeadline(deadline);
      try {
        return await this.requestRedirectChain(
          url, method, headers, body, requestCharset, maxRedirects, deadline, sessionId, assetSink,
        );
      } catch (error) {
        if (deadline.cancelled) {
          throw new Error('http.execute: cancelled');
        }
        lastError = error instanceof Error ? error : new Error(errorMessageOf(error));
        if (attempt >= attempts || !this.isRetryableHttpFailure(error)) {
          break;
        }
        const remaining = deadline.deadlineAt - Date.now();
        if (remaining <= 0) {
          throw new Error('http.execute: exceeded total deadline');
        }
        await sleepRetryBackoff(retry, attempt, remaining);
      }
    }
    this.reportTypeError(lastError, 'request.chain');
    hilog.error(LOG_DOMAIN, 'Reader', 'http.execute failed after %{public}d attempt(s): %{private}s',
      attempts, lastError === null ? 'unknown' : lastError.message);
    throw lastError ?? new Error('http.execute request failed');
  }

  private reportTypeError(error: unknown, stage: string): void {
    if (!(error instanceof TypeError) || HttpExecuteHost.reportedDiagnostics.size >= 16) return;
    // Only local source basenames and bounded line/column numbers may leave
    // the stack. Never log the stack itself, message, path or request data.
    const stack = typeof error.stack === 'string' ? error.stack.slice(0, 8192) : '';
    const match = /(?:^|[\s/(])(HttpExecuteHost|HttpExecuteCodec|CookieSessionStore|NetworkRoutePolicy)\.(ts|ets):(\d{1,7})(?::(\d{1,7}))?/.exec(stack);
    const frame = match === null ? 'no-frame' : `${match[1]}.${match[2]}:${match[3]}:${match[4] ?? '0'}`;
    const key = `${stage}:${frame}`;
    if (HttpExecuteHost.reportedDiagnostics.has(key)) return;
    HttpExecuteHost.reportedDiagnostics.add(key);
    hilog.error(LOG_DOMAIN, 'Reader', 'http.execute TypeError stage=%{public}s frame=%{public}s', stage, frame);
  }

  private platformErrorCode(error: unknown): number | undefined {
    if (error === null || typeof error !== 'object') return undefined;
    const value = (error as { code?: unknown }).code;
    if (typeof value === 'number' && Number.isSafeInteger(value)) return value;
    if (typeof value === 'string' && /^-?\d{1,15}$/.test(value)) return Number(value);
    return undefined;
  }

  private reportPlatformError(code: number | undefined): void {
    if (code === undefined || HttpExecuteHost.reportedDiagnostics.size >= 16) return;
    const key = `request.dispatch:${code}`;
    if (HttpExecuteHost.reportedDiagnostics.has(key)) return;
    HttpExecuteHost.reportedDiagnostics.add(key);
    hilog.error(LOG_DOMAIN, 'Reader', 'http.execute native failure phase=transport stage=request.dispatch code=%{public}d', code);
  }

  private async requestRedirectChain(
    initialUrl: string,
    initialMethod: ParsedMethod,
    headers: Record<string, string>,
    body: EncodedBody,
    requestCharset: string | undefined,
    maxRedirects: number,
    deadline: DeadlineState,
    sessionId: string | null,
    assetSink?: HttpAssetSink,
  ): Promise<JsonObject> {
    let currentUrl = initialUrl;
    let currentMethod = initialMethod;
    let currentBody = body;
    let currentHeaders = copyHeaders(headers);
    const redirects: RedirectHop[] = [];
    const observedCookies: JsonObject[] = [];
    while (true) {
      this.assertWithinDeadline(deadline);
      requireHttpsIfNeeded(currentUrl, deadline);
      const effectiveHeaders = copyHeaders(currentHeaders);
      if (sessionId !== null) {
        const cookieHeader = await this.raceDeadline(CookieSessionStore.instance.cookieHeader(sessionId, currentUrl), deadline);
        this.assertWithinDeadline(deadline);
        if (cookieHeader.length > 0) {
          const explicitCookie = headerValue(effectiveHeaders, 'cookie');
          setHeader(effectiveHeaders, 'Cookie', mergeCookieHeader(explicitCookie ?? '', cookieHeader));
        }
      }
      const response = await this.singleHop(
        currentUrl, currentMethod, effectiveHeaders, currentBody, requestCharset, deadline,
      );
      if (sessionId !== null) {
        const setCookies = headerValues(response.rawHeaders, 'set-cookie');
        const stored = await CookieSessionStore.instance.storeResponseCookies(
          sessionId, currentUrl, setCookies, deadline.cookieGeneration,
        );
        observedCookies.push(...stored);
      }
      const location = headerValue(response.headers, 'location');
      if (!isRedirectStatus(response.status) || location === null || maxRedirects === 0) {
        return buildResponse(
          response, currentUrl, redirects, observedCookies, sessionId, requestCharset, deadline.binarySink, assetSink,
        );
      }
      if (!allowNextRedirect(true, maxRedirects, redirects.length)) {
        throw new Error(`http.execute: exceeded redirect limit ${maxRedirects}`);
      }
      const nextUrl = resolveRedirectUrl(location, currentUrl);
      requireHttpsIfNeeded(nextUrl, deadline);
      if (deadline.sameOriginRedirectsOnly && !sameOrigin(currentUrl, nextUrl)) {
        throw new Error('http.execute: cross-origin redirect is not allowed for this request');
      }
      // A public source must not be able to redirect into private address
      // space either: every hop target passes the same byte/DNS gate as the
      // entry URL before the next hop is issued.
      rejectPrivateNetworkUrl(nextUrl);
      const hop: RedirectHop = {
        status: response.status,
        fromUrl: currentUrl,
        toUrl: nextUrl,
        headers: response.headers,
      };
      redirects.push(hop);
      const rewritten = redirectMethod(response.status, currentMethod, currentBody);
      currentMethod = rewritten.method;
      currentBody = rewritten.body;
      if (rewritten.body.kind === 'none') {
        deleteHeader(currentHeaders, 'content-type');
        deleteHeader(currentHeaders, 'content-length');
        deleteHeader(currentHeaders, 'transfer-encoding');
      }
      if (!sameOrigin(currentUrl, nextUrl)) {
        // A source's explicit virtual-host override belongs to this origin.
        // Let native HTTP derive the new authority after a cross-origin hop.
        deleteHeader(currentHeaders, 'host');
        for (const name of Object.keys(currentHeaders)) {
          if (isCrossOriginSensitiveHeader(name)) {
            delete currentHeaders[name];
          }
        }
      }
      currentUrl = nextUrl;
    }
  }

  static resetRcpSession(): void {
    HttpExecuteHost.retireRcpSession();
    HttpExecuteHost.rcpPool.capabilityUnavailable = false;
  }

  private static canUseRcp(): boolean {
    if (HttpExecuteHost.rcpPool.capabilityUnavailable) {
      return false;
    }
    if (typeof canIUse === 'function' && !canIUse('SystemCapability.Collaboration.RemoteCommunication')) {
      HttpExecuteHost.rcpPool.capabilityUnavailable = true;
      return false;
    }
    if (typeof rcp?.createSession !== 'function') {
      HttpExecuteHost.rcpPool.capabilityUnavailable = true;
      return false;
    }
    return true;
  }

  private static acquireRcpSession(): RcpSessionEntry | null {
    if (!HttpExecuteHost.canUseRcp()) {
      return null;
    }
    if (!HttpExecuteHost.rcpPool.invalidationRegistered) {
      HttpExecuteHost.rcpPool.invalidationRegistered = true;
      registerNetworkMetadataInvalidatedListener((): void => {
        HttpExecuteHost.retireRcpSession();
      });
    }
    const existing = HttpExecuteHost.rcpPool.entry;
    if (existing !== undefined && !existing.retired) {
      existing.inFlight += 1;
      return existing;
    }
    try {
      const session = rcp.createSession({
        connectionConfiguration: {
          maxConnectionsPerHost: 6,
          maxTotalConnections: 64,
        },
      });
      const entry: RcpSessionEntry = {
        session,
        generation: ++HttpExecuteHost.rcpPool.generation,
        inFlight: 1,
        retired: false,
        closed: false,
      };
      HttpExecuteHost.rcpPool.entry = entry;
      return entry;
    } catch (error) {
      hilog.warn(LOG_DOMAIN, 'Reader', 'rcp.createSession failed, falling back to @ohos.net.http: %{private}s',
        errorMessageOf(error));
      return null;
    }
  }

  private static retireRcpSession(target?: RcpSessionEntry): void {
    const entry = target ?? HttpExecuteHost.rcpPool.entry;
    if (entry === undefined) {
      return;
    }
    entry.retired = true;
    if (HttpExecuteHost.rcpPool.entry === entry) {
      HttpExecuteHost.rcpPool.entry = undefined;
    }
    if (entry.inFlight <= 0) {
      HttpExecuteHost.closeRcpSessionSafely(entry);
    }
  }

  private static releaseRcpSession(entry: RcpSessionEntry, shouldRetire: boolean): void {
    entry.inFlight = Math.max(0, entry.inFlight - 1);
    if (shouldRetire) {
      HttpExecuteHost.retireRcpSession(entry);
    } else if (entry.retired && entry.inFlight === 0) {
      HttpExecuteHost.closeRcpSessionSafely(entry);
    }
  }

  private static closeRcpSessionSafely(entry: RcpSessionEntry): void {
    if (entry.closed) {
      return;
    }
    entry.closed = true;
    try {
      entry.session.close();
    } catch (_) {
      hilog.warn(LOG_DOMAIN, 'Reader', 'rcp.Session close failed');
    }
  }

  private isRcpSessionInvalidatingError(error: unknown, platformCode: number | undefined): boolean {
    if (platformCode === 1007900999 || error instanceof TypeError) {
      return true;
    }
    const message = errorMessageOf(error).toLowerCase();
    return message.includes('session') &&
      (message.includes('closed') || message.includes('destroy') || message.includes('invalid') || message.includes('reset'));
  }

  private async singleHop(
    requestUrl: string,
    method: ParsedMethod,
    headers: Record<string, string>,
    body: EncodedBody,
    requestCharset: string | undefined,
    deadline: DeadlineState,
  ): Promise<HopResponse> {
    const hostname = httpUrlHostname(requestUrl);
    const webDavOrigin = deadline.webDavOrigin === true;
    if (hostname === undefined || (isPrivateNetworkTarget(hostname) && !(webDavOrigin && isWebDavLanAddress(hostname)))) {
      throw new Error('url targets a private, loopback, link-local or invalid address and is not allowed');
    }
    this.assertWithinDeadline(deadline);
    const isNumericHost = hostname.includes(':') || /^[0-9.]+$/.test(hostname);
    const rcpEligible = !webDavOrigin && method.customVerb === undefined &&
      deadline.responseMaxBytes === undefined && deadline.binarySink === undefined &&
      method.wireMethod !== 'CONNECT' && method.wireMethod !== 'TRACE';
    if (rcpEligible && (isNumericHost || !HttpExecuteHost.dnsPins.owns(hostname)) && HttpExecuteHost.canUseRcp()) {
      const target = await this.raceDeadline(prepareNetworkTarget(requestUrl, false), deadline);
      this.assertWithinDeadline(deadline);
      if (target.route !== 'systemProxy' && target.addresses.length > 0 &&
        (isNumericHost || !HttpExecuteHost.dnsPins.owns(hostname))) {
        const sessionEntry = HttpExecuteHost.acquireRcpSession();
        if (sessionEntry !== null) {
          return this.singleHopRcp(
            sessionEntry, requestUrl, method, headers, body, requestCharset, deadline, target, isNumericHost,
          );
        }
      }
      if (isNumericHost) {
        return this.singleHopTransport(requestUrl, method, headers, body, requestCharset, deadline, target.route, target.systemProxy);
      }
      // Proxy routes or hosts with an active custom DNS pin fall through to
      // dnsHops / @ohos.net.http so pin ownership and system-proxy auth stay serial.
    }
    if (isNumericHost) {
      const target = await this.raceDeadline(prepareNetworkTarget(requestUrl, webDavOrigin), deadline);
      this.assertWithinDeadline(deadline);
      return this.singleHopTransport(requestUrl, method, headers, body, requestCharset, deadline, target.route, target.systemProxy);
    }
    const operation = HttpExecuteHost.dnsHops.enqueue(hostname, {
      assertCurrent: (): void => this.assertWithinDeadline(deadline),
      admit: (): Promise<NetworkTarget> => this.raceDeadline(prepareNetworkTarget(requestUrl, webDavOrigin), deadline),
      send: (admitted: NetworkTarget): Promise<HopResponse> => this.raceDeadline(this.singleHopTransport(
        requestUrl, method, headers, body, requestCharset, deadline, admitted.route, admitted.systemProxy), deadline),
    });
    return this.raceDeadline(operation, deadline);
  }

  private urlPortForDnsRule(requestUrl: string): number {
    const parsed = url.URL.parseURL(requestUrl);
    if (parsed.port.length > 0) {
      const numeric = Number(parsed.port);
      if (Number.isInteger(numeric) && numeric > 0 && numeric <= 65535) {
        return numeric;
      }
    }
    return parsed.protocol.toLowerCase() === 'https:' ? 443 : 80;
  }

  private async singleHopRcp(
    sessionEntry: RcpSessionEntry,
    requestUrl: string,
    method: ParsedMethod,
    headers: Record<string, string>,
    body: EncodedBody,
    requestCharset: string | undefined,
    deadline: DeadlineState,
    target: NetworkTarget,
    isNumericHost: boolean,
  ): Promise<HopResponse> {
    const session = sessionEntry.session;
    let stage = 'request.payload';
    let rcpRequest: rcp.Request | undefined;
    let retireSession = false;
    try {
      this.assertWithinDeadline(deadline);
      const effectiveHeaders = copyHeaders(headers);
      const payload: string | ArrayBuffer | undefined = deadline.rawBinaryPayload !== undefined ?
        deadline.rawBinaryPayload : requestPayload(body, requestCharset, effectiveHeaders);
      const remaining = deadline.deadlineAt - Date.now();
      if (remaining <= 0) {
        throw new Error('http.execute: exceeded total deadline');
      }
      rcpRequest = new rcp.Request(
        requestUrl,
        method.wireMethod as rcp.HttpMethod,
        effectiveHeaders as rcp.RequestHeaders,
        payload,
      );
      const maxResponseBytes = deadline.responseMaxBytes ?? deadline.binarySink?.maxBytes ?? MAX_RESPONSE_BYTES;
      const receivedChunks: Uint8Array[] = [];
      let receivedBytes = 0;
      let streamedBody = false;
      let observedStatusCode: number | undefined = undefined;
      let byteLimitError: Error | undefined = undefined;
      const connectMs = Math.max(1, Math.min(deadline.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS, remaining));
      const transferMs = Math.max(1, Math.min(DEFAULT_READ_TIMEOUT_MS, remaining));
      const activeReq = rcpRequest;
      const config: rcp.Configuration = {
        transfer: {
          autoRedirect: false,
          timeout: { connectMs, transferMs },
        },
        tracing: {
          httpEventsHandler: {
            onStatusCodeReceive: (statusCode: number): void => {
              observedStatusCode = statusCode;
            },
            onHeaderReceive: (headers: rcp.ResponseHeaders): void => {
              if (byteLimitError !== undefined || method.wireMethod === 'HEAD') return;
              if (observedStatusCode !== undefined && (observedStatusCode === 204 || observedStatusCode === 205 ||
                observedStatusCode === 304 || isRedirectStatus(observedStatusCode))) {
                return;
              }
              const declaredLength = headerValue(flattenHeaders(headers as Object), 'content-length');
              if (declaredLength !== null && /^\d+$/.test(declaredLength.trim()) &&
                Number(declaredLength.trim()) > maxResponseBytes) {
                byteLimitError = new Error(`http.execute: declared response exceeds ${maxResponseBytes} byte limit`);
                receivedChunks.length = 0;
                session.cancel(activeReq);
              }
            },
            onDataReceive: (incomingData: ArrayBuffer): number => {
              streamedBody = true;
              if (byteLimitError !== undefined) return incomingData.byteLength;
              const byteLength = incomingData.byteLength;
              if (byteLength === 0) return 0;
              if (receivedBytes + byteLength > maxResponseBytes) {
                byteLimitError = new Error(`http.execute: response exceeds ${maxResponseBytes} byte limit`);
                receivedChunks.length = 0;
                session.cancel(activeReq);
                return byteLength;
              }
              receivedChunks.push(new Uint8Array(incomingData.slice(0)));
              receivedBytes += byteLength;
              return byteLength;
            },
          },
        },
        proxy: 'no-proxy',
      };
      if (!isNumericHost) {
        config.dns = {
          dnsRules: [{
            host: target.host,
            port: this.urlPortForDnsRule(requestUrl),
            ipAddresses: target.addresses,
          }],
          happyEyeballOnDnsRule: true,
        };
      }
      rcpRequest.configuration = config;
      deadline.activeRcpCancel = (): void => {
        session.cancel(activeReq);
      };
      let response: rcp.Response;
      stage = 'request.dispatch';
      try {
        response = await session.fetch(rcpRequest);
      } catch (error) {
        if (byteLimitError !== undefined) throw byteLimitError;
        if (deadline.cancelled) throw error;
        const platformCode = this.platformErrorCode(error);
        this.reportPlatformError(platformCode);
        this.reportTypeError(error, stage);
        if (this.isRcpSessionInvalidatingError(error, platformCode)) {
          retireSession = true;
        }
        if (target.route !== 'direct' && isProxyTransportFailureCode(platformCode)) {
          throw NetworkEnvironmentError.fromPlatform('transport', '当前代理连接未能完成请求，请检查代理后重试',
            'request.dispatch', error);
        }
        throw new SourceHttpTransportError(errorMessageOf(error), platformCode, retireSession ? true : undefined);
      }
      if (byteLimitError !== undefined) throw byteLimitError;
      let rawBody: unknown = response.body;
      if (streamedBody) {
        const assembled = new Uint8Array(receivedBytes);
        let offset = 0;
        for (const chunk of receivedChunks) {
          assembled.set(chunk, offset);
          offset += chunk.byteLength;
        }
        receivedChunks.length = 0;
        rawBody = assembled.buffer;
      }
      stage = 'response.headers';
      return this.finalizeHopResponse(
        response.statusCode,
        response.headers as Object,
        rawBody,
        method,
        deadline,
        target.route,
        true,
      );
    } catch (error) {
      this.reportTypeError(error, stage);
      throw error;
    } finally {
      deadline.activeRcpCancel = null;
      HttpExecuteHost.releaseRcpSession(sessionEntry, retireSession);
    }
  }

  private static clearOwnedDnsRule(hostname: string): Promise<void> {
    if (!HttpExecuteHost.dnsPins.owns(hostname)) return Promise.resolve();
    const clearing = HttpExecuteHost.dnsPins.clear(hostname,
      (): Promise<void> => connection.removeCustomDnsRule(hostname));
    return HttpExecuteHost.waitForDnsMutation(clearing, 'removeCustomDnsRule', '当前网络地址尚未恢复，请稍后重试');
  }

  private static waitForDnsMutation(operation: Promise<void>, stage: string, message: string): Promise<void> {
    const normalized = operation.catch((error: Error): never => {
      throw NetworkEnvironmentError.fromPlatform('dns', message, stage, error);
    });
    return waitForHttpDnsMutation(normalized, DNS_MUTATION_TIMEOUT_MS,
      (): Error => new NetworkEnvironmentError('dns', message, stage));
  }

  private async singleHopTransport(
    requestUrl: string,
    method: ParsedMethod,
    headers: Record<string, string>,
    body: EncodedBody,
    requestCharset: string | undefined,
    deadline: DeadlineState,
    route: NetworkTarget['route'] = 'direct',
    systemProxy?: connection.HttpProxy,
  ): Promise<HopResponse> {
    if (route === 'systemProxy' && systemProxy === undefined) {
      throw new NetworkEnvironmentError('route', '系统代理配置尚未就绪，请稍后重试', 'proxy.snapshot');
    }
    const request = http.createHttp();
    deadline.activeRequest = request;
    let stage = 'request.interceptors';
    try {
      const interceptors = new http.HttpInterceptorChain();
      if (!interceptors.addChain([new StopBeforeRedirectInterceptor()]) ||
        !interceptors.apply(request)) {
        throw new Error('http.execute: cannot attach redirect interceptor');
      }
      this.assertWithinDeadline(deadline);
      const effectiveHeaders = copyHeaders(headers);
      stage = 'request.payload';
      const payload: string | ArrayBuffer | undefined = deadline.rawBinaryPayload !== undefined ?
        deadline.rawBinaryPayload : requestPayload(body, requestCharset, effectiveHeaders);
      const remaining = deadline.deadlineAt - Date.now();
      if (remaining <= 0) {
        // The deadline may have elapsed while a (large) payload was built;
        // never hand the platform a negative timeout.
        throw new Error('http.execute: exceeded total deadline');
      }
      const options: http.HttpRequestOptions = {
        method: method.enumMethod,
        header: effectiveHeaders,
        // Preserve bytes so the Host—not an undocumented platform default—
        // owns the Core response conversion decision.
        expectDataType: http.HttpDataType.ARRAY_BUFFER,
        usingCache: false,
        // `true` rereads mutable defaults in native dispatch and can fall back
        // to unvalidated direct DNS if the proxy was just disabled. Keep the
        // admitted system endpoint for this hop; the next hop reads it afresh.
        usingProxy: route === 'systemProxy' ? systemProxy : false,
        maxLimit: deadline.responseMaxBytes ?? deadline.binarySink?.maxBytes ?? MAX_RESPONSE_BYTES,
        // Clamp every per-request timeout to the remaining deadline budget.
        connectTimeout: Math.min(deadline.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS, remaining),
        readTimeout: Math.min(DEFAULT_READ_TIMEOUT_MS, remaining),
        // The REDIRECTION interceptor stops before each automatic hop. A
        // positive platform limit is still required; zero is surfaced by
        // NetStack as 2300047 before returning the 3xx response.
        maxRedirects: MAX_REDIRECTS,
      };
      if (method.customVerb !== undefined) {
        options.customMethod = method.customVerb;
      }
      if (payload !== undefined) {
        options.extraData = payload;
      }
      if (deadline.webDavOrigin === true && deadline.allowInsecureWebDavTls === true) {
        options.remoteValidation = 'skip';
      }
      let response: http.HttpResponse;
      stage = 'request.dispatch';
      try {
        response = await request.request(requestUrl, options);
      } catch (error) {
        // A native rejection caused by our destroy() belongs to cancellation,
        // even when the platform supplies an otherwise valid transport code.
        if (deadline.cancelled) throw error;
        const platformCode = this.platformErrorCode(error);
        this.reportPlatformError(platformCode);
        this.reportTypeError(error, stage);
        // libcurl-derived platform codes: unresolved proxy, proxy peer connect,
        // and proxy handshake failure. Source TLS/body/timeout failures retain
        // their source-local classification so another candidate can be tried.
        if (route !== 'direct' && isProxyTransportFailureCode(platformCode)) {
          throw NetworkEnvironmentError.fromPlatform('transport', '当前代理连接未能完成请求，请检查代理后重试',
            'request.dispatch', error);
        }
        // TLS/URL/other native failures, including an Error with no code, must
        // retain their observed HTTP origin through SDK normalization and a
        // source's catch. Retryability is independent of that origin.
        throw new SourceHttpTransportError(errorMessageOf(error), platformCode);
      }
      stage = 'response.headers';
      return this.finalizeHopResponse(
        response.responseCode,
        response.header,
        response.result,
        method,
        deadline,
        route,
        false,
      );
    } catch (error) {
      this.reportTypeError(error, stage);
      throw error;
    } finally {
      if (deadline.activeRequest === request) {
        deadline.activeRequest = null;
      }
      // Cleanup must not replace the request/decoding error that reached the
      // Core host boundary. The request object is otherwise short lived.
      try {
        request.destroy();
      } catch (_) {
        hilog.warn(LOG_DOMAIN, 'Reader', 'http.execute request cleanup failed');
      }
    }
  }

  private finalizeHopResponse(
    statusCode: number,
    rawHeaders: Object,
    rawResult: unknown,
    method: ParsedMethod,
    deadline: DeadlineState,
    route: NetworkTarget['route'],
    fromRcp: boolean,
  ): HopResponse {
    if (route === 'systemProxy' && statusCode === 407) {
      throw new NetworkEnvironmentError('transport', '系统代理需要认证，请在代理设置中完成认证后重试');
    }
    this.assertWithinDeadline(deadline);
    const maxResponseBytes = deadline.responseMaxBytes ?? deadline.binarySink?.maxBytes ?? MAX_RESPONSE_BYTES;
    const responseHeaders = flattenHeaders(rawHeaders);
    const declaredLength = headerValue(responseHeaders, 'content-length');
    const permitsBody = method.wireMethod !== 'HEAD' && statusCode !== 204 &&
      statusCode !== 205 && statusCode !== 304 && !isRedirectStatus(statusCode);
    if (permitsBody && declaredLength !== null && /^\d+$/.test(declaredLength.trim()) &&
      Number(declaredLength) > maxResponseBytes) {
      throw new Error(`http.execute: declared response exceeds ${maxResponseBytes} byte limit`);
    }
    const missingResult = rawResult === undefined || rawResult === null;
    const emptyWebDavResponse = deadline.webDavOrigin === true &&
      (declaredLength === null || /^0+$/.test(declaredLength.trim())) &&
      (statusCode >= 400 || method.wireMethod === 'PUT' ||
        method.wireMethod === 'MKCOL' || method.wireMethod === 'DELETE');
    let bytes: Uint8Array;
    if (rawResult instanceof ArrayBuffer) {
      bytes = new Uint8Array(rawResult);
    } else if (isRedirectStatus(statusCode)) {
      bytes = new Uint8Array(0);
    } else if (rawResult === '' ||
      (fromRcp && missingResult && statusCode >= 100 && statusCode < 400) ||
      ((method.wireMethod === 'HEAD' || statusCode === 204 || statusCode === 205 ||
        statusCode === 304 || emptyWebDavResponse) && missingResult)) {
      bytes = new Uint8Array(0);
    } else {
      const status = Number.isInteger(statusCode) && statusCode >= 100 &&
        statusCode <= 599 ? statusCode : 0;
      const resultType = rawResult === null ? 'null' : typeof rawResult;
      if (status >= 400 && missingResult) {
        throw new Error(`http.execute: source returned HTTP ${status} without response content`);
      }
      throw new Error(`http.execute: platform did not return the requested raw response bytes (status=${status}, type=${resultType})`);
    }
    if (bytes.length > maxResponseBytes) {
      throw new Error(`http.execute: response exceeds ${maxResponseBytes} byte limit`);
    }
    return {
      status: statusCode,
      headers: responseHeaders,
      rawHeaders,
      bytes,
    };
  }

}
