import { rcp } from '@kit.RemoteCommunicationKit';
import url from '@ohos.url';
import {
  NetworkEnvironmentError,
  prepareNetworkTarget,
  registerNetworkMetadataInvalidatedListener,
  type NetworkTarget,
} from './NetworkRoutePolicy';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { type JsonObject, type ReaderCoreAssetBridge } from '@reader/core-harmony';
import { CookieSessionStore } from './CookieSessionStore';
import { HttpActiveRequests } from './HttpRequestOwnership';
import { errorMessageOf } from '../../common/ErrorMessage';
import {
  allowNextRedirect,
  isCrossOriginSensitiveHeader,
  mergeCookieHeader,
} from './HttpTransportPolicy';
import {
  type BinaryResponseSink,
  type DeadlineState,
  DEFAULT_CONNECT_TIMEOUT_MS,
  DEFAULT_MAX_REDIRECTS,
  DEFAULT_READ_TIMEOUT_MS,
  type EncodedBody,
  type HopResponse,
  type HttpAssetSink,
  type HttpBytesResponse,
  type HttpControlErrorCode,
  HttpExecuteControlError,
  isProxyTransportFailureCode,
  LOG_DOMAIN,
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
  TOTAL_DEADLINE_MS,
} from './HttpExecuteModels';
import {
  buildCoreHttpResponse,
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

interface CoreHttpCompletion {
  assetSink?: HttpAssetSink;
}

/**
 * Host HTTP transport. The RCP session keeps redirects disabled so every hop
 * is admitted against the current routing policy before dispatch. Redirects
 * and cookies remain managed by the Host.
 */
type RcpSessionEntry = {
  session: rcp.Session;
  inFlight: number;
  retired: boolean;
  closed: boolean;
};

class RcpSessionPool {
  entry: RcpSessionEntry | undefined = undefined;
  invalidationRegistered: boolean = false;
}

export class HttpExecuteHost {
  private static readonly reportedDiagnostics: Set<string> = new Set();
  private static readonly rcpPool: RcpSessionPool = new RcpSessionPool();
  static readonly instance: HttpExecuteHost = new HttpExecuteHost();
  private readonly activeByRequestId = new HttpActiveRequests<DeadlineState>();
  private readonly sourceDiagnosticsByRequestId = new Map<number, SourceHttpDiagnosticRecord[]>();
  private runtimeEpoch: number = 0;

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

  /** Keep text response bytes separate from metadata and publish opted-in binary assets. */
  async executeForCore(
    params: JsonObject,
    requestId: number,
    operationId: number,
    bridge?: ReaderCoreAssetBridge,
    isCancelled?: () => boolean,
    sourceCheck: boolean = false,
  ): Promise<JsonObject> {
    const completion: CoreHttpCompletion = {
      assetSink: bridge === undefined ? undefined : { bridge, requestId, operationId },
    };
    return this.executeRequest(params, requestId, isCancelled, sourceCheck, undefined, completion);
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
    coreCompletion?: CoreHttpCompletion,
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
    const requestEpoch = this.runtimeEpoch;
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
          this.cancelDeadline(deadline, 'http.execute: cancelled by caller', 'CANCELLED');
          return;
        }
        cancellationPoll = setTimeout(pollCancellation, 50);
      };
      pollCancellation();
    }
    try {
      // Native cancellation can settle late. The deadline releases the caller
      // while the in-flight session lease remains owned until native settles.
      const response = await Promise.race([
        this.requestAfterTargetValidation(
          requestUrl, parsedMethod, headers, body, requestCharset,
          maxRedirects, retry, deadline, useCookieJar ? sessionId : null,
          coreCompletion,
        ),
        deadline.expired,
      ]);
      if (requestEpoch === this.runtimeEpoch) {
        this.recordSourceDiagnostic(
          diagnostic,
          parsedMethod.wireMethod,
          requestUrl,
          diagnosticStartedAt,
          response,
        );
      }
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
      if (requestEpoch === this.runtimeEpoch) {
        this.recordSourceDiagnostic(
          diagnostic,
          parsedMethod.wireMethod,
          requestUrl,
          diagnosticStartedAt,
          undefined,
          errorMessageOf(error),
        );
      }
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
      this.cancelDeadline(state, 'http.execute: cancelled by Core request', 'CANCELLED');
    });
  }

  /** Clear per-runtime diagnostics and cancel any remaining in-flight requests on runtime close. */
  clearRuntimeState(): void {
    this.runtimeEpoch += 1;
    this.sourceDiagnosticsByRequestId.clear();
    this.activeByRequestId.drainAll((state: DeadlineState): void => {
      this.cancelDeadline(state, 'http.execute: runtime closed', 'CANCELLED');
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
    const metadata = (response?.['metadata'] as JsonObject | undefined) ?? response;
    const statusCode = metadata?.['status'];
    const finalUrl = metadata?.['finalUrl'];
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
      activeRcpCancel: null,
      timer: undefined,
      expired,
      rejectExpired: rejectDeadline,
    };
    state.timer = setTimeout((): void => {
      this.cancelDeadline(state, 'http.execute: exceeded total deadline', 'TIMEOUT');
    }, deadlineMs);
    return state;
  }

  private controlError(state: DeadlineState, fallbackCode: HttpControlErrorCode, fallbackMessage: string): HttpExecuteControlError {
    const code: HttpControlErrorCode = state.failureCode ?? fallbackCode;
    return new HttpExecuteControlError(code, state.failureReason ?? fallbackMessage);
  }

  private cancelDeadline(state: DeadlineState, message: string, code: HttpControlErrorCode = 'CANCELLED'): void {
    if (state.cancelled) {
      return;
    }
    state.cancelled = true;
    state.failureCode = code;
    state.failureReason = message;
    const cancelRequest = state.activeRcpCancel;
    state.activeRcpCancel = null;
    cancelRequest?.();
    state.rejectExpired(new HttpExecuteControlError(code, message));
  }

  private disposeDeadline(state: DeadlineState): void {
    if (state.timer !== undefined) {
      clearTimeout(state.timer);
      state.timer = undefined;
    }
  }

  private assertWithinDeadline(state: DeadlineState): void {
    if (state.cancelled || state.deadlineAt - Date.now() <= 0) {
      throw this.controlError(state, state.cancelled ? 'CANCELLED' : 'TIMEOUT', 'http.execute: exceeded total deadline');
    }
  }

  private raceDeadline<T>(operation: Promise<T>, state: DeadlineState): Promise<T> {
    // Session.cancel() may settle after the public deadline.
    const expiry: Promise<T> = state.expired.then((): T => {
      throw this.controlError(state, 'TIMEOUT', 'http.execute: exceeded total deadline');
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
    coreCompletion?: CoreHttpCompletion,
  ): Promise<JsonObject> {
    this.assertWithinDeadline(deadline);
    requireHttpsIfNeeded(url, deadline);
    rejectPrivateNetworkUrl(url, deadline.webDavOrigin === true);
    this.assertWithinDeadline(deadline);
    return this.requestWithPolicy(url, method, headers, body, requestCharset, maxRedirects, retry, deadline, sessionId, coreCompletion);
  }

  private isRetryableHttpFailure(error: unknown): boolean {
    if (error instanceof SourceHttpTransportError) {
      return error.retryable;
    }
    if (error instanceof NetworkEnvironmentError) {
      return error.retryable && (error.details.operation === 'session.create' ||
        (error.details.phase === 'route' && error.details.operation === 'networkSwitch'));
    }
    const message = errorMessageOf(error).toLowerCase();
    return !(
      message.includes('cancelled') ||
      message.includes('exceeded redirect limit') ||
      message.includes('cross-origin redirect') ||
      message.includes('private') ||
      message.includes('httpsonly') ||
      message.includes('response exceeds') ||
      message.includes('binary consumer requires')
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
    coreCompletion?: CoreHttpCompletion,
  ): Promise<JsonObject> {
    const attempts = retry === null ? 1 : Math.max(1, Math.floor(retry.maxAttempts));
    let lastError: Error | null = null;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      this.assertWithinDeadline(deadline);
      try {
        return await this.requestRedirectChain(
          url, method, headers, body, requestCharset, maxRedirects, deadline, sessionId, coreCompletion,
        );
      } catch (error) {
        if (deadline.cancelled) {
          throw this.controlError(deadline, 'CANCELLED', 'http.execute: cancelled');
        }
        lastError = error instanceof Error ? error : new Error(errorMessageOf(error));
        if (attempt >= attempts || !this.isRetryableHttpFailure(error)) {
          break;
        }
        const remaining = deadline.deadlineAt - Date.now();
        if (remaining <= 0) {
          throw this.controlError(deadline, 'TIMEOUT', 'http.execute: exceeded total deadline');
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
    if (!this.admitDiagnostic(key)) return;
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
    if (code === undefined) return;
    const key = `request.dispatch:${code}`;
    if (!this.admitDiagnostic(key)) return;
    hilog.error(LOG_DOMAIN, 'Reader', 'http.execute native failure phase=transport stage=request.dispatch code=%{public}d', code);
  }

  private admitDiagnostic(key: string): boolean {
    const reported = HttpExecuteHost.reportedDiagnostics;
    if (reported.size >= 16 || reported.has(key)) return false;
    reported.add(key);
    return true;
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
    coreCompletion?: CoreHttpCompletion,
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
        currentUrl, currentMethod, effectiveHeaders, currentBody, requestCharset, deadline, coreCompletion !== undefined,
      );
      this.assertWithinDeadline(deadline);
      if (sessionId !== null) {
        const setCookies = headerValues(response.rawHeaders, 'set-cookie');
        const stored = await CookieSessionStore.instance.storeResponseCookies(
          sessionId, currentUrl, setCookies, deadline.cookieGeneration,
        );
        observedCookies.push(...stored);
      }
      const location = headerValue(response.headers, 'location');
      if (!isRedirectStatus(response.status) || location === null || maxRedirects === 0) {
        this.assertWithinDeadline(deadline);
        if (coreCompletion !== undefined) {
          return buildCoreHttpResponse(
            response, currentUrl, redirects, observedCookies, sessionId, requestCharset, coreCompletion.assetSink,
            (): void => this.assertWithinDeadline(deadline),
          );
        }
        return buildResponse(
          response, currentUrl, redirects, observedCookies, sessionId, requestCharset, deadline.binarySink,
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
  }

  private acquireRcpSession(): RcpSessionEntry {
    const pool = HttpExecuteHost.rcpPool;
    if (!pool.invalidationRegistered) {
      pool.invalidationRegistered = true;
      registerNetworkMetadataInvalidatedListener((): void => {
        HttpExecuteHost.retireRcpSession();
      });
    }
    const existing = pool.entry;
    if (existing !== undefined) {
      existing.inFlight += 1;
      return existing;
    }
    if (typeof canIUse === 'function' && !canIUse('SystemCapability.Collaboration.RemoteCommunication')) {
      throw new NetworkEnvironmentError('transport', '当前系统无法使用 HTTP 会话', 'session.create', false);
    }
    try {
      const entry: RcpSessionEntry = {
        session: rcp.createSession({
          connectionConfiguration: {
            maxConnectionsPerHost: 6,
            maxTotalConnections: 64,
          },
        }),
        inFlight: 1,
        retired: false,
        closed: false,
      };
      pool.entry = entry;
      return entry;
    } catch (error) {
      throw NetworkEnvironmentError.fromPlatform('transport', '无法建立 HTTP 会话，请稍后重试', 'session.create', error);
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
    entry.inFlight -= 1;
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
    if (platformCode === 1007900993 || platformCode === 1007900999 || error instanceof TypeError) {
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
    completesCoreRequest: boolean,
  ): Promise<HopResponse> {
    this.assertWithinDeadline(deadline);
    const target = await this.raceDeadline(prepareNetworkTarget(requestUrl, deadline.webDavOrigin === true), deadline);
    this.assertWithinDeadline(deadline);
    const response = await this.singleHopRcp(
      this.acquireRcpSession(), requestUrl, method, headers, body, requestCharset, deadline, target,
    );
    if (!completesCoreRequest && target.route === 'systemProxy' && response.status === 407) {
      throw new NetworkEnvironmentError('transport', '系统代理需要认证，请在代理设置中完成认证后重试');
    }
    return response;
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
  ): Promise<HopResponse> {
    const session = sessionEntry.session;
    let stage = 'request.payload';
    let cancelRequest: (() => void) | null = null;
    let retireSession = false;
    try {
      this.assertWithinDeadline(deadline);
      const effectiveHeaders = copyHeaders(headers);
      const payload: string | ArrayBuffer | undefined = deadline.rawBinaryPayload !== undefined ?
        deadline.rawBinaryPayload : requestPayload(body, requestCharset, effectiveHeaders);
      const remaining = deadline.deadlineAt - Date.now();
      if (remaining <= 0) {
        throw this.controlError(deadline, 'TIMEOUT', 'http.execute: exceeded total deadline');
      }
      const activeReq = new rcp.Request(
        requestUrl,
        method.wireMethod as rcp.HttpMethod,
        effectiveHeaders as rcp.RequestHeaders,
        payload,
      );
      const maxResponseBytes = deadline.responseMaxBytes ?? deadline.binarySink?.maxBytes ?? MAX_RESPONSE_BYTES;
      const receivedChunks: ArrayBuffer[] = [];
      let receivedBytes = 0;
      let streamedBody = false;
      let observedStatusCode: number | undefined = undefined;
      let byteLimitError: Error | undefined = undefined;
      const connectMs = Math.max(1, Math.min(deadline.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS, remaining));
      const transferMs = Math.max(1, Math.min(DEFAULT_READ_TIMEOUT_MS, remaining));
      let cancelRequested = false;
      cancelRequest = (): void => {
        if (cancelRequested) return;
        cancelRequested = true;
        try {
          session.cancel(activeReq);
        } catch (_) {
          // Keep the cancellation or byte-limit failure when native already settled.
        }
      };
      const stopOnLimit = (message: string): void => {
        byteLimitError = new Error(message);
        receivedChunks.length = 0;
        cancelRequest?.();
      };
      const transfer: rcp.TransferConfiguration = { autoRedirect: false, timeout: { connectMs, transferMs } };
      if (deadline.webDavOrigin === true || target.route === 'systemSynthetic') {
        // Use a fresh connection for saved endpoints and route-scoped synthetic addresses.
        transfer.connectionReusePolicy = 'forbidden';
      }
      const config: rcp.Configuration = {
        transfer,
        tracing: {
          httpEventsHandler: {
            onStatusCodeReceive: (statusCode: number): void => {
              observedStatusCode = statusCode;
            },
            onHeaderReceive: (headers: rcp.ResponseHeaders): void => {
              if (byteLimitError !== undefined || deadline.cancelled || observedStatusCode === undefined ||
                !this.responsePermitsBody(method, observedStatusCode)) return;
              const declaredLength = headerValue(flattenHeaders(headers as Object), 'content-length');
              if (declaredLength !== null && /^\d+$/.test(declaredLength.trim()) &&
                Number(declaredLength.trim()) > maxResponseBytes) {
                stopOnLimit(`http.execute: declared response exceeds ${maxResponseBytes} byte limit`);
              }
            },
            onDataReceive: (incomingData: ArrayBuffer): number => {
              const byteLength = incomingData.byteLength;
              if (deadline.cancelled || byteLimitError !== undefined || byteLength === 0) return byteLength;
              streamedBody = true;
              if (byteLength > maxResponseBytes - receivedBytes) {
                stopOnLimit(`http.execute: response exceeds ${maxResponseBytes} byte limit`);
                return byteLength;
              }
              receivedChunks.push(incomingData.slice(0));
              receivedBytes += byteLength;
              return byteLength;
            },
          },
        },
        proxy: 'no-proxy',
      };
      const isNumericHost = target.host.includes(':') || /^[0-9.]+$/.test(target.host);
      if (target.route === 'systemProxy') {
        if (target.proxyUrl === undefined) {
          throw new NetworkEnvironmentError('route', '系统代理配置尚未就绪，请稍后重试', 'proxy.snapshot');
        }
        config.proxy = { url: target.proxyUrl };
      } else if (!isNumericHost) {
        config.dns = {
          dnsRules: [{
            host: target.host,
            port: this.urlPortForDnsRule(requestUrl),
            ipAddresses: target.addresses,
          }],
          happyEyeballOnDnsRule: true,
        };
      }
      if (deadline.allowInsecureWebDavTls === true) {
        config.security = { remoteValidation: 'skip' };
      }
      activeReq.configuration = config;
      deadline.activeRcpCancel = cancelRequest;
      let response: rcp.Response;
      stage = 'request.dispatch';
      try {
        response = await session.fetch(activeReq);
      } catch (error) {
        if (byteLimitError !== undefined) throw byteLimitError;
        if (deadline.cancelled) {
          throw this.controlError(deadline, 'CANCELLED', errorMessageOf(error));
        }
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
      this.assertWithinDeadline(deadline);
      let rawBody = response.body;
      if (streamedBody) {
        rawBody = receivedChunks.length === 1 ? receivedChunks[0] : this.assembleResponse(receivedChunks, receivedBytes);
      }
      stage = 'response.headers';
      return this.finalizeHopResponse(response.statusCode, response.headers as Object, rawBody, method, maxResponseBytes);
    } catch (error) {
      this.reportTypeError(error, stage);
      throw error;
    } finally {
      if (deadline.activeRcpCancel === cancelRequest) deadline.activeRcpCancel = null;
      HttpExecuteHost.releaseRcpSession(sessionEntry, retireSession);
    }
  }

  private assembleResponse(chunks: ArrayBuffer[], size: number): ArrayBuffer {
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(new Uint8Array(chunk), offset);
      offset += chunk.byteLength;
    }
    return bytes.buffer;
  }

  private responsePermitsBody(method: ParsedMethod, status: number): boolean {
    return method.wireMethod !== 'HEAD' && status >= 200 &&
      status !== 204 && status !== 205 && status !== 304 && !isRedirectStatus(status);
  }

  private finalizeHopResponse(
    statusCode: number,
    rawHeaders: Object,
    rawResult: unknown,
    method: ParsedMethod,
    maxResponseBytes: number,
  ): HopResponse {
    const headers = flattenHeaders(rawHeaders);
    const declaredLength = headerValue(headers, 'content-length');
    if (this.responsePermitsBody(method, statusCode) && declaredLength !== null &&
      /^\d+$/.test(declaredLength.trim()) && Number(declaredLength) > maxResponseBytes) {
      throw new Error(`http.execute: declared response exceeds ${maxResponseBytes} byte limit`);
    }
    let bytes: Uint8Array;
    if (rawResult instanceof ArrayBuffer) {
      bytes = new Uint8Array(rawResult);
    } else if (rawResult instanceof Uint8Array) {
      bytes = rawResult;
    } else if ((rawResult === undefined || rawResult === null || rawResult === '') &&
      Number.isInteger(statusCode) && statusCode >= 100 && statusCode <= 599) {
      bytes = new Uint8Array(0);
    } else {
      throw new Error(`http.execute: platform did not return raw response bytes (status=${statusCode})`);
    }
    if (bytes.byteLength > maxResponseBytes) {
      throw new Error(`http.execute: response exceeds ${maxResponseBytes} byte limit`);
    }
    return { status: statusCode, headers, rawHeaders, bytes };
  }
}
