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

type MockRcpRequest = {
  url: string;
  method: string;
  headers: Record<string, string>;
  content?: ArrayBuffer;
  configuration: {
    proxy: unknown;
    dns?: { dnsRules: Array<{ host: string; port: number; ipAddresses: string[] }> };
    security?: { remoteValidation: string };
    transfer: { autoRedirect: boolean; connectionReusePolicy?: string };
    tracing: { httpEventsHandler: {
      onStatusCodeReceive: (status: number) => void;
      onHeaderReceive: (headers: Record<string, string>) => void;
      onDataReceive: (chunk: ArrayBuffer) => number;
    } };
  };
};

type MockRcpSession = {
  id: number;
  closed: boolean;
  fetch: (req: MockRcpRequest) => Promise<unknown>;
  cancel: (req: MockRcpRequest) => void;
  close: () => void;
};

type MockNetState = {
  rcpCapability: boolean;
  createSessionCalls: number;
  createSessionFailCount: number;
  createdSessions: MockRcpSession[];
  activeRcpFetches: number;
  maxConcurrentRcpFetches: number;
  rcpFetchImpl: (session: MockRcpSession, req: MockRcpRequest) => Promise<unknown>;
  cancelledRequests: MockRcpRequest[];
  defaultProxy: { host: string; port: number; exclusionList: string[] };
  pacFileUrl: string;
  findProxyForUrlImpl: (url: string) => string;
  dnsAddresses: string[];
  dnsLookups: string[];
  syntheticRoutes: { interface: string; destination: { prefixLength: number; address: { address: string } } }[];
  netListeners: Map<string, Array<() => void>>;
  netRegisterError: Error | undefined;
  netRegisterImpl: ((callback: (error?: Error) => void) => void) | undefined;
  netRegisterCalls: number;
  networkCap: number[] | undefined;
  bearerTypes: number[] | undefined;
  defaultNetLookup: (() => Promise<{ netId: number }>) | undefined;
  capabilitiesByNetId: Map<number, { networkCap?: number[]; bearerTypes?: number[] }>;
  capabilitiesLookup: ((network: { netId: number }) =>
    Promise<{ networkCap?: number[]; bearerTypes?: number[] }>) | undefined;
};

const state: MockNetState = {
  rcpCapability: true,
  createSessionCalls: 0,
  createSessionFailCount: 0,
  createdSessions: [],
  activeRcpFetches: 0,
  maxConcurrentRcpFetches: 0,
  rcpFetchImpl: async () => ({ statusCode: 200, headers: { 'content-type': 'text/plain' }, body: Uint8Array.from(Buffer.from('ok')).buffer }),
  cancelledRequests: [],
  defaultProxy: { host: '', port: 0, exclusionList: [] },
  pacFileUrl: '',
  findProxyForUrlImpl: () => 'DIRECT',
  dnsAddresses: ['93.184.216.34'],
  dnsLookups: [],
  syntheticRoutes: [],
  netListeners: new Map(),
  netRegisterError: undefined,
  netRegisterImpl: undefined,
  netRegisterCalls: 0,
  networkCap: undefined,
  bearerTypes: undefined,
  defaultNetLookup: undefined,
  capabilitiesByNetId: new Map(),
  capabilitiesLookup: undefined,
};

function resetMockState(): void {
  state.rcpCapability = true;
  state.createSessionCalls = 0;
  state.createSessionFailCount = 0;
  state.createdSessions = [];
  state.activeRcpFetches = 0;
  state.maxConcurrentRcpFetches = 0;
  state.rcpFetchImpl = async () => ({
    statusCode: 200,
    headers: { 'content-type': 'text/plain' },
    body: Uint8Array.from(Buffer.from('ok')).buffer,
  });
  state.cancelledRequests = [];
  state.defaultProxy = { host: '', port: 0, exclusionList: [] };
  state.pacFileUrl = '';
  state.findProxyForUrlImpl = () => 'DIRECT';
  state.dnsAddresses = ['93.184.216.34'];
  state.dnsLookups = [];
  state.syntheticRoutes = [];
  state.netRegisterError = undefined;
  state.netRegisterImpl = undefined;
  state.netRegisterCalls = 0;
  state.networkCap = undefined;
  state.bearerTypes = undefined;
  state.defaultNetLookup = undefined;
  state.capabilitiesByNetId.clear();
  state.capabilitiesLookup = undefined;
}

(globalThis as Record<string, unknown>)['__testNetState'] = state;
(globalThis as Record<string, unknown>)['canIUse'] = () => state.rcpCapability;

const stubModules = new Map<string, string>([
  ['@kit.PerformanceAnalysisKit', STRICT_PERFORMANCE_KIT_STUB],
  ['@ohos.url', STRICT_OHOS_URL_STUB],
  ['@ohos.util', STRICT_OHOS_UTIL_STUB],
  ['@ohos.security.asset', 'const enums = new Proxy({}, { get: () => new Proxy({}, { get: (_t, k) => String(k) }) }); export default new Proxy({ async query() { return []; }, async add() {}, async update() {}, async remove() {} }, { get(target, prop) { return prop in target ? target[prop] : enums[prop]; } });'],
  ['libreader_core_napi.so', STRICT_CORE_NAPI_HOST_STUB],
  ['@kit.RemoteCommunicationKit', `
    export const rcp = {
      Request: class {
        constructor(url, method, headers, content) {
          this.url = url;
          this.method = method;
          this.headers = headers;
          this.content = content;
          this.configuration = undefined;
        }
      },
      createSession() {
        const st = globalThis.__testNetState;
        st.createSessionCalls += 1;
        if (st.createSessionFailCount > 0) {
          st.createSessionFailCount -= 1;
          throw new Error('transient createSession error');
        }
        const session = {
          id: st.createdSessions.length + 1,
          closed: false,
          async fetch(req) {
            if (session.closed) {
              const err = new Error('session closed');
              err.code = 1007900993;
              throw err;
            }
            st.activeRcpFetches += 1;
            st.maxConcurrentRcpFetches = Math.max(st.maxConcurrentRcpFetches, st.activeRcpFetches);
            try {
              return await st.rcpFetchImpl(session, req);
            } finally {
              st.activeRcpFetches -= 1;
            }
          },
          cancel(req) { st.cancelledRequests.push(req); },
          close() {
            session.closed = true;
          },
        };
        st.createdSessions.push(session);
        return session;
      },
    };
  `],
  ['@ohos.net.connection', `
    export default {
      async getAppNet() { return { netId: 0 }; },
      async getDefaultNet() {
        const st = globalThis.__testNetState;
        const selected = st.defaultNetLookup === undefined ? { netId: 100 } : await st.defaultNetLookup();
        return {
          netId: selected.netId,
          async getAddressesByName() {
            return globalThis.__testNetState.dnsAddresses.map((address) => ({ address }));
          },
        };
      },
      async getAddressesByName(host) {
        globalThis.__testNetState.dnsLookups.push(host);
        return globalThis.__testNetState.dnsAddresses.map((address) => ({ address }));
      },
      async getDefaultHttpProxy() {
        const p = globalThis.__testNetState.defaultProxy;
        return { host: p.host, port: p.port, exclusionList: [...p.exclusionList] };
      },
      getPacFileUrl() {
        return globalThis.__testNetState.pacFileUrl;
      },
      findProxyForUrl(url) {
        return globalThis.__testNetState.findProxyForUrlImpl(url);
      },
      async getConnectionProperties() {
        return { interfaceName: 'eth0', routes: globalThis.__testNetState.syntheticRoutes };
      },
      async getNetCapabilities(network) {
        const st = globalThis.__testNetState;
        if (st.capabilitiesLookup !== undefined) return st.capabilitiesLookup(network);
        return st.capabilitiesByNetId.get(network.netId) ?? {
          networkCap: globalThis.__testNetState.networkCap,
          bearerTypes: globalThis.__testNetState.bearerTypes,
        };
      },
      createNetConnection() {
        return {
          register(callback) {
            const st = globalThis.__testNetState;
            st.netRegisterCalls += 1;
            if (st.netRegisterImpl !== undefined) {
              st.netRegisterImpl(callback);
              return;
            }
            callback(st.netRegisterError);
          },
          unregister() {},
          on(event, cb) {
            const st = globalThis.__testNetState;
            const list = st.netListeners.get(event) ?? [];
            list.push(cb);
            st.netListeners.set(event, list);
          },
        };
      },
      NetCap: { NET_CAPABILITY_NOT_METERED: 11 },
      NetBearType: { BEARER_CELLULAR: 0, BEARER_WIFI: 1 },
    };
  `],
]);

const hooks = registerStrictHarmonyHooks({
  specifiers: stubModules,
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
});

const { HttpExecuteHost } = await import('../../entry/src/main/ets/platform/network/HttpExecuteHost.ts');
const { parseRetry } = await import('../../entry/src/main/ets/platform/network/HttpExecuteCodec.ts');
const {
  NetworkEnvironmentError,
  prepareNetworkTarget,
  readPreparationNetworkAdmission,
  resetNetworkDnsResolutionCacheForTests,
  resetNetworkMetadataObserverForTests,
} = await import('../../entry/src/main/ets/platform/network/NetworkRoutePolicy.ts');
hooks.deregister();

test('RCP session recovers from transient createSession failure and rebuilds cleanly without premature close across concurrent fetches', async () => {
  resetMockState();
  resetNetworkDnsResolutionCacheForTests();
  HttpExecuteHost.resetRcpSession();

  state.createSessionFailCount = 1;
  await assert.rejects(
    () => HttpExecuteHost.instance.execute({ url: 'https://book1.example/a', method: 'GET' }),
    (error: NetworkEnvironmentError) => error.details.operation === 'session.create' && error.retryable,
  );

  const rcpResp = await HttpExecuteHost.instance.execute({ url: 'https://book2.example/b', method: 'GET' });
  assert.equal(rcpResp['status'], 200);
  assert.equal(state.createdSessions.length, 1);
  assert.equal(state.createSessionCalls, 2);

  // Concurrent RCP fetches share session 1 without a global mutex; retiring/resetting session 1
  // defers close() until the in-flight request completes, and session 2 is created for subsequent calls.
  const slowGate = Promise.withResolvers<void>();
  const slowStarted = Promise.withResolvers<void>();
  let callIndex = 0;
  state.rcpFetchImpl = async (session, req) => {
    const idx = ++callIndex;
    const reqUrl = req.url;
    if (reqUrl.includes('/slow')) {
      slowStarted.resolve();
      await slowGate.promise;
      // Fail AFTER session 2 was already created to prove stale generation cannot retire session 2!
      const err = new Error('late slow failure on session 1') as Error & { code?: number };
      err.code = 1007900999;
      throw err;
    }
    if (idx === 2) {
      const err = new Error('native transport error') as Error & { code?: number };
      err.code = 1007900993;
      throw err;
    }
    return { statusCode: 200, headers: { 'content-type': 'text/plain' }, body: Uint8Array.from(Buffer.from(`ok-${session.id}`)).buffer };
  };

  const pSlow = HttpExecuteHost.instance.execute({ url: 'https://slow.example/slow', method: 'GET' }).catch(e => e);
  await slowStarted.promise;

  // Trigger a broken-session error on a concurrent request while pSlow is still in flight on session 1.
  await assert.rejects(() => HttpExecuteHost.instance.execute({ url: 'https://err.example/fail', method: 'GET' }));
  // Session 1 MUST NOT be closed while pSlow is still in-flight!
  assert.equal(state.createdSessions[0].closed, false);

  // Next request must rebuild and use session 2 immediately (no global mutex blocking on pSlow).
  const pNew = await HttpExecuteHost.instance.execute({ url: 'https://fresh.example/next', method: 'GET' });
  assert.equal(pNew['body'], 'ok-2');
  assert.equal(state.createdSessions.length, 2);
  assert.equal(state.createdSessions[0].closed, false);
  assert.equal(state.createdSessions[1].closed, false);

  // Finish pSlow on session 1: session 1 now closes, while session 2 stays open!
  slowGate.resolve();
  await pSlow;
  assert.equal(state.createdSessions[0].closed, true);
  assert.equal(state.createdSessions[1].closed, false);

  // Network change event invalidates and retires session 2 cleanly once idle.
  for (const cb of state.netListeners.get('netCapabilitiesChange') ?? []) cb();
  assert.equal(state.createdSessions[1].closed, true);
  const pAfterNet = await HttpExecuteHost.instance.execute({ url: 'https://fresh2.example/after', method: 'GET' });
  assert.equal(pAfterNet['body'], 'ok-3');
  assert.equal(state.createdSessions.length, 3);
});

test('configured retry can recover from a transient session initialization failure before dispatch', async () => {
  resetMockState();
  resetNetworkDnsResolutionCacheForTests();
  state.createSessionFailCount = 1;
  const result = await HttpExecuteHost.instance.execute({
    url: 'https://retry-session.example/a',
    retry: { maxAttempts: 2 },
  });
  assert.equal(result['status'], 200);
  assert.equal(state.createSessionCalls, 2);
  assert.equal(state.createdSessions.length, 1);
});

test('parseRetry treats null backoffMillis as omitted while preserving explicit zero', () => {
  assert.equal(parseRetry(undefined), null);
  assert.equal(parseRetry(null), null);
  assert.deepEqual(parseRetry({ maxAttempts: 2 }), { maxAttempts: 2, backoffMillis: null });
  assert.deepEqual(parseRetry({ maxAttempts: 2, backoffMillis: undefined }), { maxAttempts: 2, backoffMillis: null });
  assert.deepEqual(parseRetry({ maxAttempts: 2, backoffMillis: null }), { maxAttempts: 2, backoffMillis: null });
  assert.deepEqual(parseRetry({ maxAttempts: 2, backoffMillis: 0 }), { maxAttempts: 2, backoffMillis: 0 });
  assert.deepEqual(parseRetry({ maxAttempts: 1, backoffMillis: 250 }), { maxAttempts: 1, backoffMillis: 250 });
  assert.deepEqual(parseRetry({ maxAttempts: 5, backoffMillis: 12.5 }), { maxAttempts: 5, backoffMillis: 12.5 });
  for (const invalid of [
    'retry',
    [],
    { maxAttempts: 0 },
    { maxAttempts: 6 },
    { maxAttempts: 1.5 },
    { maxAttempts: '2' },
    { maxAttempts: Number.NaN },
    { maxAttempts: Number.POSITIVE_INFINITY },
    { maxAttempts: 2, backoffMillis: -1 },
    { maxAttempts: 2, backoffMillis: '250' },
    { maxAttempts: 2, backoffMillis: true },
    { maxAttempts: 2, backoffMillis: Number.NaN },
    { maxAttempts: 2, backoffMillis: Number.POSITIVE_INFINITY },
  ]) {
    assert.throws(() => parseRetry(invalid), /http\.execute: retry/);
  }
});

test('executeForCore dispatches Core retry null, omitted, zero, and positive backoff once on success', async () => {
  resetMockState();
  resetNetworkDnsResolutionCacheForTests();
  const policies: Array<Record<string, unknown>> = [
    { maxAttempts: 2, backoffMillis: null },
    { maxAttempts: 2 },
    { maxAttempts: 2, backoffMillis: 0 },
    { maxAttempts: 2, backoffMillis: 250 },
  ];
  let calls = 0;
  state.rcpFetchImpl = async (_session, request) => {
    calls += 1;
    assert.equal(request.url, 'https://retry-valid.example/ok');
    return {
      statusCode: 200,
      headers: { 'content-type': 'text/plain' },
      body: Uint8Array.from(Buffer.from('ok')).buffer,
    };
  };
  for (const retry of policies) {
    calls = 0;
    const response = await HttpExecuteHost.instance.executeForCore({
      url: 'https://retry-valid.example/ok',
      method: 'GET',
      retry,
    }, 520, 521);
    const metadata = response['metadata'] as { status: number };
    assert.equal(metadata.status, 200);
    assert.equal(calls, 1);
  }
});

test('executeForCore retries transient session failure with Core null backoff and reaches transport once', async () => {
  resetMockState();
  resetNetworkDnsResolutionCacheForTests();
  state.createSessionFailCount = 1;
  let calls = 0;
  state.rcpFetchImpl = async () => {
    calls += 1;
    return {
      statusCode: 200,
      headers: { 'content-type': 'text/plain' },
      body: Uint8Array.from(Buffer.from('retried')).buffer,
    };
  };
  const response = await HttpExecuteHost.instance.executeForCore({
    url: 'https://retry-null-session.example/ok',
    method: 'GET',
    retry: { maxAttempts: 2, backoffMillis: null },
  }, 522, 523);
  const metadata = response['metadata'] as { status: number };
  assert.equal(metadata.status, 200);
  assert.equal(state.createSessionCalls, 2);
  assert.equal(calls, 1);
});

test('executeForCore rejects malformed retry before any transport dispatch', async () => {
  resetMockState();
  resetNetworkDnsResolutionCacheForTests();
  let calls = 0;
  state.rcpFetchImpl = async () => {
    calls += 1;
    return { statusCode: 200, headers: { 'content-type': 'text/plain' }, body: new ArrayBuffer(0) };
  };
  for (const retry of [
    { maxAttempts: 0 },
    { maxAttempts: 6 },
    { maxAttempts: 2, backoffMillis: -1 },
    { maxAttempts: 2, backoffMillis: '100' },
    { maxAttempts: 2, backoffMillis: Number.NaN },
    { maxAttempts: 2, backoffMillis: Number.POSITIVE_INFINITY },
  ]) {
    await assert.rejects(
      () => HttpExecuteHost.instance.executeForCore({
        url: 'https://retry-invalid.example/x',
        method: 'GET',
        retry,
      }, 524, 525),
      /http\.execute: retry/,
    );
  }
  assert.equal(calls, 0);
  assert.equal(state.createdSessions.length, 0);
});

test('concurrent text and bounded-byte requests keep independent DNS pins in one RCP session', { timeout: 3000 }, async () => {
  resetMockState();
  resetNetworkDnsResolutionCacheForTests();
  HttpExecuteHost.resetRcpSession();

  const gate = Promise.withResolvers<void>();
  const entered = Promise.withResolvers<void>();
  const requests: MockRcpRequest[] = [];
  state.rcpFetchImpl = async (_session, request) => {
    requests.push(request);
    if (requests.length === 3) entered.resolve();
    await gate.promise;
    if (request.url.endsWith('/bin')) {
      return { statusCode: 200, headers: { 'content-type': 'application/octet-stream' }, body: new Uint8Array([9, 8]).buffer };
    }
    return { statusCode: 200, headers: { 'content-type': 'text/plain' }, body: Uint8Array.from(Buffer.from('rcp-ok')).buffer };
  };

  const r1 = HttpExecuteHost.instance.execute({ url: 'https://rcp-a.example/1', timeoutMs: 2000 });
  const r2 = HttpExecuteHost.instance.execute({ url: 'https://rcp-a.example:8443/2', timeoutMs: 2000 });
  const r3 = HttpExecuteHost.instance.executeBytes({ url: 'http://rcp-b.example/bin', timeoutMs: 2000 }, 1024);
  const all = Promise.all([r1, r2, r3]);
  try {
    await Promise.race([entered.promise, all]);
    assert.equal(state.maxConcurrentRcpFetches, 3);
    assert.equal(state.createdSessions.length, 1);
    const pinsByUrl = Object.fromEntries(requests.map((request) => [request.url, request.configuration.dns?.dnsRules]));
    assert.deepEqual(pinsByUrl, {
      'http://rcp-b.example/bin': [{ host: 'rcp-b.example', port: 80, ipAddresses: ['93.184.216.34'] }],
      'https://rcp-a.example/1': [{ host: 'rcp-a.example', port: 443, ipAddresses: ['93.184.216.34'] }],
      'https://rcp-a.example:8443/2': [{ host: 'rcp-a.example', port: 8443, ipAddresses: ['93.184.216.34'] }],
    });
    assert.ok(requests.every((request) => request.configuration.proxy === 'no-proxy'));
  } finally {
    gate.resolve();
    await all.catch(() => {});
  }
  const [res1, res2, res3] = await all;
  assert.equal(res1['body'], 'rcp-ok');
  assert.equal(res2['body'], 'rcp-ok');
  assert.deepEqual([...res3.bytes], [9, 8]);
});

test('literal, disallowed private, and synthetic DNS targets obey the same direct RCP policy', async () => {
  resetMockState();
  resetNetworkDnsResolutionCacheForTests();
  const sent: MockRcpRequest[] = [];
  state.rcpFetchImpl = async (_session, request) => {
    sent.push(request);
    return { statusCode: 200, headers: {} };
  };

  await HttpExecuteHost.instance.execute({ url: 'https://93.184.216.34/text' });
  assert.equal(sent[0].configuration.dns, undefined);

  state.dnsAddresses = ['192.168.7.10'];
  await assert.rejects(() => HttpExecuteHost.instance.execute({ url: 'https://private.example/text' }), /resolves to a private/);
  assert.equal(sent.length, 1);

  state.dnsAddresses = ['198.18.0.12'];
  await assert.rejects(() => HttpExecuteHost.instance.execute({ url: 'https://no-system-route.example/text' }), NetworkEnvironmentError);
  assert.equal(sent.length, 1);

  state.syntheticRoutes = [{ interface: 'eth0', destination: {
    prefixLength: 15, address: { address: '198.18.0.0' },
  } }];
  resetNetworkDnsResolutionCacheForTests();
  await HttpExecuteHost.instance.execute({ url: 'https://system-route.example/text' });
  assert.deepEqual(sent[1].configuration.dns?.dnsRules, [
    { host: 'system-route.example', port: 443, ipAddresses: ['198.18.0.12'] },
  ]);
  assert.equal(sent[1].configuration.transfer.connectionReusePolicy, 'forbidden');
});

test('cancellation targets only the owned RCP request and keeps its retired session until native settles', { timeout: 3000 }, async () => {
  resetMockState();
  resetNetworkDnsResolutionCacheForTests();
  const bothEntered = Promise.withResolvers<void>();
  const delayed = Promise.withResolvers<void>();
  const sibling = Promise.withResolvers<void>();
  const requests: MockRcpRequest[] = [];
  state.rcpFetchImpl = async (_session, request) => {
    requests.push(request);
    if (requests.length === 2) bothEntered.resolve();
    await (request.url.endsWith('/cancel') ? delayed.promise : sibling.promise);
    return { statusCode: 200, headers: {}, body: new ArrayBuffer(0) };
  };
  const host = HttpExecuteHost.instance;
  const cancelled = host.execute({ url: 'https://same.example/cancel', timeoutMs: 2000 }, 301);
  const peer = host.execute({ url: 'https://same.example/keep', timeoutMs: 2000 }, 302);
  try {
    await Promise.race([bothEntered.promise, cancelled, peer]);
    HttpExecuteHost.resetRcpSession();
    host.cancel(301);
    await assert.rejects(cancelled, /cancelled by Core request/);
    assert.equal(state.createdSessions[0].closed, false);
    assert.deepEqual(state.cancelledRequests, [requests.find((request) => request.url.endsWith('/cancel'))]);
    sibling.resolve();
    assert.equal((await peer)['status'], 200);
    assert.equal(state.createdSessions[0].closed, false);
  } finally {
    delayed.resolve();
    sibling.resolve();
    await Promise.allSettled([cancelled, peer]);
  }
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(state.createdSessions[0].closed, true);
});

test('NetworkRoutePolicy refreshes stale proxy cache on PAC toggle, admits PAC-only DIRECT/PROXY, and classifies retryable', async () => {
  resetMockState();
  resetNetworkDnsResolutionCacheForTests();

  // 1. Prime cachedDefaultHttpProxy with empty proxy (no PAC).
  const initialTarget = await prepareNetworkTarget('https://novel.example/1');
  assert.equal(initialTarget.route, 'direct');

  // Within the 1200ms cache TTL, user enables PAC + system proxy:
  state.pacFileUrl = 'http://127.0.0.1:7890/proxy.pac';
  state.defaultProxy = { host: '127.0.0.1', port: 7890, exclusionList: [] };
  state.findProxyForUrlImpl = () => 'PROXY 127.0.0.1:7890';
  const pacProxyTarget = await prepareNetworkTarget('https://novel.example/2');
  assert.equal(pacProxyTarget.route, 'systemProxy');
  assert.equal(pacProxyTarget.proxyUrl, 'http://127.0.0.1:7890');

  // 2. PAC-only configuration (defaultProxy empty, PAC returns DIRECT or PROXY host:port)
  resetNetworkDnsResolutionCacheForTests();
  state.defaultProxy = { host: '', port: 0, exclusionList: [] };
  state.pacFileUrl = 'http://127.0.0.1:9000/auto.pac';
  state.findProxyForUrlImpl = () => 'DIRECT';
  const pacDirectTarget = await prepareNetworkTarget('https://novel.example/direct');
  assert.equal(pacDirectTarget.route, 'direct');
  assert.equal(pacDirectTarget.bypassSystemProxy, true);

  state.findProxyForUrlImpl = () => 'PROXY 127.0.0.1:8888; DIRECT';
  const pacParsedProxy = await prepareNetworkTarget('https://novel.example/proxied');
  assert.equal(pacParsedProxy.route, 'systemProxy');
  assert.equal(pacParsedProxy.proxyUrl, 'http://127.0.0.1:8888');

  // PAC HTTPS proxy directive must preserve https:// scheme and never downgrade to bare plaintext host.
  state.findProxyForUrlImpl = () => 'HTTPS proxy.example:8443; DIRECT';
  const pacHttpsProxy = await prepareNetworkTarget('https://novel.example/https-proxied');
  assert.equal(pacHttpsProxy.route, 'systemProxy');
  assert.equal(pacHttpsProxy.proxyUrl, 'https://proxy.example:8443');

  // 3. NetworkEnvironmentError.fromPlatform marks non-transient TypeError as retryable=false, while transient errors remain retryable=true.
  const transientErr = new NetworkEnvironmentError('route', '系统网络已切换，请稍后重试');
  assert.equal(transientErr.retryable, true);
  const typeErr = NetworkEnvironmentError.fromPlatform('route', 'bad type', 'getPacFileUrl', new TypeError('bad'));
  assert.equal(typeErr.retryable, false);
});

test('optional preparation requires a registered observer and a current non-metered route', async () => {
  resetMockState();
  resetNetworkMetadataObserverForTests();
  state.netRegisterError = new Error('observer unavailable');
  assert.deepEqual(await readPreparationNetworkAdmission(), { allowed: false, deep: false });
  assert.equal(state.netRegisterCalls, 1);

  state.netRegisterError = undefined;
  state.networkCap = [11];
  state.bearerTypes = [1];
  assert.deepEqual(await readPreparationNetworkAdmission(), { allowed: true, deep: true });
  assert.equal(state.netRegisterCalls, 2, 'registration failure must be retried');

  state.bearerTypes = [1, 0];
  assert.deepEqual(await readPreparationNetworkAdmission(), { allowed: true, deep: false });
  state.networkCap = [];
  state.bearerTypes = [1];
  assert.deepEqual(await readPreparationNetworkAdmission(), { allowed: false, deep: false });
  resetNetworkMetadataObserverForTests();
});

test('network admission discards a stale in-flight selection after invalidation', async () => {
  resetMockState();
  resetNetworkMetadataObserverForTests();
  state.networkCap = [11];
  state.bearerTypes = [1];
  try {
    assert.deepEqual(await readPreparationNetworkAdmission(), { allowed: true, deep: true });
    resetNetworkDnsResolutionCacheForTests();

    const staleLookup = Promise.withResolvers<{ netId: number }>();
    const lookupStarted = Promise.withResolvers<void>();
    state.defaultNetLookup = () => {
      lookupStarted.resolve();
      return staleLookup.promise;
    };
    state.capabilitiesByNetId.set(100, { networkCap: [11], bearerTypes: [1] });
    state.capabilitiesByNetId.set(200, { networkCap: [11], bearerTypes: [0] });
    const staleAdmission = readPreparationNetworkAdmission();
    await lookupStarted.promise;

    state.defaultNetLookup = async () => ({ netId: 200 });
    for (const listener of state.netListeners.get('netCapabilitiesChange') ?? []) listener();
    staleLookup.resolve({ netId: 100 });

    assert.deepEqual(await staleAdmission, { allowed: false, deep: false });
    assert.deepEqual(await readPreparationNetworkAdmission(), { allowed: true, deep: false },
      'the next admission must query the current cellular handle instead of reusing stale Wi-Fi cache');
  } finally {
    state.defaultNetLookup = undefined;
    resetNetworkMetadataObserverForTests();
  }
});

test('network admission fails closed when capabilities cross an invalidation', async () => {
  resetMockState();
  resetNetworkMetadataObserverForTests();
  state.networkCap = [11];
  state.bearerTypes = [1];
  try {
    assert.deepEqual(await readPreparationNetworkAdmission(), { allowed: true, deep: true });

    const staleCapabilities = Promise.withResolvers<{ networkCap: number[]; bearerTypes: number[] }>();
    const lookupStarted = Promise.withResolvers<void>();
    state.capabilitiesLookup = () => {
      lookupStarted.resolve();
      return staleCapabilities.promise;
    };
    state.capabilitiesByNetId.set(200, { networkCap: [11], bearerTypes: [0] });
    const crossingAdmission = readPreparationNetworkAdmission();
    await lookupStarted.promise;

    state.defaultNetLookup = async () => ({ netId: 200 });
    for (const listener of state.netListeners.get('netCapabilitiesChange') ?? []) listener();
    staleCapabilities.resolve({ networkCap: [11], bearerTypes: [1] });

    assert.deepEqual(await crossingAdmission, { allowed: false, deep: false });
    state.capabilitiesLookup = undefined;
    assert.deepEqual(await readPreparationNetworkAdmission(), { allowed: true, deep: false });
  } finally {
    state.defaultNetLookup = undefined;
    state.capabilitiesLookup = undefined;
    resetNetworkMetadataObserverForTests();
  }
});

test('observer registration completion does not invalidate an in-flight ordinary route read', async () => {
  resetMockState();
  resetNetworkDnsResolutionCacheForTests();
  resetNetworkMetadataObserverForTests();
  let registrationCallback: ((error?: Error) => void) | undefined;
  state.netRegisterImpl = callback => { registrationCallback = callback; };
  const routeLookup = Promise.withResolvers<{ netId: number }>();
  const lookupStarted = Promise.withResolvers<void>();
  let lookupCalls = 0;
  state.defaultNetLookup = async () => {
    lookupCalls += 1;
    if (lookupCalls === 1) {
      lookupStarted.resolve();
      return await routeLookup.promise;
    }
    return { netId: 100 };
  };
  try {
    const preparation = prepareNetworkTarget('https://example.test/chapter');
    await lookupStarted.promise;
    assert.notEqual(registrationCallback, undefined);
    registrationCallback!(undefined);
    routeLookup.resolve({ netId: 100 });

    const target = await preparation;
    assert.equal(target.host, 'example.test');
    assert.deepEqual(target.addresses, ['93.184.216.34']);
    assert.equal(target.route, 'direct');
  } finally {
    routeLookup.resolve({ netId: 100 });
    state.netRegisterImpl = undefined;
    resetNetworkMetadataObserverForTests();
  }
});

test('HTTPS PAC selection reaches RCP with its selected endpoint even when a default proxy exists', async () => {
  resetMockState();
  resetNetworkDnsResolutionCacheForTests();
  HttpExecuteHost.resetRcpSession();
  state.pacFileUrl = 'http://127.0.0.1:9000/auto.pac';
  state.defaultProxy = { host: '127.0.0.1', port: 8899, exclusionList: [] };
  state.findProxyForUrlImpl = () => 'HTTPS proxy.example:8443; DIRECT';
  let dispatchedProxy: unknown;
  state.rcpFetchImpl = async (_session, request) => {
    dispatchedProxy = request.configuration.proxy;
    assert.equal(request.configuration.dns, undefined);
    return { statusCode: 200, headers: {}, body: new ArrayBuffer(0) };
  };

  const response = await HttpExecuteHost.instance.execute({ url: 'https://pac-proxy.example/text' });
  assert.equal(response['status'], 200);
  assert.deepEqual(dispatchedProxy, { url: 'https://proxy.example:8443' });
  assert.deepEqual(state.dnsLookups, []);
});

test('system proxy defaults, exclusions, and PAC DIRECT use only their admitted RCP route', async () => {
  resetMockState();
  resetNetworkDnsResolutionCacheForTests();
  state.defaultProxy = { host: '2001:db8::17', port: 8080, exclusionList: ['*.excluded.example'] };
  const calls: MockRcpRequest[] = [];
  state.rcpFetchImpl = async (_session, request) => {
    calls.push(request);
    return { statusCode: 200, headers: {} };
  };
  const host = HttpExecuteHost.instance;
  await host.execute({ url: 'https://default-proxy.example/a' });
  assert.deepEqual(calls[0].configuration.proxy, { url: 'http://[2001:db8::17]:8080' });
  assert.equal(calls[0].configuration.dns, undefined);
  assert.deepEqual(state.dnsLookups, []);

  await host.execute({ url: 'https://local.excluded.example/b' });
  state.pacFileUrl = 'http://127.0.0.1:9000/auto.pac';
  state.findProxyForUrlImpl = () => 'DIRECT; PROXY proxy.example:8888';
  await host.execute({ url: 'https://pac-direct.example/c' });
  assert.equal(calls[1].configuration.proxy, 'no-proxy');
  assert.equal(calls[2].configuration.proxy, 'no-proxy');
  assert.deepEqual(state.dnsLookups, ['local.excluded.example', 'pac-direct.example']);
});

test('PAC directives handled by the system proxy keep its current endpoint and fail closed without one', async () => {
  resetMockState();
  resetNetworkDnsResolutionCacheForTests();
  state.pacFileUrl = 'http://127.0.0.1:9000/auto.pac';
  state.defaultProxy = { host: 'os-pac-proxy.example', port: 8080, exclusionList: [] };
  state.findProxyForUrlImpl = () => 'SOCKS proxy.example:1080; DIRECT';
  const calls: MockRcpRequest[] = [];
  state.rcpFetchImpl = async (_session, request) => {
    calls.push(request);
    return { statusCode: 200, headers: {} };
  };
  const host = HttpExecuteHost.instance;
  await host.execute({ url: 'https://system-selected.example/a' });
  assert.deepEqual(calls[0].configuration.proxy, { url: 'http://os-pac-proxy.example:8080' });
  assert.equal(calls[0].configuration.dns, undefined);

  state.defaultProxy = { host: '', port: 0, exclusionList: [] };
  resetNetworkDnsResolutionCacheForTests();
  await assert.rejects(
    () => host.execute({ url: 'https://system-selected.example/b' }),
    (error: NetworkEnvironmentError) => error.details.operation === 'proxy.configuration',
  );
  assert.equal(calls.length, 1);
  assert.deepEqual(state.dnsLookups, []);
});

test('configured WebDAV origin forwards custom verbs and exact payloads without the system proxy', async () => {
  resetMockState();
  resetNetworkDnsResolutionCacheForTests();
  state.defaultProxy = { host: 'proxy.example', port: 8080, exclusionList: [] };
  state.dnsAddresses = ['192.168.7.10'];
  const calls: MockRcpRequest[] = [];
  state.rcpFetchImpl = async (_session, request) => {
    calls.push(request);
    return { statusCode: 207, headers: { 'content-type': 'application/xml' }, body: new Uint8Array([60, 97, 47, 62]).buffer };
  };
  const host = HttpExecuteHost.instance;
  const endpoint = 'https://nas.example:8443/dav/';
  const auth = { Authorization: 'Basic test-token' };
  const result = await host.executeWebDav(endpoint, { url: endpoint, method: 'PROPFIND', headers: auth }, 1024);
  assert.equal(result.status, 207);
  assert.deepEqual([...result.bytes], [60, 97, 47, 62]);
  assert.equal(calls[0].method, 'PROPFIND');
  assert.equal(calls[0].configuration.proxy, 'no-proxy');
  assert.equal(calls[0].configuration.transfer.autoRedirect, false);
  assert.equal(calls[0].configuration.transfer.connectionReusePolicy, 'forbidden');
  assert.equal(calls[0].configuration.security, undefined);
  assert.deepEqual(calls[0].configuration.dns?.dnsRules, [
    { host: 'nas.example', port: 8443, ipAddresses: ['192.168.7.10'] },
  ]);
  assert.deepEqual(calls[0].headers, auth);

  const upload = new Uint8Array([9, 0, 255, 9]).subarray(1, 3);
  await host.executeWebDav(endpoint, { url: endpoint, method: 'PUT' }, 1024, undefined, true, upload);
  assert.equal(calls[1].method, 'PUT');
  assert.deepEqual([...new Uint8Array(calls[1].content!)], [0, 255]);
  assert.equal(calls[1].configuration.security?.remoteValidation, 'skip');
  assert.equal(calls[1].configuration.transfer.connectionReusePolicy, 'forbidden');

  await host.executeWebDav(endpoint, { url: endpoint, method: 'MKCOL' }, 1024);
  assert.equal(calls[2].method, 'MKCOL');
  assert.equal(calls[2].configuration.security, undefined);
  await assert.rejects(
    () => host.executeWebDav(endpoint, { url: 'https://another.example/dav', method: 'PROPFIND', headers: auth }, 1024),
    /outside the configured HTTPS origin/,
  );
  assert.equal(calls.length, 3);
});

test('RCP streams exact bytes and enforces both chunked and declared limits', async () => {
  resetMockState();
  resetNetworkDnsResolutionCacheForTests();

  state.rcpFetchImpl = async (_session, request) => {
    const handler = request.configuration.tracing.httpEventsHandler;
    handler.onStatusCodeReceive(200);
    handler.onHeaderReceive({ 'content-type': 'text/plain', 'content-length': '11' });
    handler.onDataReceive(Uint8Array.from(Buffer.from('hello')).buffer);
    handler.onDataReceive(Uint8Array.from(Buffer.from(' world')).buffer);
    return { statusCode: 200, headers: { 'content-type': 'text/plain' } };
  };
  const host = HttpExecuteHost.instance;
  const streamed = await host.execute({ url: 'https://stream.example/ok' });
  assert.equal(streamed['body'], 'hello world');
  const bounded = await host.executeBounded({ url: 'https://stream.example/ok' }, 11);
  assert.equal(bounded['body'], 'hello world');

  state.rcpFetchImpl = async (_session, request) => {
    const handler = request.configuration.tracing.httpEventsHandler;
    handler.onStatusCodeReceive(200);
    handler.onHeaderReceive({ 'content-type': 'application/octet-stream' });
    handler.onDataReceive(new ArrayBuffer(3));
    handler.onDataReceive(new ArrayBuffer(3));
    throw new Error('request canceled');
  };
  await assert.rejects(
    () => host.executeBytes({ url: 'https://stream.example/too-big' }, 5),
    /exceeds 5 byte limit/,
  );
  assert.deepEqual(state.cancelledRequests.map((request) => request.url), ['https://stream.example/too-big']);

  state.rcpFetchImpl = async (_session, request) => {
    const handler = request.configuration.tracing.httpEventsHandler;
    handler.onStatusCodeReceive(200);
    handler.onHeaderReceive({ 'content-type': 'application/octet-stream' });
    const chunk = new ArrayBuffer(32 * 1024 * 1024 + 1);
    handler.onDataReceive(chunk);
    handler.onDataReceive(chunk);
    throw new Error('request canceled');
  };
  await assert.rejects(
    () => host.execute({ url: 'https://stream.example/over-default-limit' }),
    /response exceeds 67108864 byte limit/,
  );

  state.rcpFetchImpl = async (_session, request) => {
    const handler = request.configuration.tracing.httpEventsHandler;
    handler.onStatusCodeReceive(200);
    handler.onHeaderReceive({ 'content-length': '67108865' });
    throw new Error('request canceled');
  };
  await assert.rejects(
    () => host.execute({ url: 'https://stream.example/header-too-big' }),
    /declared response exceeds 67108864 byte limit/,
  );
  assert.deepEqual(state.cancelledRequests.map((request) => request.url), [
    'https://stream.example/too-big', 'https://stream.example/over-default-limit', 'https://stream.example/header-too-big',
  ]);
});

test('Core receives native response bytes and actual status and headers for empty HTTP errors', async () => {
  resetMockState();
  resetNetworkDnsResolutionCacheForTests();
  const sample = new Uint8Array([0xff, 0xa8, 0, 5]).buffer;
  state.rcpFetchImpl = async (_session, request) => {
    const statusCode = request.url.endsWith('/raw') ? 200 : Number(new URL(request.url).pathname.slice(1));
    return { statusCode, headers: { 'content-type': 'text/html', 'x-actual-status': `${statusCode}` },
      body: statusCode === 200 ? sample : undefined };
  };
  const host = HttpExecuteHost.instance;
  const raw = await host.executeForCore({ url: 'https://raw.example/raw' }, 400, 401);
  const body = raw['bodyBytes'] as Uint8Array;
  assert.equal(body.buffer, sample);
  assert.deepEqual([...body], [0xff, 0xa8, 0, 5]);
  assert.equal(raw['body'], undefined);
  for (const status of [404, 407, 503]) {
    const result = await host.executeForCore({ url: `https://raw.example/${status}` }, 400, 401);
    const metadata = result['metadata'] as { status: number; headers: Record<string, string> };
    assert.equal(metadata.status, status);
    assert.equal(metadata.headers['x-actual-status'], `${status}`);
    assert.equal((result['bodyBytes'] as Uint8Array).byteLength, 0);
  }
});

test('system proxy authentication sends HTTP status to Core and preserves Host-only guidance', async () => {
  resetMockState();
  resetNetworkDnsResolutionCacheForTests();
  state.defaultProxy = { host: 'proxy.example', port: 8080, exclusionList: [] };
  const headers = { 'proxy-authenticate': 'Basic realm="reader test"' };
  const proxies: unknown[] = [];
  state.rcpFetchImpl = async (_session, request) => {
    proxies.push(request.configuration.proxy);
    return { statusCode: 407, headers };
  };

  const host = HttpExecuteHost.instance;
  const request = { url: 'https://proxy-required.example/' };
  const response = await host.executeForCore(request, 402, 403);
  assert.deepEqual(response['metadata'], {
    status: 407, headers, finalUrl: request.url, redirects: [], cookies: [], charsetHint: undefined,
  });
  assert.equal((response['bodyBytes'] as Uint8Array).byteLength, 0);
  await assert.rejects(() => host.execute(request), /系统代理需要认证/);
  assert.deepEqual(proxies, [{ url: 'http://proxy.example:8080' }, { url: 'http://proxy.example:8080' }]);
});
