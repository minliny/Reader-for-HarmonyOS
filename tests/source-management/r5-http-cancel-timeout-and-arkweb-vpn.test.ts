import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_OHOS_URL_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

interface NetState {
  dnsAddresses: string[];
  cancelledRequests: unknown[];
  rcpFetchImpl: (req: unknown) => Promise<unknown>;
  setHostIpCalls: Array<{ host: string; ip: string; ttl: number }>;
  clearHostIpCalls: string[];
  proxyApplyCalls: number;
  proxyApplyImpl?: (ack: () => void) => void;
  proxyRemoveCalls: number;
  proxyRemoveImpl?: (ack: () => void) => void;
  netListeners: Map<string, Array<() => void>>;
  vpnListeners: Map<string, Array<() => void>>;
  currentUrl?: string;
  stopCalls: number;
  getAddressesByNameImpl?: () => Promise<Array<{ address: string }>>;
}

const state: NetState = {
  dnsAddresses: ['93.184.216.34'],
  cancelledRequests: [],
  rcpFetchImpl: async () => ({
    statusCode: 200,
    headers: { 'content-type': 'text/plain' },
    body: Uint8Array.from(Buffer.from('ok')).buffer,
  }),
  setHostIpCalls: [],
  clearHostIpCalls: [],
  proxyApplyCalls: 0,
  proxyRemoveCalls: 0,
  netListeners: new Map(),
  vpnListeners: new Map(),
  stopCalls: 0,
};

(globalThis as Record<string, unknown>)['__r5NetState'] = state;
(globalThis as Record<string, unknown>)['canIUse'] = () => true;

const hooks = registerStrictHarmonyHooks({
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  specifiers: {
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.url': STRICT_OHOS_URL_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@ohos.systemDateTime': 'export default { TimeType: { ACTIVE: 1 }, getUptime() { return 1000; } };',
    '@ohos.security.asset': 'export default { async query() { return []; }, async add() {}, async update() {}, async remove() {} };',
    '@ohos.web.netErrorList': 'export const WebNetErrorList = { ERR_FAILED: -2, ERR_ABORTED: -3, ERR_PROXY_CONNECTION_FAILED: -130, ERR_TUNNEL_CONNECTION_FAILED: -111, ERR_PROXY_AUTH_UNSUPPORTED: -115, ERR_PROXY_AUTH_REQUESTED: -127, ERR_MANDATORY_PROXY_CONFIGURATION_FAILED: -131, ERR_PROXY_CERTIFICATE_INVALID: -136, ERR_HTTPS_PROXY_TUNNEL_RESPONSE_REDIRECT: -140, ERR_UNABLE_TO_REUSE_CONNECTION_FOR_PROXY_AUTH: -170, ERR_UNEXPECTED_PROXY_AUTH: -323, ERR_PROXY_AUTH_REQUESTED_WITH_NO_CONNECTION: -364, ERR_PROXY_HTTP_1_1_REQUIRED: -365, ERR_CERT_COMMON_NAME_INVALID: -200, ERR_CERT_END: -219, ERR_SSL_PROTOCOL_ERROR: -107, ERR_SSL_VERSION_OR_CIPHER_MISMATCH: -113, ERR_BAD_SSL_CLIENT_AUTH_CERT: -117, ERR_SSL_CLIENT_AUTH_CERT_NEEDED: -110 };',
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
    '@kit.RemoteCommunicationKit': `
      export const rcp = {
        Request: class {
          constructor(url, method, headers, content) {
            this.url = url; this.method = method; this.headers = headers; this.content = content;
          }
        },
        createSession() {
          const st = globalThis.__r5NetState;
          return {
            fetch(req) { return st.rcpFetchImpl(req); },
            cancel(req) { st.cancelledRequests.push(req); },
            close() {},
          };
        },
      };
    `,
    '@ohos.net.connection': `
      function makeHandle(netId) {
        return {
          netId,
          async getAddressesByName() {
            if (globalThis.__r5NetState.getAddressesByNameImpl) {
              return globalThis.__r5NetState.getAddressesByNameImpl();
            }
            return globalThis.__r5NetState.dnsAddresses.map((address) => ({ address }));
          },
        };
      }
      export default {
        async getAppNet() { return makeHandle(0); },
        async getDefaultNet() { return makeHandle(100); },
        async getAllNets() { return [makeHandle(100)]; },
        async getAddressesByName() {
          if (globalThis.__r5NetState.getAddressesByNameImpl) {
            return globalThis.__r5NetState.getAddressesByNameImpl();
          }
          return globalThis.__r5NetState.dnsAddresses.map((address) => ({ address }));
        },
        async getDefaultHttpProxy() { return { host: '', port: 0, exclusionList: [] }; },
        getPacFileUrl() { return ''; },
        findProxyForUrl() { return 'DIRECT'; },
        async getConnectionProperties() { return { interfaceName: 'eth0', routes: [] }; },
        async getNetCapabilities() { return { networkCap: [11], bearerTypes: [1] }; },
        createNetConnection(specifier) {
          const st = globalThis.__r5NetState;
          const isVpn = Boolean(specifier?.netCapabilities?.bearerTypes?.includes(4));
          const targetMap = isVpn ? st.vpnListeners : st.netListeners;
          return {
            register(cb) { cb(undefined); },
            unregister() {},
            on(event, cb) {
              const list = targetMap.get(event) ?? [];
              list.push(cb);
              targetMap.set(event, list);
            },
          };
        },
        NetCap: { NET_CAPABILITY_NOT_METERED: 11 },
        NetBearType: { BEARER_CELLULAR: 0, BEARER_WIFI: 1, BEARER_VPN: 4 },
      };
    `,
    '@ohos.web.webview': `
      const s = globalThis.__r5NetState;
      export default {
        WebHttpCookieSameSitePolicy: { STRICT: 0, LAX: 1, NONE: 2 },
        WebCookieManager: {
          clearAllCookiesSync() {},
          configCookieSync() {},
          fetchCookieSync() { return ''; },
          fetchAllCookies() { return Promise.resolve([]); },
        },
        ProxyConfig: class { insertDirectRule() {} },
        ProxyController: {
          applyProxyOverride(_c, cb) {
            s.proxyApplyCalls += 1;
            if (s.proxyApplyImpl) s.proxyApplyImpl(cb);
            else cb?.();
          },
          removeProxyOverride(cb) {
            s.proxyRemoveCalls += 1;
            if (s.proxyRemoveImpl) s.proxyRemoveImpl(cb);
            else cb?.();
          },
        },
        WebviewController: class {
          loadUrl(url) { s.currentUrl = url; }
          loadData() {}
          runJavaScript() { return Promise.resolve('"<html></html>"'); }
          getUrl() { return s.currentUrl ?? 'https://vpn-check.example/'; }
          getTitle() { return 'Check'; }
          stop() { s.stopCalls += 1; }
          static setHostIP(host, ip, ttl) { s.setHostIpCalls.push({ host, ip, ttl }); }
          static clearHostIP(host) { s.clearHostIpCalls.push(host); }
        },
      };
    `,
  },
});

const { HttpExecuteHost } = await import('../../entry/src/main/ets/platform/network/HttpExecuteHost.ts');
const { ArkWebExecutor } = await import('../../entry/src/main/ets/platform/network/ArkWebExecutor.ts');
const { prepareNetworkTarget, resetNetworkMetadataObserverForTests } = await import(
  '../../entry/src/main/ets/platform/network/NetworkRoutePolicy.ts'
);
hooks.deregister();

function fireVpnEvent(event: string): void {
  for (const cb of state.vpnListeners.get(event) ?? []) cb();
}

test('L-P0-3: HttpExecuteHost maps caller isCancelled() to Core ErrorCode CANCELLED and deadline timeout to TIMEOUT', async () => {
  HttpExecuteHost.resetRcpSession();
  state.cancelledRequests.length = 0;

  // 1) Caller abort via isCancelled() before runtime.cancel arrives.
  let cancelled = false;
  const fetchStarted = Promise.withResolvers<void>();
  state.rcpFetchImpl = async () => {
    fetchStarted.resolve();
    return new Promise<unknown>(() => {});
  };
  const abortedPromise = HttpExecuteHost.instance.executeForCore(
    { url: 'https://example.com/abort', method: 'GET', timeoutMs: 30_000 },
    301,
    1,
    undefined,
    () => cancelled,
    true,
  );
  await fetchStarted.promise;
  cancelled = true;

  let cancelError: unknown;
  try {
    await abortedPromise;
  } catch (error) {
    cancelError = error;
  }
  assert.ok(cancelError instanceof Error, 'aborted executeForCore must reject');
  assert.equal((cancelError as { code?: unknown }).code, 'CANCELLED', `expected CANCELLED, got ${String((cancelError as { code?: unknown }).code)} (${cancelError.message})`);
  assert.equal((cancelError as { retryable?: unknown }).retryable, false);

  // 2) Deadline expiry (cancelDeadline) maps to Core ErrorCode TIMEOUT.
  state.rcpFetchImpl = async () => new Promise<unknown>(() => {});
  let timeoutError: unknown;
  try {
    await HttpExecuteHost.instance.executeForCore(
      { url: 'https://example.com/slow', method: 'GET', timeoutMs: 40 },
      302,
      2,
      undefined,
      () => false,
      true,
    );
  } catch (error) {
    timeoutError = error;
  }
  assert.ok(timeoutError instanceof Error, 'timed-out executeForCore must reject');
  assert.equal((timeoutError as { code?: unknown }).code, 'TIMEOUT', `expected TIMEOUT, got ${String((timeoutError as { code?: unknown }).code)} (${timeoutError.message})`);
  assert.equal((timeoutError as { retryable?: unknown }).retryable, true);
});

test('L-P0-3: HttpExecuteHost maps cancel(requestId) to Core ErrorCode CANCELLED with non-retryable transport details', async () => {
  HttpExecuteHost.resetRcpSession();
  state.cancelledRequests.length = 0;

  const fetchStarted = Promise.withResolvers<void>();
  state.rcpFetchImpl = async () => {
    fetchStarted.resolve();
    return new Promise<unknown>(() => {});
  };
  const promise = HttpExecuteHost.instance.executeForCore(
    { url: 'https://example.com/cancel-by-id', method: 'GET', timeoutMs: 30_000 },
    401,
    1,
    undefined,
    () => false,
    true,
  );
  await fetchStarted.promise;
  HttpExecuteHost.instance.cancel(401);

  let cancelError: unknown;
  try {
    await promise;
  } catch (error) {
    cancelError = error;
  }
  assert.ok(cancelError instanceof Error, 'cancelled executeForCore must reject');
  assert.equal((cancelError as { code?: unknown }).code, 'CANCELLED');
  assert.equal((cancelError as { retryable?: unknown }).retryable, false);
  assert.deepEqual((cancelError as { details?: unknown }).details, { category: 'CANCELLED', phase: 'transport' });
});

test('U-P0-7: ArkWebExecutor clears ownedDnsPins and evicts proxyLease on VPN/network metadata invalidation', async () => {
  state.setHostIpCalls.length = 0;
  state.clearHostIpCalls.length = 0;
  state.proxyApplyCalls = 0;
  state.proxyRemoveCalls = 0;
  state.proxyRemoveImpl = undefined;

  // Ensure NetworkRoutePolicy installs the real BEARER_VPN NetConnection listener.
  await prepareNetworkTarget('https://vpn-init.example/');

  const executor = new ArkWebExecutor();
  const internal = executor as unknown as {
    ownedDnsPins: Map<string, { host: string; ttlMs: number }>;
    proxyLease: { direct: boolean; admission: { phase: string; acknowledge(a: unknown): boolean; configuration: unknown }; releaseRequested: boolean } | undefined;
    configureProxy(job: { route?: { bypassSystemProxy?: boolean }; deadlineAt: number; waitRejectors: Set<unknown> }): Promise<void>;
  };

  // Seed a pinned DNS entry (simulating setHostIP after Fake-IP/direct lookup) and a direct proxyLease.
  internal.ownedDnsPins.set('stale-pin.example', { host: 'stale-pin.example', ttlMs: 30_000 });
  await internal.configureProxy({
    route: { bypassSystemProxy: true },
    deadlineAt: Date.now() + 5_000,
    waitRejectors: new Set(),
  });
  assert.equal(state.proxyApplyCalls, 1);
  assert.ok(internal.proxyLease !== undefined);

  // Trigger VPN toggle (BEARER_VPN netCapabilitiesChange).
  fireVpnEvent('netCapabilitiesChange');

  assert.deepEqual(state.clearHostIpCalls, ['stale-pin.example'], 'VPN change must immediately clearHostIP for all ownedDnsPins');
  assert.equal(internal.ownedDnsPins.size, 0, 'ownedDnsPins must be emptied immediately on VPN change');
  assert.equal(state.proxyRemoveCalls, 1, 'VPN change must remove direct proxy override');
  assert.equal(internal.proxyLease, undefined, 'settled proxyLease must be evicted immediately on VPN change');

  // Also verify async removeProxyOverride keeps tracking until ACK, then evicts proxyLease.
  let releaseRemoveAck: (() => void) | undefined;
  state.proxyRemoveImpl = (cb) => { releaseRemoveAck = cb; };
  await internal.configureProxy({
    route: { bypassSystemProxy: true },
    deadlineAt: Date.now() + 5_000,
    waitRejectors: new Set(),
  });
  fireVpnEvent('netAvailable');
  assert.equal(state.proxyRemoveCalls, 2);
  assert.equal(internal.proxyLease?.releaseRequested, true);
  releaseRemoveAck?.();
  assert.equal(internal.proxyLease, undefined, 'proxyLease must be evicted once async removeProxyOverride ACKs');

  resetNetworkMetadataObserverForTests();
});

test('U-P0-7-F3: configureProxy fails fast (<100ms) on VPN switch during pending ACK and clears active pinnedHosts', async () => {
  state.setHostIpCalls.length = 0;
  state.clearHostIpCalls.length = 0;
  state.proxyApplyCalls = 0;
  state.proxyRemoveCalls = 0;
  state.proxyApplyImpl = undefined;
  state.proxyRemoveImpl = undefined;
  state.stopCalls = 0;

  await prepareNetworkTarget('https://vpn-f3-init.example/');

  const executor = new ArkWebExecutor();
  const internal = executor as unknown as {
    active: {
      surface?: { id: number; requestId: number; controller: { stop(): void; loadUrl(u: string): void } };
      requestId: number;
      operationId: number;
      document: { kind: 'url'; url: string };
      javaScript: string;
      headers: unknown[];
      settleDelayMillis: number;
      deadlineAt: number;
      cancelled: boolean;
      pinnedHost?: string;
      pinnedHosts: Set<string>;
      pendingRedirectUrls: Map<string, number>;
      route?: { bypassSystemProxy?: boolean };
      proxyLease?: { releaseRequested: boolean; admission: { phase: string } };
      nativeFailure?: { code?: string; retryable?: boolean; details?: { phase?: string } };
      loadStarted?: boolean;
      waitRejectors: Set<(error: unknown) => void>;
      waitWakeups: Set<() => void>;
      pageReadyAt: number;
      interactive: boolean;
      navigationGeneration: number;
      supersededNavigations: unknown[];
      presentationTitle: string;
      userFinished: boolean;
      observedHosts: Set<string>;
    } | undefined;
    surfaceLease: { surface: unknown; attached: boolean; retired: boolean } | undefined;
    ownedDnsPins: Map<string, { host: string; ttlMs: number }>;
    proxyLease: { direct: boolean; admission: { phase: string }; releaseRequested: boolean } | undefined;
    configureProxy(job: Record<string, unknown>): Promise<void>;
  };

  // (a) Direct override ACK hangs while deadlineAt is 30s in the future.
  // VPN toggle must abort configureProxy in <100ms (never hanging for 5s/30s).
  let releaseApplyAck: (() => void) | undefined;
  let releaseRemoveAck: (() => void) | undefined;
  state.proxyApplyImpl = (cb) => { releaseApplyAck = cb; };
  state.proxyRemoveImpl = (cb) => { releaseRemoveAck = cb; };

  const configureJob = {
    requestId: 101,
    operationId: 101,
    document: { kind: 'url' as const, url: 'https://vpn-cfg.example/' },
    javaScript: '',
    headers: [],
    settleDelayMillis: 0,
    cancelled: false,
    pinnedHosts: new Set<string>(['vpn-cfg.example']),
    pendingRedirectUrls: new Map<string, number>(),
    route: { bypassSystemProxy: true },
    deadlineAt: Date.now() + 30_000,
    waitRejectors: new Set<(error: unknown) => void>(),
    waitWakeups: new Set<() => void>(),
    pageReadyAt: 0,
    interactive: false,
    navigationGeneration: 1,
    supersededNavigations: [],
    presentationTitle: '',
    userFinished: false,
    observedHosts: new Set<string>(),
  };
  internal.active = configureJob;
  const startedAt = Date.now();
  const configurePromise = internal.configureProxy(configureJob);
  setTimeout(() => fireVpnEvent('netCapabilitiesChange'), 10);

  const raced = await Promise.race([
    configurePromise.then(() => 'resolved', (err: unknown) => err),
    new Promise<string>((resolve) => setTimeout(() => resolve('HUNG_TIMEOUT'), 100)),
  ]);
  const elapsedMs = Date.now() - startedAt;
  assert.notEqual(raced, 'HUNG_TIMEOUT', `configureProxy hung >100ms on VPN toggle (${elapsedMs}ms)`);
  assert.ok(raced instanceof Error, `expected route-changed Error, got ${String(raced)}`);
  assert.equal((raced as { code?: string }).code, 'NETWORK_ERROR');
  assert.equal((raced as { retryable?: boolean }).retryable, true);
  assert.equal((raced as { details?: { phase?: string } }).details?.phase, 'route');

  // Once stale apply ACK finally arrives, removeProxyOverride must run and retire proxyLease.
  releaseApplyAck?.();
  assert.equal(state.proxyRemoveCalls, 1, 'late configure ACK after releaseRequested must trigger removeProxyOverride');
  releaseRemoveAck?.();
  assert.equal(internal.proxyLease, undefined, 'proxyLease must be evicted once deferred remove ACKs');
  internal.active = undefined;

  // (a2) Non-direct lease invalidated while configuring must also evict proxyLease when late configure ACK arrives.
  state.proxyApplyImpl = undefined;
  state.proxyRemoveImpl = (cb) => { releaseRemoveAck = cb; };
  const nonDirectJob = {
    ...configureJob,
    requestId: 102,
    operationId: 102,
    route: { bypassSystemProxy: false },
    pinnedHosts: new Set<string>(['vpn-cfg.example']),
    pendingRedirectUrls: new Map<string, number>(),
    waitRejectors: new Set<(error: unknown) => void>(),
    waitWakeups: new Set<() => void>(),
    nativeFailure: undefined,
  };
  internal.active = nonDirectJob;
  const nonDirectPromise = internal.configureProxy(nonDirectJob);
  setTimeout(() => fireVpnEvent('netAvailable'), 10);
  const nonDirectOutcome = await Promise.race([
    nonDirectPromise.then(() => 'resolved', (err: unknown) => err),
    new Promise<string>((resolve) => setTimeout(() => resolve('HUNG_TIMEOUT'), 100)),
  ]);
  assert.notEqual(nonDirectOutcome, 'HUNG_TIMEOUT', 'non-direct configureProxy hung on VPN toggle');
  assert.ok(nonDirectOutcome instanceof Error);
  releaseRemoveAck?.();
  assert.equal(internal.proxyLease, undefined, 'retired non-direct proxyLease must not stay dangling');
  internal.active = undefined;

  // (b) Active interactive page load: VPN toggle clears pinnedHosts/pinnedHost, aborts job, and blocks redirects.
  state.proxyRemoveImpl = undefined;
  let waitedError: unknown;
  const surface = {
    id: 99,
    requestId: 777,
    controller: { stop() { state.stopCalls += 1; }, loadUrl() {} },
  };
  const activeJob = {
    surface,
    requestId: 777,
    operationId: 777,
    document: { kind: 'url' as const, url: 'https://vpn-active.example/start' },
    javaScript: '',
    headers: [],
    settleDelayMillis: 0,
    deadlineAt: Date.now() + 30_000,
    cancelled: false,
    pinnedHost: 'vpn-active.example',
    pinnedHosts: new Set(['vpn-active.example']),
    pendingRedirectUrls: new Map([['https://redir.example/a', 1]]),
    route: { bypassSystemProxy: false },
    loadStarted: true,
    waitRejectors: new Set<(error: unknown) => void>([(err) => { waitedError = err; }]),
    waitWakeups: new Set<() => void>(),
    pageReadyAt: 0,
    interactive: true,
    navigationGeneration: 1,
    supersededNavigations: [],
    presentationTitle: 'Login',
    userFinished: false,
    observedHosts: new Set(['vpn-active.example']),
  };
  internal.ownedDnsPins.set('vpn-active.example', { host: 'vpn-active.example', ttlMs: 30_000 });
  internal.active = activeJob;
  internal.surfaceLease = { surface, attached: true, retired: false };
  state.dnsAddresses = ['1.2.3.4'];
  let redirectPinAttempts = 0;
  const origDns = state.dnsAddresses;
  Object.defineProperty(state, 'dnsAddresses', {
    configurable: true,
    get() { redirectPinAttempts += 1; return origDns; },
  });

  fireVpnEvent('netCapabilitiesChange');

  assert.equal(activeJob.pinnedHosts.size, 0, 'VPN invalidation must clear job.pinnedHosts');
  assert.equal(activeJob.pinnedHost, undefined, 'VPN invalidation must clear job.pinnedHost');
  assert.equal(activeJob.pendingRedirectUrls.size, 0, 'VPN invalidation must clear pendingRedirectUrls');
  assert.ok(activeJob.nativeFailure !== undefined, 'VPN invalidation must set retryable route nativeFailure');
  assert.equal(activeJob.nativeFailure?.retryable, true);
  assert.equal(activeJob.nativeFailure?.details?.phase, 'route');
  assert.ok(waitedError !== undefined, 'VPN invalidation must reject active pending waits');
  assert.ok(state.stopCalls >= 1, 'VPN invalidation must stop active WebviewController');

  // Same-host redirect and cross-host GET redirect must both be blocked without initiating DNS/pinning.
  assert.equal(
    executor.blockNetworkUrl('https://vpn-active.example/next', surface as never, true, 'GET'),
    true,
    'subsequent same-host request must be blocked after VPN invalidation',
  );
  assert.equal(
    executor.blockNetworkUrl('https://other-host.example/redir', surface as never, true, 'GET'),
    true,
    'subsequent redirect must be blocked after VPN invalidation',
  );
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(redirectPinAttempts, 0, 'aborted job must never call pinDocumentTarget/DNS for post-invalidation redirect');

  Object.defineProperty(state, 'dnsAddresses', { configurable: true, writable: true, value: origDns });

  // (c) In-flight admitInteractiveRedirect suspended in DNS lookup: VPN invalidation must prevent loadUrl
  // and must not overwrite network.routeChanged with recordInteractiveError or set cancelled=true.
  let loadUrlCalls = 0;
  const redirectSurface = {
    id: 100,
    requestId: 778,
    controller: { stop() { state.stopCalls += 1; }, loadUrl() { loadUrlCalls += 1; } },
  };
  const redirectJob = {
    ...activeJob,
    surface: redirectSurface,
    requestId: 778,
    operationId: 778,
    cancelled: false,
    pinnedHost: 'vpn-origin.example',
    pinnedHosts: new Set(['vpn-origin.example']),
    pendingRedirectUrls: new Map<string, number>(),
    nativeFailure: undefined,
    interactiveError: undefined,
    interactiveAdmissionGeneration: undefined,
    waitRejectors: new Set<(error: unknown) => void>(),
    waitWakeups: new Set<() => void>(),
    navigationGeneration: 1,
    supersededNavigations: [],
    observedHosts: new Set(['vpn-origin.example']),
  };
  internal.active = redirectJob;
  internal.surfaceLease = { surface: redirectSurface, attached: true, retired: false };
  const dnsEntered = Promise.withResolvers<void>();
  const releaseDns = Promise.withResolvers<Array<{ address: string }>>();
  state.getAddressesByNameImpl = async () => {
    dnsEntered.resolve();
    return releaseDns.promise;
  };
  const redirectInternal = executor as unknown as {
    admitInteractiveRedirect(job: typeof redirectJob, surface: typeof redirectSurface, url: string): Promise<void>;
  };
  const admitPromise = redirectInternal.admitInteractiveRedirect(
    redirectJob, redirectSurface, 'https://redirect-in-flight.example/login',
  );
  await dnsEntered.promise;
  fireVpnEvent('netCapabilitiesChange');
  releaseDns.resolve([{ address: '203.0.113.10' }]);
  await admitPromise;
  state.getAddressesByNameImpl = undefined;

  assert.equal(loadUrlCalls, 0, 'in-flight admitInteractiveRedirect must never call loadUrl after VPN invalidation');
  assert.equal(redirectJob.cancelled, false, 'route invalidation must remain distinct from user cancellation');
  assert.equal(redirectJob.interactiveError, undefined, 'route invalidation must not be overwritten by recordInteractiveError');
  assert.equal(redirectJob.nativeFailure?.details?.phase, 'route');
  assert.equal(redirectJob.nativeFailure?.retryable, true);
  assert.equal(executor.isSurfaceCurrent(redirectSurface as never), false);
  resetNetworkMetadataObserverForTests();
});
