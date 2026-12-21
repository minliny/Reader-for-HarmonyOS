import {
  NetworkEnvironmentError,
  prepareNetworkTarget,
  registerNetworkMetadataInvalidatedListener,
  type NetworkTarget,
} from './NetworkRoutePolicy';
import { httpUrlHostname, redactedHttpUrl } from './HttpTransportPolicy';
import { approvedInteractiveSubresourceUrls, isBlockedInteractiveHost } from './InteractiveNetworkPolicy';
import { arkWebEvaluationReady, arkWebMatchesLoadedHtml, arkWebUrlDisposition, ArkWebJobQueue, ArkWebProxyAdmission, type ArkWebProxyAttempt } from './ArkWebAdmission';
import systemDateTime from '@ohos.systemDateTime';
import webview from '@ohos.web.webview';
import { WebNetErrorList } from '@ohos.web.netErrorList';
import type { JsonObject } from '@reader/core-harmony';
import {
  type ArkWebCookieSeed,
  type ArkWebObservedCookie,
  CookieSessionStore,
} from './CookieSessionStore';
import {
  interactiveCookieDomainScopes,
  isInteractiveCookieDomainScope,
} from './CookieSecurityPolicy';

import {
  assertInteractiveLoginUrl,
  InteractiveLoginUrlError,
} from '../../common/SourceLoginSession';
import {
  registerArkWebExecutionHost,
  type ArkWebExecutionHostPort,
  type ArkWebInteractiveHistory,
  type ArkWebInteractiveNavigation,
  type ArkWebInteractiveNavigationError,
  type ArkWebInteractiveNavigationErrorKind,
  type ArkWebLoginClearOutcome,
  type ArkWebPresentation,
  type ArkWebSurface,
} from '../../common/network/ArkWebExecutionPort';
export {
  type ArkWebInteractiveHistory,
  type ArkWebInteractiveNavigation,
  type ArkWebInteractiveNavigationError,
  type ArkWebInteractiveNavigationErrorKind,
  type ArkWebLoginClearOutcome,
  type ArkWebPresentation,
  type ArkWebSurface,
};

const DEFAULT_TIMEOUT_MS = 30000;
const MAX_TIMEOUT_MS = 10 * 60 * 1000;
const PAGE_SETTLE_MS = 500;
const PROXY_ACK_TIMEOUT_MS = 5000;
const SCRIPT_RETRY_MS = 500;
const MAX_SCRIPT_EVALUATION_ATTEMPTS = 200;
const MAX_INTERACTIVE_CLEAR_RETRIES = 5;
const MAX_REQUEST_HEADERS = 64;
const MAX_HEADER_NAME_LENGTH = 256;
const MAX_HEADER_VALUE_LENGTH = 16 * 1024;
const MAX_HEADER_BYTES = 64 * 1024;
const MAX_RESOURCE_EVENTS = 128;
const MAX_RESOURCE_URL_CHARS = 16 * 1024;
const MAX_RESOURCE_TOTAL_CHARS = 512 * 1024;
const MAX_RESOURCE_MATCHER_CHARS = 64 * 1024;

type ArkWebResourceCapture = {
  promise: Promise<string>;
  resolve: (url: string) => void;
  reject: (error: unknown) => void;
  tail: Promise<void>;
  settled: boolean;
  count: number;
  totalChars: number;
  deadlineTimer?: number;
  initializationTimer?: number;
  initializationScheduled: boolean;
  overflowQueued: boolean;
};

type ArkWebDocument = {
  kind: 'html' | 'url';
  body?: string;
  url?: string;
  baseUrl?: string;
};

type ArkWebJob = {
  surface?: ArkWebSurface;
  requestId: number;
  operationId: number;
  document: ArkWebDocument;
  javaScript: string;
  headers: Array<webview.WebHeader>;
  settleDelayMillis: number;
  profileId?: string;
  cookieGeneration?: number;
  deadlineAt: number;
  cancelled: boolean;
  networkDenied?: boolean;
  pinnedHost?: string;
  pinnedHosts: Set<string>;
  pendingRedirectUrls: Map<string, number>;
  subresourceUrls?: string[];
  route?: NetworkTarget;
  proxyLease?: ArkWebProxyLease;
  nativeFailure?: ArkWebHostFailure | NetworkEnvironmentError;
  httpFailure?: ArkWebHostFailure;
  loadStarted?: boolean;
  waitRejectors: Set<(error: unknown) => void>;
  waitWakeups: Set<() => void>;
  pageReadyAt: number;
  finalUrl?: string;
  interactive: boolean;
  interactiveLoadingUrl?: string;
  interactiveStoppedUrl?: string;
  interactiveStopAbortPending?: boolean;
  navigationGeneration: number;
  activeNavigationUrl?: string;
  activeNavigationCompleted?: boolean;
  expectingHistoryPageBegin?: boolean;
  interactiveCommitted?: boolean;
  cookieCommitStarted?: boolean;
  confirmationGuard?: () => void;
  currentLoadBegun?: boolean;
  supersededNavigations: Array<{ url: string; generation: number; abortConsumed?: boolean }>;
  prePinRedirectAbort?: { url: string; generation: number };
  interactiveAdmissionGeneration?: number;
  interactiveError?: ArkWebInteractiveNavigationError;
  interactiveRetryUrl?: string;
  interactiveCurrent?: () => boolean;
  clearInteractiveSession?: () => Promise<ArkWebLoginClearOutcome>;
  clearRequested?: boolean;
  clearOutcome?: ArkWebLoginClearOutcome;
  presentationTitle: string;
  userFinished: boolean;
  requireCodeInput?: boolean;
  userCode?: string;
  resourceUrlMatcherJavaScript?: string;
  resourceCapture?: ArkWebResourceCapture;
  /** Main-frame hosts observed by this one user-triggered interactive job. */
  observedHosts: Set<string>;
};

type ArkWebSurfaceLease = {
  surface: ArkWebSurface;
  attached: boolean;
  retired: boolean;
};

type ArkWebProxyLease = {
  direct: boolean;
  admission: ArkWebProxyAdmission;
  releaseRequested: boolean;
  restoreFailed?: boolean;
  error?: NetworkEnvironmentError;
  listeners: Set<() => void>;
};

interface ArkWebDnsPin {
  host: string;
  ttlMs: number;
  expiresAt?: number;
  expiryTimer?: number;
}

export type ArkWebDiagnosticEvent = {
  kind: string;
  at: number;
  requestId?: number;
  url?: string;
};

type ArkWebHostFailure = {
  code: string;
  message: string;
  retryable: boolean;
  details: JsonObject;
};

/**
 * Host-owned, serialized ArkWeb executor. The mounted ArkUI Web component is
 * only a platform surface; Core supplies document/script/profile semantics
 * and receives the typed result. An incognito ArkWeb jar is cleared and
 * hydrated from CookieSessionStore per job, preventing cross-source leakage
 * and keeping AssetStore as the sole persistent credential authority.
 */
export class ArkWebExecutor implements ArkWebExecutionHostPort {
  static readonly instance: ArkWebExecutor = new ArkWebExecutor();

  private publicFixture: boolean = false;
  private surfaceLease: ArkWebSurfaceLease | undefined = undefined;
  private nextSurfaceId: number = 1;
  private proxyLease: ArkWebProxyLease | undefined = undefined;
  private ownedDnsPins: Map<string, ArkWebDnsPin> = new Map<string, ArkWebDnsPin>();
  private surfaceListener: ((surface: ArkWebSurface | undefined) => void) | undefined = undefined;
  /** Operations are keyed by their unique operationId; requestId only indexes them for cancellation. */
  private jobs: Map<number, ArkWebJob> = new Map<number, ArkWebJob>();
  private requestOperations: Map<number, Set<number>> = new Map<number, Set<number>>();
  private nextOperationId: number = 1;
  private active: ArkWebJob | undefined = undefined;
  private readonly jobQueue = new ArkWebJobQueue<JsonObject>();
  private presentationListener: ((presentation: ArkWebPresentation) => void) | undefined = undefined;
  private diagnosticObserver: ((event: ArkWebDiagnosticEvent) => void) | undefined = undefined;

  constructor() {
    registerNetworkMetadataInvalidatedListener((): void => {
      this.handleNetworkMetadataInvalidated();
    });
  }

  private isProxyLeaseRetired(lease: ArkWebProxyLease): boolean {
    return lease.admission.phase === 'retired';
  }

  private handleNetworkMetadataInvalidated(): void {
    try {
      this.clearOwnedDnsPin();
    } catch (_) {
      // Keep failed pins retained so the next run retries clearHostIP or TTL expiry removes them.
    }
    const active = this.active;
    if (active !== undefined) {
      active.pinnedHosts.clear();
      active.pinnedHost = undefined;
      active.route = undefined;
      active.pendingRedirectUrls.clear();
      if (active.nativeFailure === undefined) {
        this.failNativeJob(
          active,
          new NetworkEnvironmentError('route', '网络环境已变化，请稍后重试', 'network.routeChanged'),
        );
      }
    }
    const lease = this.proxyLease;
    if (lease === undefined) return;
    if (this.isProxyLeaseRetired(lease)) {
      this.proxyLease = undefined;
      return;
    }
    this.releaseProxyLease(lease);
    if (this.proxyLease === lease && this.isProxyLeaseRetired(lease)) {
      this.proxyLease = undefined;
    }
  }

  disableForPublicFixture(): void {
    this.publicFixture = true;
  }

  attachDiagnosticObserver(observer: (event: ArkWebDiagnosticEvent) => void): void {
    this.diagnosticObserver = observer;
  }

  detachDiagnosticObserver(observer: (event: ArkWebDiagnosticEvent) => void): void {
    if (this.diagnosticObserver === observer) this.diagnosticObserver = undefined;
  }

  observeDiagnosticPageBegin(url: string, surface: ArkWebSurface): boolean {
    const current = this.isSurfaceCurrent(surface);
    const job = this.active;
    if (!current || job === undefined || job.loadStarted !== true) {
      this.emitDiagnostic(current ? 'pageBegin' : 'pageBeginDiscarded', surface, url);
      return false;
    }
    const host = httpUrlHostname(url);
    const hostAllowed = host !== undefined && (job.interactive ? job.pinnedHosts.has(host) : host === job.pinnedHost);
    if (!hostAllowed) {
      this.emitDiagnostic('pageBeginDiscarded', surface, url);
      return false;
    }
    const activeHost = job.activeNavigationUrl === undefined ? undefined : httpUrlHostname(job.activeNavigationUrl);
    const sameHostRevisitAfterCompletion =
      job.interactive &&
      job.activeNavigationCompleted === true &&
      activeHost === host;
    const staleSuperseded = url !== job.activeNavigationUrl && !job.expectingHistoryPageBegin &&
      !sameHostRevisitAfterCompletion && (
      this.hasSupersededNavigation(job, url) ||
      (job.activeNavigationUrl !== undefined && activeHost !== host && job.activeNavigationCompleted === true) ||
      (job.activeNavigationUrl === undefined && job.interactiveStoppedUrl === url)
    );
    if (staleSuperseded) {
      this.emitDiagnostic('pageBeginDiscarded', surface, url);
      return false;
    }
    if (job.interactive) this.observeInteractiveHost(job, url);
    this.emitDiagnostic('pageBegin', surface, url);
    job.expectingHistoryPageBegin = false;
    let presentationDirty = this.isInteractiveAdmissionPending(job);
    if (job.activeNavigationUrl !== url) {
      this.removeSupersededNavigation(job, url);
      if (job.activeNavigationUrl !== undefined) {
        this.markSupersededNavigation(job, job.activeNavigationUrl, job.navigationGeneration);
      }
      job.navigationGeneration += 1;
      job.activeNavigationUrl = url;
      if (job.prePinRedirectAbort?.generation !== job.navigationGeneration) {
        job.prePinRedirectAbort = undefined;
      }
      if (!job.interactive) {
        job.httpFailure = undefined;
      }
      presentationDirty = true;
    } else if (job.activeNavigationCompleted === true) {
      job.navigationGeneration += 1;
      job.prePinRedirectAbort = undefined;
      presentationDirty = true;
    }
    job.currentLoadBegun = true;
    job.activeNavigationCompleted = false;
    job.interactiveAdmissionGeneration = undefined;
    if (job.interactive && job.interactiveCommitted) {
      this.resetInteractiveCommit(job);
      this.wakeInteractiveWait(job);
    }
    if (job.interactive && job.interactiveError !== undefined && job.interactiveError.generation !== job.navigationGeneration) {
      job.interactiveError = undefined;
      job.interactiveRetryUrl = undefined;
      presentationDirty = true;
    }
    job.pageReadyAt = 0;
    if (job.interactive) {
      job.interactiveLoadingUrl = url;
      if (presentationDirty) this.publishInteractivePresentation(job);
    }
    return true;
  }

  onSameDocumentNavigation(url: string, surface: ArkWebSurface): void {
    const job = this.active;
    if (!this.isSurfaceCurrent(surface) || job?.interactive !== true ||
      job.pinnedHost === undefined) return;
    const host = httpUrlHostname(url);
    if (host === undefined || !job.pinnedHosts.has(host)) return;
    const activeHost = job.activeNavigationUrl === undefined ? undefined : httpUrlHostname(job.activeNavigationUrl);
    const matchesActiveContext = activeHost !== undefined
      ? activeHost === host
      : (job.expectingHistoryPageBegin === true || this.isInteractiveAdmissionPending(job)) &&
        job.observedHosts.has(host);
    if (!matchesActiveContext) return;
    this.observeInteractiveHost(job, url);
    this.removeSupersededNavigation(job, url);
    job.interactiveStoppedUrl = undefined;
    job.interactiveStopAbortPending = false;
    job.finalUrl = url;
    this.transitionInteractiveNavigation(job, {
      activeUrl: url,
      loadingUrl: undefined,
      completed: true,
      clearError: true,
      pageReadyAt: Date.now() + PAGE_SETTLE_MS + job.settleDelayMillis,
    });
  }

  private emitDiagnostic(kind: string, job?: ArkWebJob | ArkWebSurface, url?: string): void {
    // Optional observer is mounted only by the guarded diagnostic page. It
    // must never change production completion or selection behavior.
    try { this.diagnosticObserver?.({ kind, at: Date.now(), requestId: job?.requestId, url }); } catch (_) { /* Diagnostic observer failure must not affect ArkWeb execution. */ }
  }

  attachPresentation(listener: (presentation: ArkWebPresentation) => void): void {
    this.presentationListener = listener;
    listener({
      surfaceId: this.active?.surface?.id ?? 0,
      visible: this.active?.interactive === true,
      title: this.active?.presentationTitle ?? '',
      navigationPending: this.active !== undefined && this.isInteractiveAdmissionPending(this.active),
      navigationError: this.active?.interactive === true ? this.active.interactiveError : undefined,
    });
  }

  detachPresentation(listener: (presentation: ArkWebPresentation) => void): void {
    if (this.presentationListener === listener) {
      this.presentationListener = undefined;
    }
  }

  attachSurfaceHost(listener: (surface: ArkWebSurface | undefined) => void): void {
    this.surfaceListener = listener;
    const surface = this.active?.surface;
    listener(surface !== undefined && this.isSurfaceCurrent(surface) ? surface : undefined);
  }

  detachSurfaceHost(listener: (surface: ArkWebSurface | undefined) => void): void {
    if (this.surfaceListener !== listener) return;
    this.surfaceListener = undefined;
    const lease = this.surfaceLease;
    if (lease !== undefined) {
      lease.retired = true;
      const job = this.active;
      if (job?.surface === lease.surface) this.cancel(job.requestId);
    }
  }

  attachController(surface: ArkWebSurface): void {
    const lease = this.surfaceLease;
    if (lease?.surface !== surface || lease.retired || this.active?.surface !== surface || this.active.cancelled) {
      try { surface.controller.stop(); } catch (_) { /* Controller may already be detached or destroyed. */ }
      return;
    }
    lease.attached = true;
    if (this.active !== undefined) this.wakeInteractiveWait(this.active);
  }

  detachController(surface: ArkWebSurface): void {
    const lease = this.surfaceLease;
    if (lease?.surface !== surface) return;
    lease.attached = false;
    lease.retired = true;
    const job = this.active;
    if (job !== undefined) this.wakeInteractiveWait(job);
    if (job?.surface === surface) {
      this.cancel(job.requestId);
      this.rejectResourceCapture(job, this.hostFailure('CANCELLED', 'ArkWeb controller detached', false, { phase: 'resource' }));
    }
  }

  isSurfaceCurrent(surface: ArkWebSurface): boolean {
    return this.surfaceLease?.surface === surface && !this.surfaceLease.retired &&
      this.active?.surface === surface && !this.active.cancelled &&
      this.active.nativeFailure === undefined;
  }

  /** Documents and explicitly approved dependencies are validated before loading.
   * Interactive GET redirects must pass a separate admission before reloading.
   */
  blockNetworkUrl(value: string, surface: ArkWebSurface, mainFrame: boolean, method?: string): boolean {
    if (!this.isSurfaceCurrent(surface)) return true;
    const job = this.active;
    const disposition = arkWebUrlDisposition(value, job?.pinnedHost, mainFrame, job?.loadStarted !== true);
    const host = httpUrlHostname(value);
    if (host === undefined) return disposition !== 'allow' &&
      !(mainFrame && job !== undefined && this.matchesHostInlineLoad(job, value));
    if (isBlockedInteractiveHost(host)) return true;
    if (job?.interactive === true) {
      if (job.pinnedHosts.has(host)) {
        if (mainFrame) {
          job.observedHosts.add(host);
          if (value !== job.activeNavigationUrl || job.activeNavigationCompleted === true) {
            this.markSupersededNavigation(job, job.activeNavigationUrl ?? job.interactiveLoadingUrl, job.navigationGeneration);
            this.beginNavigation(job, value, true);
          }
        }
        return false;
      }
      if (mainFrame && method?.trim().toUpperCase() === 'GET') {
        void this.admitInteractiveRedirect(job, surface, value);
      }
      return true;
    }
    if (disposition === 'denyPage' && this.active !== undefined) {
      this.active.networkDenied = true;
      this.rejectResourceCapture(this.active, this.hostFailure('NETWORK_POLICY_DENIED', '书源网页请求了不允许的网络地址', false, { phase: 'resource' }));
      try { surface.controller.stop(); } catch (_) { /* Controller may already be detached during deny cleanup. */ }
    } else if (disposition === 'allow' && mainFrame && job !== undefined) {
      if (value !== job.activeNavigationUrl || job.activeNavigationCompleted === true) {
        this.markSupersededNavigation(job, job.activeNavigationUrl, job.navigationGeneration);
        this.beginNavigation(job, value, false);
      }
    }
    return disposition !== 'allow';
  }

  private matchesHostInlineLoad(job: ArkWebJob, url: string): boolean {
    return job.loadStarted === true && job.document.kind === 'html' && job.document.baseUrl === undefined &&
      job.document.body !== undefined && job.finalUrl === undefined && arkWebMatchesLoadedHtml(url, job.document.body);
  }

  private async admitInteractiveRedirect(job: ArkWebJob, surface: ArkWebSurface, targetUrl: string): Promise<void> {
    if (!this.isSurfaceCurrent(surface) || this.active !== job || job.cancelled || job.nativeFailure !== undefined) return;
    if (job.pendingRedirectUrls.get(targetUrl) === job.navigationGeneration) return;
    // Blocking the unpinned redirect and replacing the prior frame causes Chromium
    // to emit ERR_ABORTED (-3) for either the prior navigation or the pre-pin target.
    this.markSupersededNavigation(job, job.interactiveLoadingUrl ?? job.activeNavigationUrl, job.navigationGeneration);
    const admissionGeneration = job.navigationGeneration + 1;
    let loadGeneration = admissionGeneration;
    job.pendingRedirectUrls.set(targetUrl, admissionGeneration);
    this.transitionInteractiveNavigation(job, {
      activeUrl: undefined,
      loadingUrl: targetUrl,
      admissionGeneration,
      clearError: true,
    });
    try {
      await this.pinDocumentTarget(job, targetUrl, true, surface, admissionGeneration);
      if (!this.isSurfaceCurrent(surface) || this.active !== job || job.cancelled ||
        job.nativeFailure !== undefined || job.navigationGeneration !== admissionGeneration) return;
      this.beginNavigation(job, targetUrl, false);
      loadGeneration = job.navigationGeneration;
      job.prePinRedirectAbort = { url: targetUrl, generation: loadGeneration };
      surface.controller.loadUrl(targetUrl, job.headers);
    } catch (error) {
      if (this.isSurfaceCurrent(surface) && this.active === job && !job.cancelled &&
        job.nativeFailure === undefined && job.navigationGeneration === loadGeneration) {
        job.interactiveAdmissionGeneration = undefined;
        const errorCode = error instanceof NetworkEnvironmentError &&
          typeof error.details?.platformCode === 'number' &&
          Number.isSafeInteger(error.details.platformCode)
          ? error.details.platformCode
          : WebNetErrorList.ERR_FAILED;
        this.recordInteractiveError(job, targetUrl, errorCode, 'network');
      }
    } finally {
      if (job.pendingRedirectUrls.get(targetUrl) === admissionGeneration) {
        job.pendingRedirectUrls.delete(targetUrl);
      }
      if (this.active === job && !job.cancelled && job.nativeFailure === undefined &&
        job.interactiveAdmissionGeneration === admissionGeneration) {
        job.interactiveAdmissionGeneration = undefined;
        this.publishInteractivePresentation(job);
      }
    }
  }

  private async pinDocumentTarget(
    job: ArkWebJob,
    value: string,
    observeHost: boolean = true,
    surface?: ArkWebSurface,
    expectedGeneration?: number,
  ): Promise<void> {
    this.requireHttpUrl(value);
    const host = httpUrlHostname(value)!;
    // IP literals still select the system route. Otherwise a public literal
    // could accidentally bypass PAC/exclusion handling in the Web transport.
    const target = await this.waitForOperation(job, prepareNetworkTarget(value));
    this.assertCurrent(job);
    if (this.active !== job || (surface !== undefined && !this.isSurfaceCurrent(surface))) {
      throw this.hostFailure('CANCELLED', 'webview.evaluateJavaScript cancelled', false,
        { phase: 'runtime', requestId: job.requestId });
    }
    if (expectedGeneration !== undefined && job.navigationGeneration !== expectedGeneration) return;
    if (target.route !== 'systemProxy' && !host.includes(':') && !/^[0-9.]+$/.test(host)) {
      const ttlSeconds = Math.max(1, Math.ceil((job.deadlineAt - Date.now()) / 1000));
      // A synchronous SDK validation failure rejects registration.
      webview.WebviewController.setHostIP(host, target.addresses[0], ttlSeconds);
      const pin: ArkWebDnsPin = { host, ttlMs: ttlSeconds * 1000 };
      const previous = this.ownedDnsPins.get(host);
      if (previous?.expiryTimer !== undefined) clearTimeout(previous.expiryTimer);
      this.ownedDnsPins.set(host, pin);
      this.dnsPinExpired(pin);
    }
    if (observeHost || job.pinnedHost === undefined) {
      job.pinnedHost = host;
    }
    job.pinnedHosts.add(host);
    if (job.interactive && observeHost) job.observedHosts.add(host);
    if (observeHost || job.route === undefined) {
      job.route = target;
    }
  }

  private dnsPinExpired(pin: ArkWebDnsPin): boolean {
    try {
      // Start measuring after the native registration. If the clock is
      // temporarily unavailable, the fallback also waits a full relative TTL.
      const now = systemDateTime.getUptime(systemDateTime.TimeType.ACTIVE, false);
      if (pin.expiresAt === undefined) pin.expiresAt = now + pin.ttlMs;
      return now >= pin.expiresAt;
    } catch (_) {
      if (pin.expiryTimer === undefined) {
        pin.expiryTimer = setTimeout((): void => {
          if (this.ownedDnsPins.get(pin.host) !== pin) return;
          this.ownedDnsPins.delete(pin.host);
          this.emitDiagnostic('dnsPinExpired', this.active);
        }, pin.ttlMs);
      }
      return false;
    }
  }

  private clearOwnedDnsPin(): void {
    if (this.ownedDnsPins.size === 0) return;
    let pendingClearError: unknown;
    for (const [host, pin] of [...this.ownedDnsPins.entries()]) {
      try {
        webview.WebviewController.clearHostIP(host);
        if (pin.expiryTimer !== undefined) clearTimeout(pin.expiryTimer);
        this.ownedDnsPins.delete(host);
      } catch (error) {
        // The platform has no distinct "already absent" error code. Retain
        // ownership until a successful clear or the documented pin expiry.
        if (!this.dnsPinExpired(pin)) {
          this.emitDiagnostic('dnsPinClearDeferred', this.active);
          if (pendingClearError === undefined) pendingClearError = error;
        } else {
          if (pin.expiryTimer !== undefined) clearTimeout(pin.expiryTimer);
          this.ownedDnsPins.delete(host);
          this.emitDiagnostic('dnsPinExpired', this.active);
        }
      }
    }
    if (pendingClearError !== undefined) {
      throw NetworkEnvironmentError.fromPlatform('dns', '当前网络地址尚未恢复，请稍后重试',
        'dns.clearHostIP', pendingClearError);
    }
  }

  /** Native errors carry their originating immutable surface, just like
   * resource events. An about:blank callback or a failed image is not evidence
   * that the admitted main document failed. Never persist raw error text/URLs. */
  onNativeError(url: string, mainFrame: boolean, code: number, info: string, surface: ArkWebSurface): void {
    const job = this.nativeErrorJob(url, mainFrame, surface);
    if (job === undefined) return;
    if (code === WebNetErrorList.ERR_ABORTED && this.consumeSupersededAbort(job, url)) {
      return;
    }
    if (!this.isCurrentNavigationCallback(job, url)) return;
    const classification = this.classifyNativeError(code, info);
    if (job.interactive) {
      this.recordInteractiveError(job, url, code, classification);
      return;
    }
    const failure = classification === 'proxy'
      ? new NetworkEnvironmentError('transport', '系统代理连接或认证失败，请检查代理后重试')
      : this.hostFailure(classification === 'tls' ? 'TLS_ERROR' : 'NETWORK_ERROR', '书源网页加载失败', true,
          { phase: 'transport', nativeCode: code });
    this.failNativeJob(job, failure);
  }

  onNativeHttpError(url: string, mainFrame: boolean, status: number, surface: ArkWebSurface): void {
    const job = this.nativeErrorJob(url, mainFrame, surface);
    if (job === undefined || status < 400) return;
    if (!this.isCurrentNavigationCallback(job, url)) return;
    if (status === 407 && job.route?.route === 'systemProxy') {
      if (job.interactive) {
        this.recordInteractiveError(job, url, status, 'proxy', '系统代理需要认证（HTTP 407），请检查代理设置后重试。');
        return;
      }
      this.failNativeJob(job, new NetworkEnvironmentError('transport', '系统代理需要认证，请检查代理后重试'));
      return;
    }
    // Login/challenge pages often deliberately return 401/403/429. Preserve
    // the existing interactive browser and HTML challenge detection first.
    if (job.interactive) {
      if (status === 401 || status === 403 || status === 429) return;
      const host = httpUrlHostname(url);
      const page = host !== undefined ? `${host} ` : '网页';
      const message = status === 404
        ? `无法打开 ${page}：网页不存在（HTTP 404），请检查登录地址是否正确后重试。`
        : status >= 500
          ? `无法打开 ${page}：服务器暂时不可用（HTTP ${status}），请稍后重试。`
          : `无法打开 ${page}：服务器返回 HTTP ${status}，请稍后重试。`;
      this.recordInteractiveError(job, url, status, 'network', message);
      return;
    }
    const failure = this.hostFailure('NETWORK_ERROR', `书源网页返回 HTTP ${status}`, status >= 500,
      { phase: 'response', status });
    if (status === 401 || status === 403 || status === 429) job.httpFailure = failure;
    else this.failNativeJob(job, failure);
  }

  private classifyNativeError(code: number, info: string): ArkWebInteractiveNavigationErrorKind {
    // Reuse the platform's WebNetErrorList (API 12). Generic connect/DNS
    // failures are not proof of a proxy outage. Older mapped errors can also
    // identify an exact net::ERR_* reason; never search inside raw URL text.
    const proxy = [WebNetErrorList.ERR_PROXY_CONNECTION_FAILED,
      WebNetErrorList.ERR_TUNNEL_CONNECTION_FAILED, WebNetErrorList.ERR_PROXY_AUTH_UNSUPPORTED,
      WebNetErrorList.ERR_PROXY_AUTH_REQUESTED, WebNetErrorList.ERR_MANDATORY_PROXY_CONFIGURATION_FAILED,
      WebNetErrorList.ERR_PROXY_CERTIFICATE_INVALID, WebNetErrorList.ERR_HTTPS_PROXY_TUNNEL_RESPONSE_REDIRECT,
      WebNetErrorList.ERR_UNABLE_TO_REUSE_CONNECTION_FOR_PROXY_AUTH, WebNetErrorList.ERR_UNEXPECTED_PROXY_AUTH,
      WebNetErrorList.ERR_PROXY_AUTH_REQUESTED_WITH_NO_CONNECTION, WebNetErrorList.ERR_PROXY_HTTP_1_1_REQUIRED].includes(code) ||
      /^(?:net::)?ERR_(PROXY_[A-Z_]+|TUNNEL_CONNECTION_FAILED|MANDATORY_PROXY_CONFIGURATION_FAILED)$/.test(info.trim());
    if (proxy) return 'proxy';
    const tls = (code <= WebNetErrorList.ERR_CERT_COMMON_NAME_INVALID && code > WebNetErrorList.ERR_CERT_END) ||
      [WebNetErrorList.ERR_SSL_PROTOCOL_ERROR, WebNetErrorList.ERR_SSL_VERSION_OR_CIPHER_MISMATCH,
        WebNetErrorList.ERR_BAD_SSL_CLIENT_AUTH_CERT, WebNetErrorList.ERR_SSL_CLIENT_AUTH_CERT_NEEDED].includes(code) ||
      /^(?:net::)?ERR_(CERT_[A-Z_]+|SSL_[A-Z_]+|BAD_SSL_CLIENT_AUTH_CERT)$/.test(info.trim());
    return tls ? 'tls' : 'network';
  }

  private transitionInteractiveNavigation(
    job: ArkWebJob,
    options: {
      activeUrl?: string;
      loadingUrl?: string;
      completed?: boolean;
      expectingHistory?: boolean;
      admissionGeneration?: number;
      clearError?: boolean;
      pageReadyAt?: number;
    },
  ): void {
    job.navigationGeneration += 1;
    job.activeNavigationUrl = options.activeUrl;
    job.currentLoadBegun = false;
    job.activeNavigationCompleted = options.completed === true;
    job.interactiveAdmissionGeneration = options.admissionGeneration;
    job.prePinRedirectAbort = undefined;
    job.expectingHistoryPageBegin = options.expectingHistory === true;
    job.pageReadyAt = options.pageReadyAt ?? 0;
    if (job.interactive) {
      this.resetInteractiveCommit(job);
      job.interactiveLoadingUrl = options.loadingUrl;
      if (options.clearError === true) {
        job.interactiveError = undefined;
        job.interactiveRetryUrl = undefined;
      }
      this.publishInteractivePresentation(job);
      this.wakeInteractiveWait(job);
    } else {
      job.httpFailure = undefined;
    }
  }

  private beginNavigation(job: ArkWebJob, url: string, clearError: boolean): void {
    if (url !== job.activeNavigationUrl) {
      this.removeSupersededNavigation(job, url);
    }
    this.transitionInteractiveNavigation(job, {
      activeUrl: url,
      loadingUrl: url,
      clearError,
    });
  }

  private removeSupersededNavigation(job: ArkWebJob, url: string): void {
    for (let i = job.supersededNavigations.length - 1; i >= 0; i -= 1) {
      if (job.supersededNavigations[i].url === url) {
        job.supersededNavigations.splice(i, 1);
      }
    }
  }

  private hasSupersededNavigation(job: ArkWebJob, url: string): boolean {
    return job.supersededNavigations.some((entry): boolean =>
      entry.url === url && entry.generation < job.navigationGeneration);
  }

  private isCurrentNavigationCallback(job: ArkWebJob, url: string): boolean {
    if (httpUrlHostname(url) === undefined) {
      return this.matchesHostInlineLoad(job, url);
    }
    if (job.activeNavigationUrl === undefined) return false;
    if (url === job.activeNavigationUrl) return true;
    if (this.hasSupersededNavigation(job, url)) return false;
    if (job.activeNavigationCompleted === true) return false;
    return httpUrlHostname(url) === httpUrlHostname(job.activeNavigationUrl);
  }

  private markSupersededNavigation(job: ArkWebJob, url: string | undefined, generation: number): void {
    if (url === undefined || httpUrlHostname(url) === undefined) return;
    if (job.supersededNavigations.length >= 32) job.supersededNavigations.shift();
    job.supersededNavigations.push({ url, generation });
  }

  private consumeSupersededAbort(job: ArkWebJob, url: string): boolean {
    if (job.interactiveStopAbortPending === true && job.interactiveStoppedUrl === url) {
      job.interactiveStopAbortPending = false;
      job.interactiveStoppedUrl = undefined;
      return true;
    }
    if (job.prePinRedirectAbort !== undefined && job.prePinRedirectAbort.url === url &&
      job.prePinRedirectAbort.generation === job.navigationGeneration) {
      job.prePinRedirectAbort = undefined;
      return true;
    }
    const entry = job.supersededNavigations.find((item): boolean =>
      item.url === url && item.generation < job.navigationGeneration && item.abortConsumed !== true);
    if (entry === undefined) return false;
    entry.abortConsumed = true;
    return true;
  }

  private prepareInteractiveNavigationTransition(job: ArkWebJob, isHistoryNavigation: boolean = false): void {
    const previousUrl = job.activeNavigationUrl ?? job.interactiveLoadingUrl;
    if (previousUrl !== undefined) {
      this.markSupersededNavigation(job, previousUrl, job.navigationGeneration);
    }
    this.transitionInteractiveNavigation(job, {
      activeUrl: isHistoryNavigation ? undefined : job.activeNavigationUrl,
      loadingUrl: isHistoryNavigation ? undefined : job.activeNavigationUrl,
      expectingHistory: isHistoryNavigation,
      clearError: true,
    });
  }

  private recordInteractiveError(
    job: ArkWebJob,
    url: string,
    code: number,
    kind: ArkWebInteractiveNavigationErrorKind,
    customMessage?: string,
  ): void {
    job.interactiveLoadingUrl = undefined;
    job.userFinished = false;
    job.interactiveRetryUrl = url;
    const host = httpUrlHostname(url);
    const redacted = redactedHttpUrl(url);
    let title: string;
    let message: string;
    if (kind === 'tls') {
      title = '安全连接失败';
      message = host !== undefined
        ? `无法与 ${host} 建立安全连接（证书校验未通过，错误码 ${code}），已阻止继续访问以保护账号安全。`
        : `安全证书校验未通过（错误码 ${code}），已阻止继续访问。`;
    } else if (kind === 'proxy') {
      title = '代理连接失败';
      message = customMessage ?? `系统代理连接或认证失败（错误码 ${code}），请检查代理设置后重试。`;
    } else {
      title = '网页加载失败';
      message = customMessage ?? (host !== undefined
        ? `无法加载 ${host}（错误码 ${code}），请检查网络连接后重试。`
        : `书源登录页加载失败（错误码 ${code}），请检查网络连接后重试。`);
    }
    job.interactiveError = {
      generation: job.navigationGeneration,
      kind,
      code,
      title,
      message,
      url: redacted === '[invalid-url]' ? undefined : redacted,
      retryable: true,
    };
    this.publishPresentation(job, true, job.presentationTitle);
    this.wakeInteractiveWait(job);
  }

  private nativeErrorJob(url: string, mainFrame: boolean, surface: ArkWebSurface): ArkWebJob | undefined {
    if (!this.isSurfaceCurrent(surface)) {
      this.emitDiagnostic('nativeErrorDiscarded', surface);
      return undefined;
    }
    const job = this.active;
    if (!mainFrame || job === undefined || !job.loadStarted || job.nativeFailure !== undefined) return undefined;
    const host = httpUrlHostname(url);
    if (host === undefined || (job.interactive ? !job.observedHosts.has(host) : host !== job.pinnedHost)) return undefined;
    return job;
  }

  private rejectPendingWaits(job: ArkWebJob, error: unknown): void {
    for (const rejector of [...job.waitRejectors]) {
      rejector(error);
    }
  }

  private wakeInteractiveWait(job: ArkWebJob): void {
    for (const wake of [...job.waitWakeups]) {
      wake();
    }
  }

  private waitPoll(job: ArkWebJob, millis: number): Promise<void> {
    return new Promise<void>((resolve, reject): void => {
      let settled = false;
      const done = (error?: unknown): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        job.waitRejectors.delete(fail);
        job.waitWakeups.delete(wake);
        if (error !== undefined) reject(error);
        else resolve();
      };
      const wake = (): void => done();
      const fail = (error: unknown): void => done(error);
      const timer = setTimeout(wake, millis);
      job.waitRejectors.add(fail);
      job.waitWakeups.add(wake);
    });
  }

  private failNativeJob(job: ArkWebJob, failure: ArkWebHostFailure | NetworkEnvironmentError): void {
    job.nativeFailure = failure;
    this.rejectResourceCapture(job, failure);
    this.rejectPendingWaits(job, failure);
    try { job.surface?.controller.stop(); } catch (_) { /* Controller may already be detached after failure. */ }
  }

  /** Event-driven admission has no extra polling delay on every request. */
  private waitForOperation<T>(job: ArkWebJob, operation: Promise<T>,
    phase: 'route' | 'script' | 'session' = 'route'): Promise<T> {
    return new Promise<T>((resolve, reject): void => {
      let settled = false;
      const finish = (value: T | undefined, error?: unknown): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        job.waitRejectors.delete(fail);
        if (error !== undefined) reject(error); else resolve(value!);
      };
      const fail = (error: unknown): void => finish(undefined, error);
      const timer = setTimeout((): void => {
        try { this.assertCurrent(job); } catch (error) { fail(error); return; }
        fail(this.hostFailure('TIMEOUT', 'WebView operation timed out', true, { phase }));
      }, Math.max(0, job.deadlineAt - Date.now()));
      job.waitRejectors.add(fail);
      operation.then((value: T): void => finish(value), fail);
      try { this.assertCurrent(job); } catch (error) { fail(error); }
    });
  }

  private notifyProxyLease(lease: ArkWebProxyLease): void {
    lease.listeners.forEach((listener: () => void): void => listener());
  }

  private waitForProxyLease(job: ArkWebJob, lease: ArkWebProxyLease, retired: boolean): Promise<void> {
    return new Promise<void>((resolve, reject): void => {
      let settled = false;
      const finish = (error?: unknown): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        lease.listeners.delete(check);
        job.waitRejectors.delete(finish);
        if (error !== undefined) reject(error); else resolve();
      };
      const check = (): void => {
        try { this.assertCurrent(job); } catch (error) { finish(error); return; }
        if (!retired && (lease.releaseRequested || lease.admission.phase === 'removing' || lease.admission.phase === 'retired')) {
          finish(lease.error ?? new NetworkEnvironmentError('route', '网络环境已变化，请稍后重试', 'proxy.configureAck'));
          return;
        }
        if (lease.error !== undefined && (!retired || lease.restoreFailed)) { finish(lease.error); return; }
        if (lease.admission.phase === (retired ? 'retired' : 'ready')) finish();
      };
      const timer = setTimeout((): void => {
        finish(new NetworkEnvironmentError('route', '系统网页代理配置尚未生效，请稍后重试', retired ? 'proxy.restoreAck' : 'proxy.configureAck'));
      }, Math.max(0, job.deadlineAt - Date.now()));
      job.waitRejectors.add(finish);
      lease.listeners.add(check);
      check();
    });
  }

  private issueProxyOperation(lease: ArkWebProxyLease, attempt: ArkWebProxyAttempt, timeoutMs: number,
    operation: string, dispatch: (callback: () => void) => void): void {
    const restoring = attempt.phase === 'removing';
    const settle = (error?: NetworkEnvironmentError): void => {
      const admitted = error === undefined ? lease.admission.acknowledge(attempt) : lease.admission.fail(attempt);
      if (!admitted) return;
      clearTimeout(timer);
      lease.error = error;
      lease.restoreFailed = restoring && error !== undefined;
      if (!restoring && lease.releaseRequested) this.releaseProxyLease(lease);
      if (this.proxyLease === lease && this.isProxyLeaseRetired(lease)) {
        this.proxyLease = undefined;
      }
      this.notifyProxyLease(lease);
    };
    const timer = setTimeout((): void => settle(new NetworkEnvironmentError('route',
      '系统网页代理配置尚未生效，请稍后重试', restoring ? 'proxy.restoreAck' : 'proxy.configureAck')), timeoutMs);
    try {
      dispatch((): void => settle());
    } catch (error) {
      settle(NetworkEnvironmentError.fromPlatform('route', restoring ? '系统网页代理尚未恢复，请稍后重试' :
        '无法设置系统网页代理，请检查网络后重试', operation, error));
    }
  }

  private async configureProxy(job: ArkWebJob): Promise<void> {
    const lease: ArkWebProxyLease = {
      direct: job.route?.bypassSystemProxy === true,
      admission: new ArkWebProxyAdmission(), releaseRequested: false, listeners: new Set<() => void>(),
    };
    this.proxyLease = lease;
    job.proxyLease = lease;
    const timeout = Math.max(0, Math.min(PROXY_ACK_TIMEOUT_MS, job.deadlineAt - Date.now()));
    this.issueProxyOperation(lease, lease.admission.configuration, timeout,
      lease.direct ? 'proxy.applyProxyOverride' : 'proxy.removeProxyOverride', (configured: () => void): void => {
        if (!lease.direct) {
          webview.ProxyController.removeProxyOverride(configured);
          return;
        }
        const config = new webview.ProxyConfig();
        config.insertDirectRule();
        webview.ProxyController.applyProxyOverride(config, configured);
      });
    await this.waitForProxyLease(job, lease, false);
  }

  private releaseProxyLease(lease: ArkWebProxyLease): void {
    lease.releaseRequested = true;
    // Only an acknowledged removal can retire an uncertain override. A later
    // job retries failure, and a stale ACK cannot retire a newer attempt.
    if (!lease.direct && lease.admission.phase === 'ready') {
      lease.admission.retireWithoutRestore();
      if (this.proxyLease === lease) this.proxyLease = undefined;
      this.notifyProxyLease(lease);
      return;
    }
    const attempt = lease.admission.beginRestore();
    if (attempt === undefined) {
      this.notifyProxyLease(lease);
      return;
    }
    lease.error = undefined;
    lease.restoreFailed = false;
    this.issueProxyOperation(lease, attempt, PROXY_ACK_TIMEOUT_MS, 'proxy.removeProxyOverride',
      (restored: () => void): void => webview.ProxyController.removeProxyOverride(restored));
  }

  onPageEnd(url: string, surface: ArkWebSurface): boolean {
    if (!this.isSurfaceCurrent(surface)) {
      this.emitDiagnostic('pageEndDiscarded', surface, url);
      return false;
    }
    const job = this.active;
    this.emitDiagnostic('pageEnd', job, url);
    if (job === undefined || job.cancelled || !job.loadStarted) {
      return false;
    }
    if (url.trim().length === 0 || url === 'about:blank') {
      return false;
    }
    const host = httpUrlHostname(url);
    if (host === undefined ? !this.matchesHostInlineLoad(job, url) :
      job.interactive ? !job.pinnedHosts.has(host) : host !== job.pinnedHost) return false;
    if (!this.isCurrentNavigationCallback(job, url)) return false;
    this.observeInteractiveHost(job, url);
    if (job.interactive && job.interactiveError !== undefined &&
      job.interactiveError.generation === job.navigationGeneration) {
      job.interactiveLoadingUrl = undefined;
      return false;
    }
    if (job.interactive) {
      if (job.prePinRedirectAbort?.generation === job.navigationGeneration) {
        job.prePinRedirectAbort = undefined;
      }
      job.interactiveError = undefined;
      job.interactiveRetryUrl = undefined;
    }
    // ArkWeb can end an interrupted load after Stop. Wait for a new load
    // before accepting page-end readiness for the interrupted URL.
    if (job.interactiveStoppedUrl === url && job.interactiveLoadingUrl !== url) return false;
    if (host !== undefined) job.activeNavigationUrl = url;
    job.activeNavigationCompleted = true;
    job.expectingHistoryPageBegin = false;
    job.interactiveAdmissionGeneration = undefined;
    job.interactiveLoadingUrl = undefined;
    job.interactiveStoppedUrl = undefined;
    job.interactiveStopAbortPending = false;
    job.finalUrl = url;
    job.pageReadyAt = Date.now() + PAGE_SETTLE_MS + job.settleDelayMillis;
    this.publishInteractivePresentation(job);
    this.wakeInteractiveWait(job);
    const capture = job.resourceCapture;
    if (capture !== undefined && !capture.settled && !capture.initializationScheduled) {
      capture.initializationScheduled = true;
      capture.initializationTimer = setTimeout((): void => {
        capture.initializationTimer = undefined;
        if (capture.settled || this.active !== job) return;
        void this.runResourceInitialization(job).catch((error: unknown): void => this.rejectResourceCapture(job, error));
      }, PAGE_SETTLE_MS + job.settleDelayMillis);
    }
    return true;
  }

  /** Actual ArkWeb resource callback; the Core-authored matcher runs in the
   * existing browser JS engine. No ResourceTiming reconstruction or refetch. */
  onResourceLoad(url: string, surface: ArkWebSurface): void {
    if (!this.isSurfaceCurrent(surface)) {
      this.emitDiagnostic('resourceDiscarded', surface, url);
      return;
    }
    const job = this.active;
    this.emitDiagnostic('resource', job, url);
    const capture = job?.resourceCapture;
    if (job === undefined || capture === undefined || capture.settled || capture.overflowQueued) return;
    if (url === 'about:blank' || url.trim().length === 0) return;
    if (this.blockNetworkUrl(url, surface, false)) return;
    capture.count += 1;
    capture.totalChars += url.length;
    if (url.length > MAX_RESOURCE_URL_CHARS || capture.count > MAX_RESOURCE_EVENTS ||
      capture.totalChars > MAX_RESOURCE_TOTAL_CHARS) {
      capture.overflowQueued = true;
      // Keep the budget terminal marker in callback order: an earlier match
      // already admitted to the bounded queue still wins over a later burst.
      capture.tail = capture.tail.then((): void => {
        this.rejectResourceCapture(job, this.hostFailure('RESOURCE_LIMIT_EXCEEDED',
          'WebView resource observation exceeded its bounded budget', false, { phase: 'resource' }));
      });
      return;
    }
    // Serialization preserves callback order even if JS evaluations resolve
    // at different times. URLs remain arguments, never executable source.
    capture.tail = capture.tail.then(async (): Promise<void> => {
      if (capture.settled || this.active !== job) return;
      this.assertCurrent(job);
      const controller = surface.controller;
      let raw: string;
      try {
        this.emitDiagnostic('matcherStart', job, url);
        raw = await controller.runJavaScript(`(${job.resourceUrlMatcherJavaScript})(${JSON.stringify(url)})`);
      } catch (_) {
        throw this.hostFailure('SCRIPT_EXECUTION_FAILED', 'WebView resource matcher execution failed', false,
          { phase: 'script', reason: 'RESOURCE_MATCHER_EXECUTION_FAILED' });
      }
      if (capture.settled || this.active !== job) return;
      this.assertCurrent(job);
      const matched = this.parseJavaScriptValue(raw);
      this.emitDiagnostic(matched === true ? 'matched' : 'unmatched', job, url);
      if (typeof matched !== 'boolean') {
        throw this.hostFailure('INVALID_RESOURCE_MATCHER', 'Resource matcher must return a boolean', false, { phase: 'resource' });
      }
      if (matched) {
        capture.settled = true;
        this.clearResourceTimers(capture);
        capture.resolve(url);
      }
    }).catch((error: unknown): void => this.rejectResourceCapture(job, error));
  }

  execute(params: JsonObject, requestId: number): Promise<JsonObject> {
    if (this.publicFixture) return Promise.reject(new Error('PUBLIC_FIXTURE_ARKWEB_DISABLED'));
    const job = this.parseJob(params, requestId);
    this.registerJob(job);
    const operationId = job.operationId;
    const scheduled = this.jobQueue.submit(
      false,
      (): Promise<JsonObject> => this.run(job),
      (): void => this.cancelOperation(operationId),
      {
        key: operationId,
        deadlineAt: job.deadlineAt,
        onTimeout: (): ArkWebHostFailure =>
          this.hostFailure('TIMEOUT', 'webview.evaluateJavaScript timed out', true, { phase: 'queue' }),
      },
    );
    return scheduled.finally((): void => {
      this.unregisterJob(operationId);
    });
  }

  openInteractive(url: string, profileId: string, title: string, isCurrent?: () => boolean,
    clearSession?: () => Promise<ArkWebLoginClearOutcome>, requestId?: number,
    subresourceUrls?: string[], requireCodeInput?: boolean, timeoutMs?: number): Promise<JsonObject> {
    if (this.publicFixture) return Promise.reject(new Error('PUBLIC_FIXTURE_ARKWEB_DISABLED'));
    let validatedUrl: string;
    try {
      validatedUrl = assertInteractiveLoginUrl(url);
    } catch (error) {
      return Promise.reject(error);
    }
    const host = httpUrlHostname(validatedUrl);
    if (host === undefined || isBlockedInteractiveHost(host)) {
      return Promise.reject(new InteractiveLoginUrlError(
        'UNSUPPORTED_LOGIN_URL',
        '书源登录地址仅支持公网 http:// 或 https:// 网址，当前地址不受支持',
      ));
    }
    const interactiveRequestId = requestId ?? this.nextInteractiveRequestId();
    const requestedTimeoutMs = timeoutMs !== undefined && Number.isFinite(timeoutMs) && timeoutMs > 0 ?
      Math.max(1, Math.min(Math.floor(timeoutMs), MAX_TIMEOUT_MS)) : MAX_TIMEOUT_MS;
    const params: JsonObject = {
      document: { kind: 'url', url: validatedUrl },
      javaScript: 'document.documentElement.outerHTML',
      timeoutMillis: requestedTimeoutMs,
      profileId,
    };
    const job = this.parseJob(params, interactiveRequestId);
    job.interactive = true;
    job.interactiveCurrent = isCurrent;
    job.clearInteractiveSession = clearSession;
    job.subresourceUrls = approvedInteractiveSubresourceUrls(subresourceUrls);
    job.requireCodeInput = requireCodeInput === true;
    job.presentationTitle = title.trim().length > 0 ? title : '书源登录 / 验证';
    this.registerJob(job);
    const operationId = job.operationId;
    const scheduled = this.jobQueue.submit(
      true,
      (): Promise<JsonObject> => this.runInteractive(job, params),
      undefined,
      { key: operationId },
    );
    return scheduled.finally((): void => {
      this.unregisterJob(operationId);
    });
  }

  private registerJob(job: ArkWebJob): void {
    this.jobs.set(job.operationId, job);
    let operations = this.requestOperations.get(job.requestId);
    if (operations === undefined) {
      operations = new Set<number>();
      this.requestOperations.set(job.requestId, operations);
    }
    operations.add(job.operationId);
  }

  private unregisterJob(operationId: number): void {
    const job = this.jobs.get(operationId);
    if (job === undefined) return;
    this.jobs.delete(operationId);
    const operations = this.requestOperations.get(job.requestId);
    if (operations === undefined) return;
    operations.delete(operationId);
    if (operations.size === 0) this.requestOperations.delete(job.requestId);
  }

  private jobsForRequest(requestId: number): ArkWebJob[] {
    const operations = this.requestOperations.get(requestId);
    if (operations === undefined) return [];
    const result: ArkWebJob[] = [];
    for (const operationId of operations) {
      const job = this.jobs.get(operationId);
      if (job !== undefined) result.push(job);
    }
    return result;
  }

  private async runInteractive(initial: ArkWebJob, params: JsonObject): Promise<JsonObject> {
    let job = initial;
    for (let clearAttempt = 0; ; clearAttempt += 1) {
      const result = await this.run(job);
      const clear = job.clearInteractiveSession;
      if (job.clearRequested !== true || clear === undefined || job.profileId === undefined) return result;
      if (clearAttempt >= MAX_INTERACTIVE_CLEAR_RETRIES) {
        throw new Error('SOURCE_LOGIN_COOKIE_CLEAR_RETRY_EXCEEDED');
      }
      // Wait for the original browser to detach before clearing the owner jar.
      // No callback from that Web may recapture credentials or finish the replacement.
      await this.waitForRetiredSurface(job);
      this.assertCurrent(job);
      const expectedGeneration = CookieSessionStore.instance.sessionGeneration(job.profileId) + 1;
      const outcome = await clear();
      if (!outcome.cookiesCleared) throw new Error('SOURCE_LOGIN_COOKIE_CLEAR_FAILED');
      if (job.cancelled || CookieSessionStore.instance.sessionGeneration(job.profileId) !== expectedGeneration) {
        throw new Error('SOURCE_LOGIN_SESSION_RETIRED');
      }
      const previous = job;
      job = this.parseJob(params, previous.requestId);
      job.operationId = previous.operationId;
      job.deadlineAt = previous.deadlineAt;
      job.interactive = true;
      job.interactiveCurrent = previous.interactiveCurrent;
      job.clearInteractiveSession = clear;
      job.clearOutcome = outcome;
      job.subresourceUrls = previous.subresourceUrls;
      job.requireCodeInput = previous.requireCodeInput;
      job.presentationTitle = previous.presentationTitle;
      this.jobs.set(job.operationId, job);
    }
  }

  interactiveHistory(surface: ArkWebSurface): ArkWebInteractiveHistory {
    if (!this.interactiveActionJob(surface, true)) return { canGoBack: false, canGoForward: false };
    try {
      return { canGoBack: surface.controller.accessBackward(), canGoForward: surface.controller.accessForward() };
    } catch (_) {
      return { canGoBack: false, canGoForward: false };
    }
  }

  navigateInteractive(surface: ArkWebSurface, navigation: ArkWebInteractiveNavigation): boolean {
    const job = this.interactiveActionJob(surface, true);
    if (job === undefined) return false;
    if (navigation === 'stop') return this.stopInteractiveLoad(job, surface);
    if (navigation === 'refresh' && (job.interactiveError !== undefined ||
      (job.activeNavigationUrl === undefined && !job.expectingHistoryPageBegin))) {
      return this.retryInteractiveJob(job, surface);
    }
    const controller = surface.controller;
    try {
      if (navigation === 'back') {
        if (!controller.accessBackward()) return false;
        this.prepareInteractiveNavigationTransition(job, true);
        controller.backward();
      } else if (navigation === 'forward') {
        if (!controller.accessForward()) return false;
        this.prepareInteractiveNavigationTransition(job, true);
        controller.forward();
      } else {
        this.prepareInteractiveNavigationTransition(job, false);
        controller.refresh();
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  retryInteractive(surface: ArkWebSurface, expectedGeneration?: number): boolean {
    const job = this.interactiveActionJob(surface, true);
    if (job === undefined) return false;
    if (expectedGeneration !== undefined && job.interactiveError !== undefined &&
      job.interactiveError.generation !== expectedGeneration) {
      return false;
    }
    return this.retryInteractiveJob(job, surface);
  }

  private retryInteractiveJob(job: ArkWebJob, surface: ArkWebSurface): boolean {
    const targetUrl = job.interactiveRetryUrl ?? job.activeNavigationUrl ?? job.interactiveStoppedUrl ??
      this.documentUrl(job.document);
    if (targetUrl === undefined) return false;
    const targetHost = httpUrlHostname(targetUrl);
    if (targetHost !== undefined && !job.pinnedHosts.has(targetHost)) {
      void this.admitInteractiveRedirect(job, surface, targetUrl);
      return true;
    }
    job.userFinished = false;
    this.markSupersededNavigation(job, job.activeNavigationUrl ?? job.interactiveLoadingUrl, job.navigationGeneration);
    this.beginNavigation(job, targetUrl, true);
    this.wakeInteractiveWait(job);
    try {
      surface.controller.loadUrl(targetUrl, job.headers);
      return true;
    } catch (_) {
      this.recordInteractiveError(job, targetUrl, WebNetErrorList.ERR_FAILED, 'network');
      return false;
    }
  }

  private stopInteractiveLoad(job: ArkWebJob, surface: ArkWebSurface): boolean {
    const url = job.interactiveLoadingUrl ?? job.activeNavigationUrl;
    if (url === undefined && !this.isInteractiveAdmissionPending(job)) {
      return false;
    }
    const previousLoadingUrl = job.interactiveLoadingUrl;
    const previousActiveUrl = job.activeNavigationUrl;
    const previousStoppedUrl = job.interactiveStoppedUrl;
    const previousAbortPending = job.interactiveStopAbortPending;
    const previousGeneration = job.navigationGeneration;
    const previousUserFinished = job.userFinished;
    const previousExpectingHistory = job.expectingHistoryPageBegin;
    const previousAdmissionGeneration = job.interactiveAdmissionGeneration;
    const previousSupersededLen = job.supersededNavigations.length;
    this.markSupersededNavigation(job, url, job.navigationGeneration);
    job.navigationGeneration += 1;
    job.activeNavigationUrl = undefined;
    job.interactiveLoadingUrl = undefined;
    job.interactiveAdmissionGeneration = undefined;
    job.interactiveStoppedUrl = url;
    job.interactiveStopAbortPending = url !== undefined;
    this.resetInteractiveCommit(job);
    job.expectingHistoryPageBegin = false;
    try {
      surface.controller.stop();
      this.publishPresentation(job, true, job.presentationTitle);
      this.wakeInteractiveWait(job);
      return true;
    } catch (_) {
      job.supersededNavigations.length = previousSupersededLen;
      job.navigationGeneration = previousGeneration;
      job.activeNavigationUrl = previousActiveUrl;
      job.interactiveLoadingUrl = previousLoadingUrl;
      job.interactiveAdmissionGeneration = previousAdmissionGeneration;
      job.interactiveStoppedUrl = previousStoppedUrl;
      job.interactiveStopAbortPending = previousAbortPending;
      job.userFinished = previousUserFinished;
      job.expectingHistoryPageBegin = previousExpectingHistory;
      return false;
    }
  }

  requestInteractiveSessionClear(surface: ArkWebSurface): boolean {
    const job = this.interactiveActionJob(surface, true);
    if (job === undefined || job.clearInteractiveSession === undefined) return false;
    job.clearRequested = true;
    job.userFinished = false;
    this.wakeInteractiveWait(job);
    return true;
  }

  private interactiveActionJob(surface: ArkWebSurface, allowPendingFinish: boolean = false): ArkWebJob | undefined {
    const job = this.active;
    if (job?.interactive !== true || !this.isSurfaceCurrent(surface) ||
      job.clearRequested === true || job.cookieCommitStarted || !job.loadStarted) return undefined;
    if (job.userFinished && (!allowPendingFinish || job.interactiveCommitted === true)) return undefined;
    try { this.assertCurrent(job); } catch (_) { return undefined; }
    return job;
  }

  finishInteractive(surface: ArkWebSurface, code?: string): void {
    const job = this.interactiveActionJob(surface);
    if (job !== undefined && job.interactiveError === undefined && !this.isInteractiveAdmissionPending(job)) {
      if (code !== undefined) job.userCode = code;
      if (job.profileId !== undefined) {
        job.confirmationGuard = CookieSessionStore.instance.captureLoginCookieGuard(job.profileId);
      }
      job.userFinished = true;
      this.wakeInteractiveWait(job);
    }
  }

  cancelInteractive(surface: ArkWebSurface): void {
    const job = this.active;
    if (job?.interactive === true && this.isSurfaceCurrent(surface)) {
      this.cancel(job.requestId);
    }
  }

  cancel(requestId: number): void {
    for (const job of this.jobsForRequest(requestId)) {
      this.cancelOperation(job.operationId);
    }
  }

  private cancelOperation(operationId: number): void {
    const job = this.jobs.get(operationId);
    if (job === undefined) {
      return;
    }
    job.cancelled = true;
    this.emitDiagnostic('cancel', job);
    const cancelFailure = this.hostFailure('CANCELLED', 'webview.evaluateJavaScript cancelled', false,
      { phase: 'runtime', requestId: job.requestId });
    this.jobQueue.cancelQueued(operationId, cancelFailure);
    this.rejectPendingWaits(job, cancelFailure);
    this.rejectResourceCapture(job, this.hostFailure('CANCELLED', 'webview.evaluateJavaScript cancelled', false, { phase: 'resource' }));
    if (this.active === job) {
      try {
        job.surface?.controller.stop();
      } catch (_) {
        // The controller may already be detached; the shared flag still wins.
      }
    }
  }

  private async run(job: ArkWebJob): Promise<JsonObject> {
    this.assertCurrent(job);
    await this.waitForRetiredSurface(job);
    if (this.proxyLease !== undefined) {
      if (this.proxyLease.admission.phase === 'failed') this.releaseProxyLease(this.proxyLease);
      await this.waitForProxyLease(job, this.proxyLease, true);
    }
    this.assertCurrent(job);
    // ArkWeb's pin is process-wide. Recover a failed clear before resolving
    // the next document, including when the system route now uses a proxy.
    this.clearOwnedDnsPin();
    let seeds: ArkWebCookieSeed[] = [];
    let controller: webview.WebviewController | undefined;
    let jobFailed = false;
    try {
      this.active = job;
      const id = this.nextSurfaceId++;
      const surface: ArkWebSurface = {
        id, requestId: job.requestId,
        controller: new webview.WebviewController(`reader-source-executor-${id}`),
      };
      job.surface = surface;
      this.surfaceLease = { surface, attached: false, retired: false };
      this.surfaceListener?.(surface);
      controller = await this.waitForController(job);
      this.emitDiagnostic('start', job);
      webview.WebCookieManager.clearAllCookiesSync(true);
      const seedUrl = this.documentUrl(job.document);
      if (seedUrl !== undefined) await this.pinDocumentTarget(job, seedUrl, true, surface);
      if (job.interactive && job.subresourceUrls !== undefined) {
        for (const subresourceUrl of job.subresourceUrls) {
          const subHost = httpUrlHostname(subresourceUrl);
          if (subHost !== undefined && !job.pinnedHosts.has(subHost)) {
            await this.pinDocumentTarget(job, subresourceUrl, false, surface);
          }
        }
      }
      await this.configureProxy(job);
      if (job.profileId !== undefined && seedUrl !== undefined) {
        const allowedDomains = job.interactive ? interactiveCookieDomainScopes([...job.observedHosts]) : undefined;
        const sessionSeeds = await this.waitForOperation(job,
          CookieSessionStore.instance.arkWebSeeds(job.profileId, allowedDomains), 'session');
        this.assertCurrent(job);
        // Ordinary evaluation remains exact-host. Interactive login may seed
        // only the finite domains derived from this job's observed hosts.
        seeds = sessionSeeds.filter((seed: ArkWebCookieSeed): boolean => job.interactive ?
          job.observedHosts.size > 0 && [...job.observedHosts].some((host: string): boolean =>
            isInteractiveCookieDomainScope(host, seed.domain, [...job.observedHosts])) :
          this.normalizeCookieHost(seed.domain) === job.pinnedHost);
        for (const seed of seeds) {
          webview.WebCookieManager.configCookieSync(seed.url, seed.header, true, true);
        }
      }
      this.assertCurrent(job);
      job.pageReadyAt = 0;
      const resourceCapture = job.resourceUrlMatcherJavaScript === undefined ? undefined : this.prepareResourceCapture(job);
      const initialUrl = this.documentUrl(job.document);
      if (initialUrl !== undefined) {
        this.beginNavigation(job, initialUrl, false);
      } else {
        job.navigationGeneration = 1;
        job.activeNavigationUrl = undefined;
        job.activeNavigationCompleted = false;
        job.currentLoadBegun = false;
      }
      job.loadStarted = true;
      if (job.interactive && resourceCapture === undefined) {
        this.publishPresentation(job, true, job.presentationTitle);
      }
      if (job.document.kind === 'url') {
        if (job.interactive && resourceCapture === undefined) {
          try {
            controller.loadUrl(job.document.url!, job.headers);
          } catch (_) {
            this.recordInteractiveError(job, job.document.url!, WebNetErrorList.ERR_FAILED, 'network');
          }
        } else {
          controller.loadUrl(job.document.url!, job.headers);
        }
      } else {
        controller.loadData(
          job.document.body!,
          'text/html',
          'utf-8',
          job.document.baseUrl,
          job.document.baseUrl,
        );
      }
      let value: unknown;
      if (resourceCapture !== undefined) {
        // A resource can arrive before page-finished. Its real callback may
        // complete immediately; source initialization is scheduled separately.
        value = await resourceCapture.promise;
      } else if (job.interactive) {
        return await this.runInteractiveCommitLoop(job, controller, seeds, seedUrl);
      } else {
        await this.waitForStablePage(job);
        value = await this.evaluateUntilReady(job, controller);
      }
      this.assertCurrent(job);
      const finalUrl = this.nonBlank(controller.getUrl()) ?? job.finalUrl ?? seedUrl;
      const title = this.nonBlank(controller.getTitle());
      // Non-interactive WebView execution reads authorized seeds into an
      // ephemeral incognito jar only; it must never mutate CookieSessionStore.
      const challengeType = this.detectChallengeType(value, finalUrl, title);
      if (challengeType !== undefined) {
        throw this.hostFailure(
          'CHALLENGE_REQUIRED',
          `ArkWeb challenge requires user interaction: ${challengeType}`,
          false,
          {
            phase: 'response',
            lane: 'anti_bot',
            challengeType,
            url: finalUrl === undefined ? '' : redactedHttpUrl(finalUrl),
            autoRetryable: false,
          },
        );
      }
      if (job.httpFailure !== undefined) throw job.httpFailure;
      const result: JsonObject = { value };
      if (resourceCapture !== undefined) result['resourceUrl'] = value;
      if (finalUrl !== undefined) {
        result['finalUrl'] = finalUrl;
      }
      if (title !== undefined) {
        result['title'] = title;
      }
      return result;
    } catch (error) {
      jobFailed = true;
      throw error;
    } finally {
      this.emitDiagnostic('end', job);
      this.rejectResourceCapture(job, this.hostFailure('CANCELLED', 'ArkWeb job ended', false, { phase: 'resource' }));
      job.resourceCapture = undefined;
      if (job.interactive) {
        try { this.publishPresentation(job, false, ''); } catch (_) { /* Interactive presentation teardown ignores detached listeners. */ }
      }
      try {
        controller?.stop();
      } catch (_) {
        // Cleanup is best effort after a detached/render-crashed controller.
      }
      try {
        webview.WebCookieManager.clearAllCookiesSync(true);
      } catch (error) {
        // Keep the owner error (including cancellation and page errors).
        // An accepted Clear still reaches the source owner's cleanup after
        // this surface detaches. A replacement must clear native cookies
        // before seeding the new session or loading a document.
        if (!jobFailed && job.clearRequested !== true && !job.cookieCommitStarted) throw error;
      } finally {
        if (this.active === job) {
          try { this.clearOwnedDnsPin(); } catch (_) { /* Retry before a later page. */ }
          this.active = undefined;
        }
        const lease = this.surfaceLease;
        if (lease !== undefined && job.surface !== undefined && lease.surface === job.surface) {
          // Revoke callbacks before requesting removal. Only the owning native
          // disappear ACK retires an attached surface; an unmounted request can
          // be withdrawn immediately. Late attach is then rejected by identity.
          if (!lease.attached) lease.retired = true;
          try { this.surfaceListener?.(undefined); } catch (_) { /* Teardown ignores detached surface listeners. */ }
        }
        if (job.proxyLease !== undefined) this.releaseProxyLease(job.proxyLease);
      }
    }
  }

  private prepareResourceCapture(job: ArkWebJob): ArkWebResourceCapture {
    let resolveCapture: (url: string) => void = (): void => {};
    let rejectCapture: (error: unknown) => void = (): void => {};
    const promise = new Promise<string>((resolve, reject): void => {
      resolveCapture = resolve;
      rejectCapture = reject;
    });
    // A synchronous loadUrl/loadData failure can precede awaiting the signal.
    void promise.catch((): void => {});
    const capture: ArkWebResourceCapture = {
      promise, resolve: resolveCapture, reject: rejectCapture, tail: Promise.resolve(),
      settled: false, count: 0, totalChars: 0, initializationScheduled: false,
      overflowQueued: false,
    };
    job.resourceCapture = capture;
    capture.deadlineTimer = setTimeout((): void => {
      this.rejectResourceCapture(job, this.hostFailure('TIMEOUT', 'WebView resource match timed out', true, { phase: 'resource' }));
    }, Math.max(0, job.deadlineAt - Date.now()));
    return capture;
  }

  private clearResourceTimers(capture: ArkWebResourceCapture): void {
    if (capture.deadlineTimer !== undefined) clearTimeout(capture.deadlineTimer);
    if (capture.initializationTimer !== undefined) clearTimeout(capture.initializationTimer);
    capture.deadlineTimer = undefined;
    capture.initializationTimer = undefined;
  }

  private rejectResourceCapture(job: ArkWebJob, error: unknown): void {
    const capture = job.resourceCapture;
    if (capture === undefined || capture.settled) return;
    capture.settled = true;
    this.clearResourceTimers(capture);
    capture.reject(error);
  }

  private async runResourceInitialization(job: ArkWebJob): Promise<void> {
    this.assertCurrent(job);
    const controller = job.surface?.controller;
    if (controller === undefined) throw this.hostFailure('CANCELLED', 'ArkWeb controller detached', false, { phase: 'resource' });
    try {
      await controller.runJavaScript(job.javaScript);
    } catch (_) {
      throw this.hostFailure('SCRIPT_EXECUTION_FAILED', 'WebView resource initialization failed', false,
        { phase: 'script', reason: 'RESOURCE_INITIALIZATION_FAILED' });
    }
    if (this.active === job) this.assertCurrent(job);
  }

  private async waitForController(job: ArkWebJob): Promise<webview.WebviewController> {
    while (true) {
      this.assertCurrent(job);
      const lease = this.surfaceLease;
      if (lease !== undefined && !lease.retired && job.surface !== undefined && lease.surface === job.surface && lease.attached) {
        return lease.surface.controller;
      }
      await this.waitPoll(job, 100);
    }
  }

  private async waitForRetiredSurface(job: ArkWebJob): Promise<void> {
    while (this.surfaceLease !== undefined && !this.surfaceLease.retired) {
      // Deadline/cancellation bounds a missing native ACK without reusing a
      // still-live Web. The next queued job has its own independent deadline.
      this.assertCurrent(job);
      await this.waitPoll(job, 50);
    }
  }

  private async waitForStablePage(job: ArkWebJob): Promise<void> {
    while (job.pageReadyAt === 0 || Date.now() < job.pageReadyAt) {
      this.assertCurrent(job);
      await this.waitPoll(job, 50);
    }
  }

  private isClearRequested(job: ArkWebJob): boolean {
    return job.clearRequested === true;
  }

  private isInteractiveAdmissionPending(job: ArkWebJob): boolean {
    return job.interactive &&
      job.interactiveAdmissionGeneration !== undefined &&
      job.interactiveAdmissionGeneration === job.navigationGeneration;
  }

  private hasUnsettledInteractiveNavigation(job: ArkWebJob): boolean {
    return this.isInteractiveAdmissionPending(job) ||
      (job.pageReadyAt > 0 ? Date.now() < job.pageReadyAt : job.interactiveLoadingUrl !== undefined);
  }

  private safeControllerUrl(controller: webview.WebviewController | undefined): string | undefined {
    if (controller === undefined) return undefined;
    try {
      return this.nonBlank(controller.getUrl());
    } catch (_) {
      return undefined;
    }
  }

  private isInteractiveCommitValid(
    job: ArkWebJob,
    committedGeneration: number,
    committedUrl: string | undefined,
  ): boolean {
    if (job.cancelled ||
      job.clearRequested === true ||
      job.interactiveError !== undefined ||
      this.isInteractiveAdmissionPending(job) ||
      job.interactiveLoadingUrl !== undefined ||
      job.navigationGeneration !== committedGeneration ||
      job.activeNavigationUrl !== committedUrl) {
      return false;
    }
    const controllerUrl = this.safeControllerUrl(job.surface?.controller);
    if (committedUrl !== undefined) {
      return controllerUrl === committedUrl;
    }
    return controllerUrl === undefined || controllerUrl === job.interactiveStoppedUrl;
  }

  private resetInteractiveCommit(job: ArkWebJob): void {
    job.interactiveCommitted = false;
    job.userFinished = false;
  }

  private async runInteractiveCommitLoop(
    job: ArkWebJob,
    controller: webview.WebviewController,
    seeds: ArkWebCookieSeed[],
    seedUrl: string | undefined,
  ): Promise<JsonObject> {
    this.assertCurrent(job);
    while (true) {
      while (!job.userFinished && !this.isClearRequested(job)) {
        this.assertCurrent(job);
        await this.waitPoll(job, 100);
      }
      if (this.isClearRequested(job)) {
        this.assertCurrent(job);
        return {};
      }
      await this.waitForInteractiveCompletionSettle(job);
      if (this.isClearRequested(job)) {
        this.assertCurrent(job);
        return {};
      }
      if (!job.userFinished || job.interactiveError !== undefined || this.hasUnsettledInteractiveNavigation(job)) {
        continue;
      }
      const committedGeneration = job.navigationGeneration;
      const committedUrl = job.activeNavigationUrl;
      if (!this.isInteractiveCommitValid(job, committedGeneration, committedUrl)) {
        this.resetInteractiveCommit(job);
        continue;
      }
      job.interactiveCommitted = true;
      let evaluated: { valid: true; value: unknown } | { valid: false };
      try {
        evaluated = await this.evaluateInteractiveUntilReady(job, controller, committedGeneration, committedUrl);
      } catch (error) {
        this.assertCurrent(job);
        if (this.isClearRequested(job)) return {};
        if (!this.isInteractiveCommitValid(job, committedGeneration, committedUrl)) {
          this.resetInteractiveCommit(job);
          continue;
        }
        throw error;
      }
      this.assertCurrent(job);
      if (this.isClearRequested(job)) return {};
      if (!evaluated.valid || !this.isInteractiveCommitValid(job, committedGeneration, committedUrl)) {
        this.resetInteractiveCommit(job);
        continue;
      }
      const finalUrl = this.safeControllerUrl(controller) ?? job.finalUrl ?? seedUrl;
      const title = this.nonBlank(controller.getTitle());
      if (committedUrl !== undefined && finalUrl !== committedUrl) {
        this.resetInteractiveCommit(job);
        continue;
      }
      if (job.httpFailure !== undefined) throw job.httpFailure;
      const result: JsonObject = { value: evaluated.value };
      if (job.requireCodeInput === true && job.userCode !== undefined) result['code'] = job.userCode;
      if (finalUrl !== undefined) result['finalUrl'] = finalUrl;
      if (title !== undefined) result['title'] = title;
      if (job.profileId !== undefined) {
        const cookieOutcome = await this.waitForInteractiveCommitStep(
          job,
          this.captureCookies(job.profileId, seeds, job.cookieGeneration, job.pinnedHost, job,
            committedGeneration, committedUrl),
          'session',
          committedGeneration,
          committedUrl,
        );
        if (!cookieOutcome.valid) {
          this.assertCurrent(job);
          if (this.isClearRequested(job)) return {};
          this.resetInteractiveCommit(job);
          continue;
        }
      }
      return result;
    }
  }

  private async waitForInteractiveCompletionSettle(job: ArkWebJob): Promise<void> {
    while (
      job.userFinished &&
      job.clearRequested !== true &&
      job.interactiveError === undefined &&
      this.hasUnsettledInteractiveNavigation(job)
    ) {
      this.assertCurrent(job);
      await this.waitPoll(job, 50);
    }
  }

  private waitForInteractiveCommitStep<T>(
    job: ArkWebJob,
    operation: Promise<T>,
    phase: 'script' | 'session',
    committedGeneration: number,
    committedUrl: string | undefined,
  ): Promise<{ valid: true; value: T } | { valid: false }> {
    return new Promise((resolve, reject): void => {
      let settled = false;
      const finish = (outcome?: { valid: true; value: T } | { valid: false }, error?: unknown): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        job.waitRejectors.delete(fail);
        job.waitWakeups.delete(onWake);
        if (error !== undefined) reject(error);
        else resolve(outcome!);
      };
      // Once the secure header overwrite has been dispatched its outcome is
      // authoritative. A late cancel or timeout cannot undo this operation.
      const onWake = (): void => {
        if (job.cookieCommitStarted) return;
        try { this.assertCurrent(job); } catch (error) { finish(undefined, error); return; }
        if (!this.isInteractiveCommitValid(job, committedGeneration, committedUrl)) {
          finish({ valid: false });
        }
      };
      const fail = (error: unknown): void => {
        if (!job.cookieCommitStarted) finish(undefined, error);
      };
      const timer = setTimeout((): void => {
        try { this.assertCurrent(job); } catch (error) { fail(error); return; }
        fail(this.hostFailure('TIMEOUT', 'WebView operation timed out', true, { phase }));
      }, Math.max(0, job.deadlineAt - Date.now()));
      job.waitRejectors.add(fail);
      job.waitWakeups.add(onWake);
      operation.then(
        (value: T): void => {
          if (job.cookieCommitStarted) { finish({ valid: true, value }); return; }
          try { this.assertCurrent(job); } catch (error) { fail(error); return; }
          if (!this.isInteractiveCommitValid(job, committedGeneration, committedUrl)) {
            finish({ valid: false });
            return;
          }
          finish({ valid: true, value });
        },
        (error: unknown): void => {
          if (job.cookieCommitStarted) { finish(undefined, error); return; }
          try { this.assertCurrent(job); } catch (currentError) { fail(currentError); return; }
          if (!this.isInteractiveCommitValid(job, committedGeneration, committedUrl)) {
            finish({ valid: false });
            return;
          }
          fail(error);
        },
      );
      onWake();
    });
  }

  private async evaluateInteractiveUntilReady(
    job: ArkWebJob,
    controller: webview.WebviewController,
    committedGeneration: number,
    committedUrl: string | undefined,
  ): Promise<{ valid: true; value: unknown } | { valid: false }> {
    return this.evaluateScriptUntilReady(job, controller, { generation: committedGeneration, url: committedUrl });
  }

  private async evaluateUntilReady(
    job: ArkWebJob,
    controller: webview.WebviewController,
  ): Promise<unknown> {
    const outcome = await this.evaluateScriptUntilReady(job, controller);
    if (!outcome.valid) {
      throw this.hostFailure('CANCELLED', 'webview.evaluateJavaScript cancelled', false,
        { phase: 'runtime', requestId: job.requestId });
    }
    return outcome.value;
  }

  private async evaluateScriptUntilReady(
    job: ArkWebJob,
    controller: webview.WebviewController,
    commit?: { generation: number; url: string | undefined },
  ): Promise<{ valid: true; value: unknown } | { valid: false }> {
    for (let attempt = 0; attempt < MAX_SCRIPT_EVALUATION_ATTEMPTS; attempt += 1) {
      this.assertCurrent(job);
      if (commit !== undefined && !this.isInteractiveCommitValid(job, commit.generation, commit.url)) {
        return { valid: false };
      }
      let raw: string;
      if (commit !== undefined) {
        const step = await this.waitForInteractiveCommitStep(
          job,
          controller.runJavaScript(job.javaScript),
          'script',
          commit.generation,
          commit.url,
        );
        if (!step.valid) return { valid: false };
        raw = step.value;
      } else {
        raw = await this.waitForOperation(job, controller.runJavaScript(job.javaScript), 'script');
      }
      this.assertCurrent(job);
      if (commit !== undefined && !this.isInteractiveCommitValid(job, commit.generation, commit.url)) {
        return { valid: false };
      }
      const parsed = this.parseJavaScriptValue(raw);
      if (arkWebEvaluationReady(parsed)) {
        return { valid: true, value: parsed };
      }
      await this.waitPoll(job, SCRIPT_RETRY_MS);
      this.assertCurrent(job);
      if (commit !== undefined && !this.isInteractiveCommitValid(job, commit.generation, commit.url)) {
        return { valid: false };
      }
    }
    throw new Error('ARKWEB_SCRIPT_EVALUATION_EXHAUSTED');
  }

  private canCommitInteractiveCookies(
    job: ArkWebJob,
    committedGeneration: number,
    committedUrl: string | undefined,
  ): boolean {
    this.refreshJobCancellationFromOwner(job);
    return job.interactive &&
      this.active === job &&
      !job.networkDenied &&
      job.nativeFailure === undefined &&
      Date.now() < job.deadlineAt &&
      this.isInteractiveCommitValid(job, committedGeneration, committedUrl);
  }

  private async captureCookies(
    profileId: string,
    seeds: ArkWebCookieSeed[],
    expectedGeneration: number | undefined,
    admittedHost: string | undefined,
    job: ArkWebJob,
    committedGeneration: number,
    committedUrl: string | undefined,
  ): Promise<void> {
    if (!job.interactive) {
      return;
    }
    this.assertCurrent(job);
    if (!this.isInteractiveCommitValid(job, committedGeneration, committedUrl)) {
      return;
    }
    const records = await webview.WebCookieManager.fetchAllCookies(true);
    // Native callbacks can finish after cancellation/deadline released the
    // queue. Never import credentials from that obsolete browser job.
    this.assertCurrent(job);
    if (!this.isInteractiveCommitValid(job, committedGeneration, committedUrl)) {
      return;
    }
    const observed: ArkWebObservedCookie[] = [];
    const normalizedAdmittedHost = admittedHost === undefined ? undefined : this.normalizeCookieHost(admittedHost);
    if (normalizedAdmittedHost === undefined) {
      return;
    }
    const observedHosts = [...job.observedHosts];
    for (const record of records) {
      const normalizedDomain = this.normalizeCookieHost(record.domain);
      const allowed = normalizedDomain !== undefined && observedHosts.some((host: string): boolean =>
        isInteractiveCookieDomainScope(host, normalizedDomain, observedHosts));
      if (!allowed) {
        continue;
      }
      const sameSite = this.sameSite(record.samesitePolicy);
      const cookie: ArkWebObservedCookie = {
        name: record.name,
        value: record.value,
        domain: normalizedDomain,
        path: record.path.length > 0 ? record.path : '/',
        secure: record.isSecure,
        httpOnly: record.isHttpOnly,
        hostOnly: !record.domain.startsWith('.'),
      };
      if (!record.isSessionCookie && record.expiresDate.trim().length > 0) {
        cookie.expiresAt = record.expiresDate;
      }
      if (sameSite !== undefined) {
        cookie.sameSite = sameSite;
      }
      observed.push(cookie);
    }
    this.assertCurrent(job);
    if (!this.isInteractiveCommitValid(job, committedGeneration, committedUrl)) {
      return;
    }
    await CookieSessionStore.instance.reconcileArkWebCookies(
      profileId,
      seeds,
      observed,
      expectedGeneration,
      observedHosts,
      (): boolean => this.canCommitInteractiveCookies(job, committedGeneration, committedUrl),
      (): void => {
        if (job.httpFailure !== undefined) throw job.httpFailure;
        job.cookieCommitStarted = true;
      },
      job.confirmationGuard,
    );
  }

  private observeInteractiveHost(job: ArkWebJob, value: string): void {
    if (job.interactive !== true) return;
    const host = httpUrlHostname(value);
    if (host !== undefined && job.pinnedHosts.has(host)) job.observedHosts.add(host);
  }

  private normalizeCookieHost(value: string): string | undefined {
    const normalized = value.trim().toLowerCase()
      .replace(/^\.+/, '').replace(/^\[/, '').replace(/\]$/, '').split('%')[0];
    return normalized.length > 0 ? normalized : undefined;
  }

  private sameSite(
    policy: webview.WebHttpCookieSameSitePolicy,
  ): 'Strict' | 'Lax' | 'None' | undefined {
    switch (policy) {
      case webview.WebHttpCookieSameSitePolicy.STRICT:
        return 'Strict';
      case webview.WebHttpCookieSameSitePolicy.LAX:
        return 'Lax';
      case webview.WebHttpCookieSameSitePolicy.NONE:
        return 'None';
      default:
        return undefined;
    }
  }

  private parseJob(params: JsonObject, requestId: number): ArkWebJob {
    const rawDocument = params['document'];
    if (rawDocument === null || typeof rawDocument !== 'object' || Array.isArray(rawDocument)) {
      throw new Error('webview.evaluateJavaScript requires document object');
    }
    const document = rawDocument as JsonObject;
    const kind = document['kind'];
    let parsedDocument: ArkWebDocument;
    if (kind === 'url') {
      const navigationUrl = this.requiredString(document['url'], 'document.url');
      this.requireHttpUrl(navigationUrl);
      parsedDocument = { kind: 'url', url: navigationUrl };
    } else if (kind === 'html') {
      const body = this.requiredString(document['body'], 'document.body');
      const baseUrl = this.optionalString(document['baseUrl']);
      if (baseUrl !== undefined) {
        this.requireHttpUrl(baseUrl);
      }
      parsedDocument = { kind: 'html', body, baseUrl };
    } else {
      throw new Error('webview.evaluateJavaScript document.kind must be html or url');
    }
    const javaScript = this.requiredString(params['javaScript'], 'javaScript');
    const rawResourceMatcher = params['resourceUrlMatcherJavaScript'];
    const resourceUrlMatcherJavaScript = rawResourceMatcher === undefined ? undefined :
      this.requiredString(rawResourceMatcher, 'resourceUrlMatcherJavaScript');
    if (resourceUrlMatcherJavaScript !== undefined && resourceUrlMatcherJavaScript.length > MAX_RESOURCE_MATCHER_CHARS) {
      throw new Error('resourceUrlMatcherJavaScript exceeds its bounded size');
    }
    const timeoutValue = params['timeoutMillis'];
    const timeoutMs = typeof timeoutValue === 'number' && Number.isFinite(timeoutValue) ?
      Math.floor(timeoutValue) : DEFAULT_TIMEOUT_MS;
    if (timeoutMs <= 0 || timeoutMs > MAX_TIMEOUT_MS) {
      throw new Error(`webview.evaluateJavaScript timeoutMillis must be 1..${MAX_TIMEOUT_MS}`);
    }
    const profileId = this.optionalString(params['profileId']);
    const headers = this.parseHeaders(params['headers'], parsedDocument.kind);
    const settleDelayMillis = this.optionalBoundedMillis(
      params['settleDelayMillis'],
      'settleDelayMillis',
      MAX_TIMEOUT_MS,
    ) ?? 0;
    return {
      requestId,
      operationId: this.nextOperationId++,
      document: parsedDocument,
      javaScript,
      resourceUrlMatcherJavaScript,
      headers,
      settleDelayMillis,
      profileId,
      cookieGeneration: profileId === undefined ? undefined : CookieSessionStore.instance.sessionGeneration(profileId),
      deadlineAt: Date.now() + timeoutMs,
      cancelled: false,
      waitRejectors: new Set<(error: unknown) => void>(),
      waitWakeups: new Set<() => void>(),
      pageReadyAt: 0,
      interactive: false,
      navigationGeneration: 0,
      supersededNavigations: [],
      presentationTitle: '',
      userFinished: false,
      pinnedHosts: new Set<string>(),
      pendingRedirectUrls: new Map<string, number>(),
      observedHosts: new Set<string>(),
    };
  }

  private nextInteractiveRequestId(): number {
    let candidate = 9_000_000;
    while (this.requestOperations.has(candidate)) {
      candidate += 1;
    }
    return candidate;
  }

  private parseHeaders(value: unknown, documentKind: 'html' | 'url'): Array<webview.WebHeader> {
    if (value === undefined || value === null) {
      return [];
    }
    if (documentKind !== 'url' || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('webview.evaluateJavaScript headers require a URL document and object');
    }
    const headers: Array<webview.WebHeader> = [];
    const record = value as JsonObject;
    const keys = Object.keys(record);
    if (keys.length > MAX_REQUEST_HEADERS) {
      throw new Error(`webview.evaluateJavaScript headers exceed ${MAX_REQUEST_HEADERS} entries`);
    }
    let totalBytes = 0;
    for (const key of keys) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype' ||
        key.length === 0 || key.length > MAX_HEADER_NAME_LENGTH || !this.isValidHttpToken(key)) {
        throw new Error(`webview.evaluateJavaScript header name ${key} is invalid`);
      }
      const raw = record[key];
      if (raw === undefined || raw === null || typeof raw === 'object') {
        throw new Error(`webview.evaluateJavaScript header ${key} must be scalar`);
      }
      const headerValue = `${raw}`;
      if (headerValue.length > MAX_HEADER_VALUE_LENGTH ||
        headerValue.indexOf('\r') >= 0 || headerValue.indexOf('\n') >= 0 ||
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(headerValue)) {
        throw new Error(`webview.evaluateJavaScript header ${key} contains an invalid value`);
      }
      totalBytes += key.length + headerValue.length;
      if (totalBytes > MAX_HEADER_BYTES) {
        throw new Error(`webview.evaluateJavaScript headers exceed ${MAX_HEADER_BYTES} bytes`);
      }
      headers.push({ headerKey: key, headerValue });
    }
    return headers;
  }

  private isValidHttpToken(value: string): boolean {
    for (const ch of value) {
      const code = ch.charCodeAt(0);
      const alpha = code >= 65 && code <= 90 || code >= 97 && code <= 122;
      const digit = code >= 48 && code <= 57;
      const tchar = "!#$%&'*+-.^_`|~".indexOf(ch) >= 0;
      if (!alpha && !digit && !tchar) return false;
    }
    return value.length > 0;
  }

  private optionalBoundedMillis(
    value: unknown,
    field: string,
    maximum: number,
  ): number | undefined {
    if (value === undefined || value === null) {
      return undefined;
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`webview.evaluateJavaScript ${field} must be a number`);
    }
    const parsed = Math.floor(value);
    if (parsed < 0 || parsed > maximum) {
      throw new Error(`webview.evaluateJavaScript ${field} must be 0..${maximum}`);
    }
    return parsed;
  }

  private publishInteractivePresentation(job: ArkWebJob): void {
    if (job.interactive && this.active === job && job.loadStarted && job.resourceCapture === undefined) {
      this.publishPresentation(job, true, job.presentationTitle);
    }
  }

  private publishPresentation(job: ArkWebJob, visible: boolean, title: string): void {
    if (this.active !== job || job.surface === undefined) return;
    const rawUrl = job.activeNavigationUrl ?? job.interactiveLoadingUrl ?? job.finalUrl ?? this.documentUrl(job.document);
    this.presentationListener?.({ visible, title, surfaceId: job.surface.id,
      currentUrl: rawUrl === undefined ? undefined : redactedHttpUrl(rawUrl),
      canClear: job.clearInteractiveSession !== undefined, clearOutcome: job.clearOutcome,
      requireCodeInput: job.requireCodeInput,
      navigationPending: visible && this.isInteractiveAdmissionPending(job),
      navigationError: visible ? job.interactiveError : undefined });
  }

  private documentUrl(document: ArkWebDocument): string | undefined {
    return document.kind === 'url' ? document.url : document.baseUrl;
  }

  private refreshJobCancellationFromOwner(job: ArkWebJob): void {
    if (job.interactiveCurrent !== undefined) {
      try { if (!job.interactiveCurrent()) job.cancelled = true; }
      catch (_) { job.cancelled = true; }
    }
    if (job.profileId !== undefined && job.cookieGeneration !== undefined &&
      CookieSessionStore.instance.sessionGeneration(job.profileId) !== job.cookieGeneration) {
      job.cancelled = true;
    }
  }

  private assertCurrent(job: ArkWebJob): void {
    this.refreshJobCancellationFromOwner(job);
    if (job.networkDenied) {
      throw this.hostFailure('NETWORK_POLICY_DENIED', '书源网页请求了不允许的网络地址', false, {phase:'navigation'});
    }
    if (job.cancelled) {
      throw this.hostFailure(
        'CANCELLED',
        'webview.evaluateJavaScript cancelled',
        false,
        { phase: 'runtime', requestId: job.requestId },
      );
    }
    if (job.nativeFailure !== undefined) throw job.nativeFailure;
    if (Date.now() >= job.deadlineAt) {
      const location = job.finalUrl === undefined ? '' : ` at ${redactedHttpUrl(job.finalUrl)}`;
      throw this.hostFailure(
        'TIMEOUT',
        `webview.evaluateJavaScript timed out${location}`,
        true,
        { phase: 'runtime', finalUrl: job.finalUrl === undefined ? '' : redactedHttpUrl(job.finalUrl) },
      );
    }
  }

  private detectChallengeType(
    value: unknown,
    finalUrl: string | undefined,
    title: string | undefined,
  ): string | undefined {
    const address = (finalUrl ?? '').toLowerCase();
    const pageTitle = (title ?? '').toLowerCase();
    const html = typeof value === 'string' ? value.slice(0, 64 * 1024).toLowerCase() : '';
    if (html.includes('g-recaptcha') || address.includes('recaptcha')) {
      return 'recaptcha';
    }
    if (html.includes('h-captcha') || address.includes('hcaptcha')) {
      return 'hcaptcha';
    }
    if (html.includes('cf-turnstile') || html.includes('cf-chl-') ||
      address.includes('/cdn-cgi/challenge-platform/')) {
      return 'cloudflare_js';
    }
    if (html.includes('slider-captcha') || html.includes('slide-verify') ||
      pageTitle.includes('滑块验证')) {
      return 'slider_captcha';
    }
    const challengeAddress = address.includes('/challenge') || address.includes('/captcha') ||
      address.includes('/verify');
    const challengeTitle = pageTitle.includes('verify you are human') ||
      pageTitle.includes('human verification') || pageTitle.includes('人机验证') ||
      pageTitle.includes('安全验证');
    if (challengeAddress || challengeTitle) {
      return 'human_verification';
    }
    return undefined;
  }

  private hostFailure(
    code: string,
    message: string,
    retryable: boolean,
    details: JsonObject,
  ): ArkWebHostFailure {
    return { code, message, retryable, details };
  }

  private parseJavaScriptValue(raw: string): unknown {
    try {
      return JSON.parse(raw) as unknown;
    } catch (_) {
      return raw;
    }
  }

  private requiredString(value: unknown, field: string): string {
    const parsed = this.optionalString(value);
    if (parsed === undefined) {
      throw new Error(`webview.evaluateJavaScript requires non-empty ${field}`);
    }
    return parsed;
  }

  private optionalString(value: unknown): string | undefined {
    if (typeof value !== 'string' || value.trim().length === 0) {
      return undefined;
    }
    return value;
  }

  private requireHttpUrl(value: string): void {
    const host = httpUrlHostname(value);
    if (host === undefined || isBlockedInteractiveHost(host)) {
      throw new Error('webview document URL must use http or https on a public host');
    }
  }

  private nonBlank(value: string): string | undefined {
    return value.trim().length > 0 && value !== 'about:blank' ? value : undefined;
  }
}

registerArkWebExecutionHost(ArkWebExecutor.instance);
